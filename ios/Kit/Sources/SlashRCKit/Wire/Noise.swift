import CryptoKit
import Foundation

/// The Noise handshakes of Slash-RC Cloud, as web/noise.js has them and checked against the same published vectors: the XX and
/// KK patterns with pre-shared keys, X25519, ChaCha20-Poly1305 and SHA-256, after revision 34 of the specification
/// (https://noiseprotocol.org/noise.html). The primitives are CryptoKit's.
package enum Noise {
  package struct Failure: Error, Equatable {
    package let what: String
    init(_ what: String) { self.what = what }
  }

  package struct KeyPair: Sendable {
    package let secret: Bytes
    package let open: Bytes

    package init(secret: Bytes = .random(32)) throws {
      self.secret = secret
      open = Bytes(try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: secret).publicKey.rawRepresentation)
    }

    func shared(with other: Bytes) throws -> Bytes {
      let secret = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: secret).sharedSecretFromKeyAgreement(with: .init(rawRepresentation: other)).withUnsafeBytes { Bytes($0) }
      // What a few special keys give whoever's secret meets them.
      guard secret.contains(where: { $0 != 0 }) else { throw Failure("the other side's key gives a predictable secret") }
      return secret
    }
  }

  /// One direction's key and counter. The counter never repeats under a key: every connection has new keys, and one ends long
  /// before 2^32 frames.
  package struct Cipher: Sendable {
    fileprivate(set) var key: Bytes?
    private var count: UInt64 = 0

    init(key: Bytes? = nil) { self.key = key }

    private func nonce() throws -> ChaChaPoly.Nonce {
      guard count < 1 << 32 else { throw Failure("this connection has gone on too long") }
      return try ChaChaPoly.Nonce(data: Bytes(repeating: 0, count: 4) + withUnsafeBytes(of: count.littleEndian) { Bytes($0) })
    }

    package mutating func seal(_ data: Bytes, for ad: Bytes = []) throws -> Bytes {
      guard let key else { return data }
      let box = try ChaChaPoly.seal(data, using: SymmetricKey(data: key), nonce: nonce(), authenticating: ad)
      count += 1
      return Bytes(box.ciphertext + box.tag)
    }

    /// Throws unless the data is exactly what the other side sealed, in that place in the order.
    package mutating func open(_ data: Bytes, for ad: Bytes = []) throws -> Bytes {
      guard let key else { return data }
      let plain = try ChaChaPoly.open(ChaChaPoly.SealedBox(combined: Bytes(nonce()) + data), using: SymmetricKey(data: key), authenticating: ad)
      count += 1
      return Bytes(plain)
    }
  }

  private enum Token { case e, s, ee, es, se, ss, psk }

  private static let patterns: [String: (known: Bool, messages: [[Token]])] = [
    "XX": (false, [[.e], [.e, .ee, .s, .es], [.s, .se]]),
    "KK": (true, [[.e, .es, .ss], [.e, .ee, .se]]), // both sides know the other's static key
  ]

  /// Call `write` and `read` in turn. Once `done`, `tx`, `rx` and `hash` are the connection's keys and its fingerprint.
  package struct Handshake {
    package private(set) var hash: Bytes
    package private(set) var theirs: Bytes?
    package private(set) var tx = Cipher()
    package private(set) var rx = Cipher()
    package private(set) var done = false

    private let first: Bool
    private let mine: KeyPair
    private let fixed: KeyPair?
    private let hasPsk: Bool
    private var messages: [[Token]]
    private var psks: [Bytes]
    private var step = 0
    private var chain: Bytes
    private var cipher = Cipher()
    private var e: KeyPair?
    private var re: Bytes?

    /// `name`: "XXpsk0", "KKpsk0" and so on. `theirs`: the other side's static key, when the pattern has it known.
    /// `ephemeral`: only for the published vectors, which come with theirs.
    package init(_ name: String, first: Bool, prologue: Bytes = [], mine: KeyPair, theirs: Bytes? = nil, psks: [Bytes] = [], ephemeral: KeyPair? = nil) throws {
      let mods = name.dropFirst(2)
      guard let pattern = patterns[String(name.prefix(2))] else { throw Failure("unknown handshake") }
      (self.first, self.mine, self.theirs, self.psks, fixed) = (first, mine, theirs, psks, ephemeral)
      messages = pattern.messages
      hasPsk = !mods.isEmpty
      for mod in mods.split(separator: "+") {
        guard let at = Int(mod.dropFirst(3)), at <= messages.count else { throw Failure("unknown handshake") }
        if at == 0 { messages[0].insert(.psk, at: 0) } else { messages[at - 1].append(.psk) }
      }
      let label = Bytes("Noise_\(name)_25519_ChaChaPoly_SHA256".utf8)
      hash = label.count <= 32 ? label + Bytes(repeating: 0, count: 32 - label.count) : Bytes(SHA256.hash(data: label))
      chain = hash
      mix(prologue)
      if pattern.known {
        guard let theirs else { throw Failure("no key of the other side") }
        for key in first ? [mine.open, theirs] : [theirs, mine.open] { mix(key) }
      }
    }

    private mutating func mix(_ data: Bytes) {
      hash = Bytes(SHA256.hash(data: hash + data))
    }

    private mutating func mixKey(_ input: Bytes) {
      let keys = derive(input, 2)
      chain = keys[0]
      cipher = Cipher(key: keys[1])
    }

    private mutating func mixPsk() throws {
      guard !psks.isEmpty, psks[0].count == 32 else { throw Failure("no pre-shared key") }
      let keys = derive(psks.removeFirst(), 3)
      chain = keys[0]
      mix(keys[1])
      cipher = Cipher(key: keys[2])
    }

    private func derive(_ input: Bytes, _ count: Int) -> [Bytes] {
      let key = SymmetricKey(data: Bytes(HMAC<SHA256>.authenticationCode(for: input, using: SymmetricKey(data: chain))))
      var out: [Bytes] = []
      for i in 1...count { out.append(Bytes(HMAC<SHA256>.authenticationCode(for: (out.last ?? []) + [UInt8(i)], using: key))) }
      return out
    }

    private mutating func seal(_ data: Bytes) throws -> Bytes {
      let out = try cipher.seal(data, for: hash)
      mix(out)
      return out
    }

    private mutating func open(_ data: Bytes) throws -> Bytes {
      let out = try cipher.open(data, for: hash)
      mix(data)
      return out
    }

    /// The first letter of a token is about the side that speaks first.
    private mutating func dh(_ token: Token) throws {
      let ours: KeyPair?, other: Bytes?
      switch (token, first) {
      case (.ee, _): (ours, other) = (e, re)
      case (.ss, _): (ours, other) = (mine, theirs)
      case (.es, true), (.se, false): (ours, other) = (e, theirs)
      default: (ours, other) = (mine, re)
      }
      guard let ours, let other else { throw Failure("out of turn") }
      mixKey(try ours.shared(with: other))
    }

    private mutating func turn(writing: Bool) throws -> [Token] {
      guard !done, writing == (first == step.isMultiple(of: 2)) else { throw Failure("out of turn") }
      step += 1
      return messages[step - 1]
    }

    private mutating func finish() {
      guard step == messages.count else { return }
      let keys = derive([], 2).map { Cipher(key: $0) }
      (tx, rx) = first ? (keys[0], keys[1]) : (keys[1], keys[0])
      (done, chain, cipher, e, psks) = (true, [], Cipher(), nil, [])
    }

    package mutating func write(_ payload: Bytes = []) throws -> Bytes {
      var out = Bytes()
      for token in try turn(writing: true) {
        switch token {
        case .psk: try mixPsk()
        case .s: out += try seal(mine.open)
        case .e:
          let new = try fixed ?? KeyPair()
          e = new
          out += new.open
          mix(new.open)
          if hasPsk { mixKey(new.open) }
        default: try dh(token)
        }
      }
      out += try seal(payload)
      finish()
      return out
    }

    package mutating func read(_ message: Bytes) throws -> Bytes {
      var rest = message[...]
      func take(_ count: Int) throws -> Bytes {
        guard rest.count >= count else { throw Failure("the handshake was cut short") }
        defer { rest = rest.dropFirst(count) }
        return Bytes(rest.prefix(count))
      }
      for token in try turn(writing: false) {
        switch token {
        case .psk: try mixPsk()
        case .s: theirs = try open(take(cipher.key == nil ? 32 : 48))
        case .e:
          let key = try take(32)
          re = key
          mix(key)
          if hasPsk { mixKey(key) }
        default: try dh(token)
        }
      }
      let payload = try open(Bytes(rest))
      finish()
      return payload
    }
  }
}

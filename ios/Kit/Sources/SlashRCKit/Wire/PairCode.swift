import CryptoKit
import Foundation

/// Pairing through a relay: what the QR code holds, and the number that shows a phone and a computer are talking to each other
/// and to nobody in between. docs/cloud/protocol.md explains it; web/pair-code.js is the other implementation.
package struct PairCode: Sendable, Equatable {
  package let room: String
  package let secret: Bytes
  /// Where the app that goes with this code is: what the phone says it comes from.
  package let origin: String
  /// How the computer's key at the account service begins. Only one that is in no account yet has that in its code.
  package let computer: String?

  /// The code in a link. Its fragment never leaves the phone.
  package init?(_ text: String) {
    guard let m = text.firstMatch(of: /(https?:\/\/[^\/\s#?]+)[^\s#]*#c=1\.([A-Za-z0-9_\-]{22})\.([A-Za-z0-9_\-]{43})(?:\.([A-Za-z0-9_\-]{8}))?(?![A-Za-z0-9_\-])/), address(m.1) != nil, let secret = Bytes(b64u: String(m.3)) else { return nil }
    (origin, room, self.secret, computer) = (String(m.1), String(m.2), secret, m.4.map { String($0) })
  }

  /// One that came without the address in front of it.
  package init?(_ fragment: String, of app: String) {
    guard fragment.wholeMatch(of: /#c=1\.[A-Za-z0-9_\-.]+/) != nil else { return nil }
    self.init("\(app)/\(fragment)")
  }

  /// Names the code without giving anything away.
  package var id: String { Bytes(SHA256.hash(data: Bytes("slash-rc code id v1".utf8) + secret).prefix(9)).b64u }

  /// The two keys a code stands for: one the handshake needs, and one that lets the phone knock at the relay.
  package var psk: Bytes { part("psk") }
  package var route: Bytes { part("route") }
  /// What brings a computer that is in no account into one: it comes to the account service with this once somebody has said yes there. Nobody can work out the
  /// keys from it.
  package var claim: String { part("claim").b64u }

  private func part(_ info: String) -> Bytes {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: Data("slash-rc pair v1".utf8), info: Data(info.utf8), outputByteCount: 32).withUnsafeBytes { Bytes($0) }
  }

  /// Whether this is the computer's proof that it made this code: the code names its room, a room is named after the computer's
  /// key, and with that key it signs the hash of this one connection. Someone who has the code too, and sits in the middle,
  /// can't make one, and can't pass on the one that the computer makes for them.
  package static func owns(_ proof: JSON, room: String, hash: Bytes) -> Bool {
    guard let key = Bytes(key: proof["key"].text), let sig = proof["sig"].text.flatMap(Bytes.init(b64u:)), RouteKey.room(of: key) == room, let signer = try? Curve25519.Signing.PublicKey(rawRepresentation: key) else { return false }
    return signer.isValidSignature(sig, for: Bytes("slash-rc computer v1\0".utf8) + hash)
  }

  /// The computer commits to its half of the number before it sees the phone's, so someone in the middle, who has a different
  /// `hash` with each side, can't steer the two numbers to match: one try in a million.
  package static func commitment(_ nonce: Bytes) -> String {
    Bytes(SHA256.hash(data: Bytes("slash-rc sas commit v1".utf8) + nonce)).b64u
  }

  package static func digits(hash: Bytes, phone: Bytes, computer: Bytes) -> String {
    let n = SHA256.hash(data: Bytes("slash-rc sas v1".utf8) + hash + phone + computer).prefix(8).reduce(UInt64(0)) { $0 << 8 | UInt64($1) } % 1_000_000
    return String(repeating: "0", count: 6 - String(n).count) + String(n)
  }
}

/// The key this phone shows a relay. It opens connections and nothing else: it can't read a session.
package struct RouteKey: Sendable {
  package let seed: Bytes
  package let open: Bytes

  package init(seed: Bytes = .random(32)) throws {
    self.seed = seed
    open = Bytes(try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation)
  }

  package func sign(_ data: Bytes) throws -> String {
    Bytes(try Curve25519.Signing.PrivateKey(rawRepresentation: seed).signature(for: data)).b64u
  }

  /// A computer's room is named after its key, so nobody else can open it.
  package static func room(of key: Bytes) -> String {
    Bytes(SHA256.hash(data: Bytes("slash-rc room v1\0".utf8) + key).prefix(16)).b64u
  }
}

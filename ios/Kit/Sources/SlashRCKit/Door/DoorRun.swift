import CryptoKit
import Foundation

/// One run of the exchange at the door, between two that know the same six digits: CPace (draft-irtf-cfrg-cpace-21) with X25519 and SHA-512. Whoever
/// takes the place of one of them has one guess for each run, and learns only whether it was right. docs/cloud/protocol.md has all of it under "At
/// the door", and test/fixtures/door-vectors.json every value in between.
package struct DoorRun: Sendable {
  /// What the two are called in it: a device that the number was typed on comes for a visit, to the door of the phone that shows it.
  package enum End: String, Sendable { case visit, door }

  /// What the two make their key from begins with this. At a guest's door it is another name, and the two user names are in it as well, so whoever means the one
  /// kind of door never understands somebody who means the other, nor another guest.
  private static func name(_ guest: DoorGuest?) -> String { guest == nil ? "slash-rc door v1" : "slash-rc guest door v1" }
  /// How the device's first text begins.
  package static func first(_ guest: DoorGuest?) -> UInt8 { guest == nil ? 1 : 2 }

  /// This end's half, for the other one.
  package let point: Bytes
  /// Shows the other one that this end knows the number.
  package private(set) var tag = Bytes()

  private let end: End
  private let secret: Bytes
  private let sid: Bytes
  private let guest: DoorGuest?
  private var theirs = Bytes() // what the other one's tag is made of
  private var mac = SymmetricKey(data: Bytes())
  private var channel: Channel?

  /// `secret`: 32 random bytes, for this one run and never again.
  package init(_ end: End, number: String, host: String, door: Bytes, visit: Bytes, guest: DoorGuest? = nil, secret: Bytes) throws {
    (self.end, self.secret, sid, self.guest) = (end, secret, door + visit, guest)
    point = try Noise.KeyPair(secret: secret).shared(with: Self.start(from: Self.text(number: number, host: host, sid: sid, guest)))
  }

  /// With the other end's half both have the same keys, if they mean the same number, at the same door, on the same visit and at the same service.
  /// Throws if that half would give a key that whoever sent it knows without the number.
  package mutating func meet(_ other: Bytes) throws {
    let shared = try Noise.KeyPair(secret: secret).shared(with: other), (a, b) = end == .visit ? (point, other) : (other, point)
    let key = Bytes(SHA512.hash(data: lv("CPace255_ISK") + lv(sid) + lv(shared) + lv(a) + lv("visit") + lv(b) + lv("door")))
    mac = SymmetricKey(data: SHA512.hash(data: Bytes("CPaceMac".utf8) + sid + key))
    let named = { (point: Bytes, end: End) in lv(point) + lv(end.rawValue) }, isVisit = end == .visit
    theirs = named(other, isVisit ? .door : .visit)
    tag = Bytes(HMAC<SHA512>.authenticationCode(for: named(point, end), using: mac))
    func seals(_ end: End) -> Bytes {
      HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: key), salt: Data(Self.name(guest).utf8), info: Data(end.rawValue.utf8), outputByteCount: 32).withUnsafeBytes { Bytes($0) }
    }
    channel = Channel(sends: seals(end), hears: seals(isVisit ? .door : .visit))
  }

  /// Whether the other one knows the number. What it has sealed is opened only then: a sealed text can be made so that it opens under many keys, and
  /// would be a guess at many numbers at once.
  package func isRight(_ tag: Bytes) -> Bool {
    !theirs.isEmpty && HMAC<SHA512>.isValidAuthenticationCode(tag, authenticating: theirs, using: mac)
  }

  package mutating func seal(_ message: JSON) throws -> Bytes {
    guard let frames = try channel?.pack(message), frames.count == 1 else { throw Noise.Failure("nothing to seal it with, or too much for one frame") }
    return frames[0]
  }

  package mutating func open(_ sealed: Bytes) throws -> JSON {
    guard let whole = try channel?.take(sealed) else { throw Noise.Failure("nothing to open it with, or only a part") }
    return try Channel.message(whole)
  }

  // MARK: Where the two begin

  static func text(number: String, host: String, sid: Bytes, _ guest: DoorGuest? = nil) -> Bytes {
    let channel = [name(guest), host] + (guest.map { [$0.of, $0.who] } ?? [])
    return lv("CPace255") + lv(number) + lv(Bytes(repeating: 0, count: 111)) + lv(Bytes(channel.joined(separator: "\0").utf8)) + lv(sid)
  }

  /// A point that only whoever knows the text can have (Elligator 2).
  static func start(from text: Bytes) -> Bytes {
    var r = Bytes(SHA512.hash(data: text).prefix(32))
    r[31] &= 127
    let one = Field(1), a = Field(486_662), twice = Field(r) * Field(r) + Field(r) * Field(r)
    let x = Field(minus: 486_662) * (one + twice).inverse
    return (((x + a) * x + one) * x).isSquare ? x.bytes : (Field(minus: 486_662) + Field(minus: 1) * x).bytes
  }
}

/// With its length before it, seven bits in a byte and the lowest first.
private func lv(_ data: Bytes) -> Bytes {
  var length = Bytes(), n = data.count
  while n > 127 {
    length.append(UInt8(128 | n & 127))
    n >>= 7
  }
  return length + [UInt8(n)] + data
}
private func lv(_ text: String) -> Bytes { lv(Bytes(text.utf8)) }

/// A number modulo p = 2^255 - 19, in four parts of 64 bits, the lowest first. It can be anything below 2^256; `bytes` has the one that is below p.
private struct Field {
  private static let p: [UInt64] = [0 &- 19, .max, .max, .max >> 1]
  private var part: [UInt64]

  init(_ n: UInt64) { part = [n, 0, 0, 0] }
  init(minus n: UInt64) { part = [Self.p[0] - n] + Self.p[1...] }
  /// 32 bytes, the lowest first.
  init(_ bytes: Bytes) { part = (0..<4).map { i in bytes[(i * 8)..<(i * 8 + 8)].reversed().reduce(0) { $0 << 8 | UInt64($1) } } }

  /// From eight parts. 2^256 is 38 more than twice p, so what is above it counts 38 times. After that 38 of it can be left above, and then one.
  private init(folding all: [UInt64]) {
    part = Array(all[..<4])
    var over: UInt128 = 0
    for i in 0..<4 {
      over += UInt128(part[i]) + 38 * UInt128(all[i + 4])
      (part[i], over) = (UInt64(truncatingIfNeeded: over), over >> 64)
    }
    for _ in 0..<2 {
      over *= 38
      for i in 0..<4 {
        over += UInt128(part[i])
        (part[i], over) = (UInt64(truncatingIfNeeded: over), over >> 64)
      }
    }
  }

  static func + (a: Field, b: Field) -> Field {
    var all = [UInt64](repeating: 0, count: 8), over: UInt128 = 0
    for i in 0..<4 {
      over += UInt128(a.part[i]) + UInt128(b.part[i])
      (all[i], over) = (UInt64(truncatingIfNeeded: over), over >> 64)
    }
    all[4] = UInt64(over)
    return Field(folding: all)
  }

  static func * (a: Field, b: Field) -> Field {
    var all = [UInt64](repeating: 0, count: 8)
    for i in 0..<4 {
      var over: UInt128 = 0
      for j in 0..<4 {
        over += UInt128(a.part[i]) * UInt128(b.part[j]) + UInt128(all[i + j])
        (all[i + j], over) = (UInt64(truncatingIfNeeded: over), over >> 64)
      }
      all[i + 4] = UInt64(over)
    }
    return Field(folding: all)
  }

  private func power(_ n: [UInt64]) -> Field {
    var out = Field(1)
    for bit in (0..<256).reversed() {
      out = out * out
      if n[bit / 64] >> (bit % 64) & 1 == 1 { out = out * self }
    }
    return out
  }

  /// Its power of p - 2.
  var inverse: Field { power([0 &- 21, .max, .max, .max >> 1]) }
  /// Its power of (p - 1) / 2 isn't -1.
  var isSquare: Bool { power([0 &- 10, .max, .max, .max >> 2]).bytes != Field(minus: 1).bytes }

  var bytes: Bytes {
    var part = part
    for _ in 0..<2 {
      var less = part, isUnder = false
      for i in 0..<4 {
        let (a, first) = part[i].subtractingReportingOverflow(Self.p[i]), (b, second) = a.subtractingReportingOverflow(isUnder ? 1 : 0)
        (less[i], isUnder) = (b, first || second)
      }
      if !isUnder { part = less }
    }
    return part.flatMap { n in (0..<8).map { UInt8(truncatingIfNeeded: n >> ($0 * 8)) } }
  }
}

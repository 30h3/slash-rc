import Foundation

/// The encrypted channel between this phone and its computer, inside the frames that a relay forwards. docs/cloud/protocol.md
/// describes it; web/channel.js is the other implementation.
///
/// Every connection starts with a handshake that proves both ends and gives it keys of its own. After that each frame opens
/// once, in order, in its own direction. Anything else ends the connection.
package struct Channel {
  package enum Kind: UInt8 {
    case pairing = 1, session = 2
    var name: String { self == .pairing ? "pair" : "session" }
    var pattern: String { self == .pairing ? "XXpsk0" : "KKpsk0" }
  }

  /// What both ends have to agree on before either can read the other.
  package struct Between {
    var relay: String, room: String, device = ""
    package init(relay: String, room: String, device: String = "") { (self.relay, self.room, self.device) = (relay, room, device) }
  }

  package static let version: UInt8 = 1
  static let piece = 60000 // bytes of a message in one frame
  static let head = 3 // flags (1) and padding length (2) before them
  static let last: UInt8 = 1 // flag: the message ends with this frame
  package static let toPhone = 8 * 1024 * 1024 // the longest message to this side: a snapshot can hold several long prompts

  package let hash: Bytes
  private var tx: Noise.Cipher
  private var rx: Noise.Cipher
  private let most: Int
  private var parts = Bytes()

  package init(_ hs: Noise.Handshake, most: Int = Channel.toPhone) {
    (tx, rx, hash, self.most) = (hs.tx, hs.rx, hs.hash, most)
  }

  /// With two keys that both ends have already, in place of a handshake: at the door (DoorRun.swift).
  init(sends: Bytes, hears: Bytes) {
    (tx, rx, hash, most) = (Noise.Cipher(key: sends), Noise.Cipher(key: hears), [], Channel.toPhone)
  }

  package static func prologue(_ kind: Kind, _ who: Between) -> Bytes {
    Bytes(["slash-rc e2e v1", kind.name, who.relay, who.room, who.device].joined(separator: "\0").utf8)
  }

  /// Sizes on the wire say little: at least 256 bytes, and above that rounded up by the Padmé rule, which adds 12% at most.
  package static func padded(_ n: Int) -> Int {
    if n <= 256 { return 256 }
    let e = n.bitWidth - 1 - n.leadingZeroBitCount
    let low = 1 << (e - (e.bitWidth - 1 - e.leadingZeroBitCount) - 1)
    return (n + low - 1) / low * low
  }

  /// The frames that carry one message.
  package mutating func pack(_ message: JSON) throws -> [Bytes] {
    let data = message.bytes
    return try stride(from: 0, to: data.count, by: Channel.piece).map { at in
      let piece = data[at..<min(at + Channel.piece, data.count)]
      let pad = Channel.padded(Channel.head + piece.count) - Channel.head - piece.count
      let flags = at + Channel.piece >= data.count ? Channel.last : 0
      return try tx.seal([flags, UInt8(pad >> 8), UInt8(pad & 255)] + piece + Bytes(repeating: 0, count: pad))
    }
  }

  /// Takes one frame and returns the message it completes, if it does, for `message` to read. Throws when anything about it is wrong.
  package mutating func take(_ frame: Bytes) throws -> Bytes? {
    let plain = try rx.open(frame)
    guard plain.count >= Channel.head, plain[0] <= Channel.last else { throw Noise.Failure("a malformed frame") }
    let end = plain.count - (Int(plain[1]) << 8 | Int(plain[2]))
    guard end >= Channel.head else { throw Noise.Failure("a malformed frame") }
    let piece = plain[Channel.head..<end]
    guard parts.count + piece.count <= most else { throw Noise.Failure("a message too long") }
    parts += piece
    if plain[0] != Channel.last {
      // Only the last piece may be short, so a message can't be made of countless empty frames.
      guard piece.count == Channel.piece else { throw Noise.Failure("a malformed frame") }
      return nil
    }
    defer { parts = [] }
    return parts
  }

  package static func message(_ data: Bytes) throws -> JSON {
    let v = try JSON(data)
    guard v.isObject else { throw Noise.Failure("not a message") }
    return v
  }
}

import Foundation
import Testing
@testable import SlashRCKit

let between = Channel.Between(relay: "relay.example.invalid", room: String(repeating: "r", count: 22), device: "phone-1")

/// A channel's two ends, the computer's played by the same code the other way round.
func channel(_ phone: Channel.Between = between, _ computer: Channel.Between = between) throws -> (phone: Channel, computer: Channel, raw: Noise.Cipher) {
  let p = try Noise.KeyPair(), c = try Noise.KeyPair()
  var a = try Noise.Handshake("KKpsk0", first: true, prologue: Channel.prologue(.session, phone), mine: p, theirs: c.open, psks: [psk])
  var b = try Noise.Handshake("KKpsk0", first: false, prologue: Channel.prologue(.session, computer), mine: c, theirs: p.open, psks: [psk])
  _ = try b.read(a.write())
  _ = try a.read(b.write())
  return (Channel(a), Channel(b, most: 256 * 1024), b.tx)
}

extension Channel {
  mutating func read(_ frame: Bytes) throws -> JSON? { try take(frame).map(Channel.message) }
}

func through(_ from: inout Channel, _ to: inout Channel, _ message: JSON) throws -> JSON? {
  var out: JSON?
  for frame in try from.pack(message) { out = try to.read(frame) }
  return out
}

@Test func `messages of every size arrive whole, both ways`() throws {
  var (phone, computer, _) = try channel()
  for n in [0, 1, 200, 60000 - 17, 60000 - 16, 60000 - 15, 150000] {
    let m: JSON = ["k": "x", "t": .text(String(repeating: "a", count: n))]
    #expect(try through(&phone, &computer, m) == m, "\(n)")
  }
  let big: JSON = ["k": "ev", "t": .text(String(repeating: "界", count: 1_200_000))] // 3.6 MB
  #expect(try through(&computer, &phone, big) == big)
  #expect(throws: Noise.Failure("a message too long")) { try through(&phone, &computer, ["t": .text(String(repeating: "a", count: 256 * 1024))]) }
}

@Test func `an answer's size on the wire doesn't say what it is`() throws {
  var phone = try channel().phone
  func size(_ decision: JSON) throws -> [Int] {
    try phone.pack(["k": "req", "id": 12, "m": "POST", "p": "/api/pending/AbCdEfGhIjKl", "b": ["sid": "0b0f7c1e-3c5e-4a7e-9d0e-1f2a3b4c5d6e", "epoch": "AbCdEfGhIjKl", "decision": decision]]).map(\.count)
  }
  #expect(try size("allow") == size("deny"))
  #expect(try size("session") == size("leave"))
  for n in stride(from: 1, to: 61000, by: 7) { #expect(Channel.padded(n) >= n && Double(Channel.padded(n)) <= max(256, Double(n) * 1.12), "padding \(n)") }
  #expect(Channel.padded(60003) + 16 <= 65535)
}

@Test func `a connection for another relay, computer or phone never opens`() throws {
  for other in [Channel.Between(relay: "other.example.invalid", room: between.room, device: "phone-1"), .init(relay: between.relay, room: String(repeating: "x", count: 22), device: "phone-1"), .init(relay: between.relay, room: between.room, device: "phone-2")] {
    #expect(throws: (any Error).self) { try channel(between, other) }
  }
}

@Test func `altered, repeated, dropped, reordered and returned frames end the connection`() throws {
  func fresh() throws -> (p: Channel, c: Channel, one: Bytes, two: Bytes) {
    var (p, c, _) = try channel()
    let one = try p.pack(["n": 1])[0], two = try p.pack(["n": 2])[0]
    return (p, c, one, two)
  }
  for at in [0, 5, 200, 271] {
    var x = try fresh()
    x.one[at] ^= 1
    #expect(throws: (any Error).self, "byte \(at)") { try x.c.read(x.one) }
  }
  var x = try fresh()
  #expect(try x.c.read(x.one) == ["n": 1])
  #expect(throws: (any Error).self, "repeated") { try x.c.read(x.one) }
  x = try fresh()
  #expect(throws: (any Error).self, "one was dropped") { try x.c.read(x.two) }
  x = try fresh()
  #expect(throws: (any Error).self, "its own frame, sent back") { try x.p.read(x.one) }
  x = try fresh()
  #expect(throws: (any Error).self, "cut short") { try x.c.read(Bytes(x.one.prefix(100))) }
  #expect(throws: (any Error).self, "from nowhere") { try x.p.read(Bytes(repeating: 0, count: 272)) }
}

@Test func `frames that open but break the format are refused`() throws {
  // A sender with the right keys that builds its frames by hand.
  func send(_ plain: Bytes) throws -> JSON? {
    var (phone, _, raw) = try channel()
    return try phone.read(raw.seal(plain))
  }
  func plain(_ flags: UInt8, _ pad: Int, _ data: Bytes) -> Bytes { [flags, UInt8(pad >> 8), UInt8(pad & 255)] + data + Bytes(repeating: 0, count: 253 - data.count) }
  let good = Bytes(#"{"a":1}"#.utf8)
  #expect(try send(plain(1, 246, good)) == ["a": 1])
  var broken = good
  broken[2] = 0xff
  for (what, p) in [
    ("an unknown flag", plain(2, 246, good)), ("more padding than frame", plain(1, 300, Bytes("{}".utf8))), ("no head", [0, 0]), ("nothing at all", []),
    ("not JSON", plain(1, 246, Bytes("{a:1}xx".utf8))), ("not an object", plain(1, 251, Bytes("[]".utf8))), ("null", plain(1, 249, Bytes("null".utf8))), ("not UTF-8", plain(1, 246, broken)),
    ("a short piece that isn't the last", plain(0, 246, good)),
  ] { #expect(throws: (any Error).self, "\(what)") { try send(p) } }
}

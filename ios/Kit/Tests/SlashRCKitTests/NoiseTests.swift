import Foundation
import Testing
@testable import SlashRCKit

/// The repository this package is in: some tests read the files that the JavaScript tests read.
let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../..").standardizedFileURL

extension Bytes {
  init(hex: String?) {
    let digits = Array((hex ?? "").utf8)
    self = stride(from: 0, to: digits.count, by: 2).map { UInt8(String(decoding: digits[$0..<$0 + 2], as: UTF8.self), radix: 16)! }
  }
  var hex: String { map { String(format: "%02x", $0) }.joined() }
}

let vectors = try! JSON(Bytes(Data(contentsOf: root.appending(path: "test/fixtures/noise-vectors.json"))))["vectors"].list

@Test(arguments: vectors) func `the handshake gives what the published vectors say`(v: JSON) throws {
  func side(_ who: String, first: Bool) throws -> Noise.Handshake {
    func pair(_ what: String) throws -> Noise.KeyPair? { try v["\(who)_\(what)"].text.map { try Noise.KeyPair(secret: Bytes(hex: $0)) } }
    return try Noise.Handshake(
      String(v["protocol_name"].text!.split(separator: "_")[1]), first: first, prologue: Bytes(hex: v["\(who)_prologue"].text), mine: pair("static")!,
      theirs: v["\(who)_remote_static"].text.map { Bytes(hex: $0) }, psks: v["\(who)_psks"].list.map { Bytes(hex: $0.text) }, ephemeral: pair("ephemeral"))
  }
  var a = try side("init", first: true), b = try side("resp", first: false)
  for (i, m) in v["messages"].list.enumerated() {
    let payload = Bytes(hex: m["payload"].text)
    func pass(_ from: inout Noise.Handshake, _ to: inout Noise.Handshake) throws {
      var tx = from.tx, rx = to.rx
      let wire = try from.done ? tx.seal(payload) : from.write(payload)
      #expect(wire.hex == m["ciphertext"].text, "message \(i + 1)")
      #expect(try (to.done ? rx.open(wire) : to.read(wire)) == payload, "payload \(i + 1)")
    }
    // After the handshake each side's counter goes on, so those are kept out here.
    if a.done { break }
    if i.isMultiple(of: 2) { try pass(&a, &b) } else { try pass(&b, &a) }
  }
  #expect(a.done && b.done)
  var ends = [(a.tx, b.rx), (b.tx, a.rx)]
  for (i, m) in v["messages"].list.enumerated().dropFirst(v["protocol_name"].text!.contains("_KK") ? 2 : 3) {
    let wire = try ends[i % 2].0.seal(Bytes(hex: m["payload"].text))
    #expect(wire.hex == m["ciphertext"].text, "message \(i + 1)")
    #expect(try ends[i % 2].1.open(wire).hex == m["payload"].text, "payload \(i + 1)")
  }
  #expect(a.hash == b.hash)
  if let hash = v["handshake_hash"].text { #expect(a.hash.hex == hash) }
}

let psk = Bytes.random(32)

/// Two ends that belong together, except for what a test changes.
func kk(prologues: (String, String) = ("same", "same"), psks: (Bytes, Bytes) = (psk, psk), phone: Bytes? = nil, computer: Bytes? = nil) throws -> (Noise.Handshake, Noise.Handshake) {
  let p = try Noise.KeyPair(), c = try Noise.KeyPair()
  return (
    try Noise.Handshake("KKpsk0", first: true, prologue: Bytes(prologues.0.utf8), mine: p, theirs: computer ?? c.open, psks: [psks.0]),
    try Noise.Handshake("KKpsk0", first: false, prologue: Bytes(prologues.1.utf8), mine: c, theirs: phone ?? p.open, psks: [psks.1])
  )
}

@Test func `a handshake fails when anything the two sides should share differs`() throws {
  var (a, b) = try kk()
  _ = try b.read(a.write())
  _ = try a.read(b.write())
  #expect(a.hash == b.hash)
  var tx = a.tx, rx = b.rx
  #expect(try rx.open(tx.seal([0xaa, 0xbb])) == [0xaa, 0xbb])

  for (what, pair) in [
    ("the prologue", try kk(prologues: ("same", "other"))), ("the pre-shared key", try kk(psks: (psk, Bytes(repeating: 0, count: 32)))),
    ("the phone's key", try kk(phone: Noise.KeyPair().open)), ("the computer's key", try kk(computer: Noise.KeyPair().open)),
  ] {
    var (a, b) = pair
    let first = try a.write()
    #expect(throws: (any Error).self, "\(what) differs") { try b.read(first) }
  }
}

@Test func `altered, cut, repeated or misplaced handshake messages are refused`() throws {
  for at in [0, 31, 32, 47] {
    var (a, b) = try kk(), m = try a.write()
    m[at] ^= 1
    #expect(throws: (any Error).self, "byte \(at)") { try b.read(m) }
  }
  var (a, b) = try kk()
  let m = try a.write()
  var other = try kk().1
  #expect(throws: Noise.Failure("the handshake was cut short")) { try other.read(Bytes(m.prefix(20))) }
  #expect(throws: Noise.Failure("out of turn")) { try a.write() }
  #expect(throws: Noise.Failure("out of turn")) { try b.write() }
  _ = try b.read(m)
  #expect(throws: Noise.Failure("out of turn")) { try b.read(m) }
}

@Test func `a public key that would give a predictable secret is refused`() throws {
  let me = try Noise.KeyPair()
  // Zero, one and the other points of small order, as RFC 7748 and the curve's authors list them.
  for point in [
    "0000000000000000000000000000000000000000000000000000000000000000", "0100000000000000000000000000000000000000000000000000000000000000",
    "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800", "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f", "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  ] { #expect(throws: (any Error).self, "\(point)") { try me.shared(with: Bytes(hex: point)) } }
}

@Test func `frames open once, in order, in their own direction only`() throws {
  var (a, b) = try kk()
  _ = try b.read(a.write())
  _ = try a.read(b.write())
  var tx = a.tx, rx = b.rx, back = a.rx
  let one = try tx.seal([1]), two = try tx.seal([2])
  #expect(throws: (any Error).self, "the second before the first") { try rx.open(two) }
  #expect(throws: (any Error).self, "sent back to where it came from") { try back.open(one) }
  #expect(try rx.open(one) == [1])
  #expect(throws: (any Error).self, "the same one again") { try rx.open(one) }
  #expect(try rx.open(two) == [2])
}

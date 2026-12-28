import Foundation
import Testing
@testable import SlashRCKit

private let value: JSON = ["m": "POST", "t": 1_766_600_000_000, "r": "abcDEF123_-x", "b": ["text": "héllo ✓\nline two"]]

@Test func `a blob opens with the same key and label, and only then`() throws {
  let key = Bytes.random(32), blob = try Seal.close(value, for: "/api/send", with: key)
  #expect(blob.wholeMatch(of: /[A-Za-z0-9_\-]+/) != nil)
  #expect(Seal.open(blob, for: "/api/send", with: key) == value)
  #expect(Seal.open(blob, for: "/api/other", with: key) == nil, "another label")
  #expect(Seal.open(blob, for: "/api/send", with: .random(32)) == nil, "another key")
  #expect(try Seal.close(value, for: "/api/send", with: key) != blob, "a fresh nonce every time")
}

@Test func `an altered or cut blob doesn't open`() throws {
  let key = Bytes.random(32), blob = try Seal.close(value, for: "x", with: key), bytes = Bytes(b64u: blob)!
  for at in [0, 11, 12, bytes.count - 17, bytes.count - 1] {
    var bad = bytes
    bad[at] ^= 1
    #expect(Seal.open(bad.b64u, for: "x", with: key) == nil, "byte \(at) flipped")
  }
  for bad in [String(blob.prefix(20)), "not base64!", ""] { #expect(Seal.open(bad, for: "x", with: key) == nil) }
}

@Test func `bytes as text`() {
  let bytes = (0..<257).map { UInt8(truncatingIfNeeded: $0 * 37) }
  for n in [0, 1, 2, 3, 31, 32, 33, 257] { #expect(Bytes(b64u: Bytes(bytes.prefix(n)).b64u) == Bytes(bytes.prefix(n))) }
  #expect(Bytes([0xfb, 0xff]).b64u == "-_8")
  for bad in ["a b", "+/", "ab=", "a", "ü"] { #expect(Bytes(b64u: bad) == nil, "\(bad)") }
  let key = Bytes.random(32).b64u
  #expect(Bytes(key: key) != nil)
  #expect(Bytes(key: Bytes(repeating: 0, count: 32).b64u.dropLast() + "B") == nil, "another spelling of the same key")
  #expect(Bytes(key: Bytes.random(31).b64u) == nil)
}

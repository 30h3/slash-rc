import CryptoKit
import Foundation
import Testing
@testable import SlashRCKit

/// The sealed address of docs/push.md. The service answers most mistakes in it with no more than "no", so what it has to be is held here to the byte.
@Suite("the address for notifications") struct PushTests {
  private static func key(_ byte: UInt8) throws -> P256.KeyAgreement.PrivateKey { try .init(rawRepresentation: Bytes(repeating: byte, count: 32)) }
  private static let day = Date(timeIntervalSince1970: 1_799_971_200) // 2027-01-15
  private static let mark: Bytes = [0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8], token = Bytes(repeating: 0xab, count: 32)
  private let theirs: P256.KeyAgreement.PrivateKey, computer: Bytes, service: PushService

  init() throws {
    theirs = try Self.key(0x22)
    computer = Bytes(try Self.key(0x33).publicKey.x963Representation)
    service = try #require(PushService(host: "push.example.org", key: "1.\(Bytes(theirs.publicKey.x963Representation).b64u)"))
  }

  /// What the service finds in one.
  private func opened(_ address: String) throws -> Bytes {
    let all = try #require(Bytes(b64u: String(address.trimmingPrefix("https://push.example.org/1/")))), phones = all[1..<66]
    let both = try theirs.sharedSecretFromKeyAgreement(with: .init(x963Representation: phones))
    let bits = both.hkdfDerivedSymmetricKey(using: SHA256.self, salt: phones + theirs.publicKey.x963Representation, sharedInfo: Data("slash-rc push 1".utf8), outputByteCount: 44).withUnsafeBytes(Bytes.init)
    return Bytes(try AES.GCM.open(.init(nonce: .init(data: bits[32...]), ciphertext: all[66..<(all.count - 16)], tag: all.suffix(16)), using: SymmetricKey(data: bits[..<32])))
  }

  // test/push-service.test.mjs has the same example. A change here breaks every phone that is out there.
  @Test("comes out the same as in the push service's tests") func example() throws {
    let made = try service.address(for: computer, asGuest: false, token: Self.token, mark: Self.mark, isDevelopment: false, at: Self.day, own: Self.key(0x11))
    #expect(made == "https://push.example.org/1/AQQCF-YX8LZEOSgnj5aZnmmiOk8sFSvfbWzfZuW4AoLU7RlKfevLl3EtLdo8qFqodlpW9F_HWFmWUvKJfGUwbleUR-wzl9n4J3yUgJc0r-8IDu4eTcEPlPEaciIOLz4LwWvpJIDmkWAr0nqOtY6lM-APe3v0H6I0paYR9DQHvesn-V_IxuNtwphbZ00M")
    let guests = try service.address(for: computer, asGuest: true, token: Self.token, mark: Self.mark, isDevelopment: false, at: Self.day, own: Self.key(0x11))
    #expect(guests == "https://push.example.org/2/AQQCF-YX8LZEOSgnj5aZnmmiOk8sFSvfbWzfZuW4AoLU7RlKfevLl3EtLdo8qFqodlpW9F_HWFmWUvKJfGUwbleUcXb0yL-OIzKTRGHN2AgjfwSI_oMA1u2bN7gdtM_FkaTg4DD3ktEuLis9pkHFmpwVq2-Njl3gJ6-mT4RyDX7pNy9iH8LTxt5g0OgR", "where this phone is a guest")
  }

  @Test("each has a key of its own, and any clock and any token will do") func others() throws {
    func address(_ date: Date, _ token: Bytes = PushTests.token) throws -> String { try service.address(for: computer, asGuest: false, token: token, mark: Self.mark, isDevelopment: true, at: date) }
    let one = try address(Self.day), two = try address(Self.day)
    #expect(try one != two && opened(one) == opened(two))
    #expect(try opened(one) == [1, 1, 123] + SHA256.hash(data: computer).prefix(16) + Self.mark + Self.token)
    // A phone whose clock was never set, and one that is far ahead.
    for (date, day) in [(Date(timeIntervalSince1970: 0), [0, 0]), (Date(timeIntervalSince1970: 1_767_225_600 + 86399), [0, 0]), (Date(timeIntervalSince1970: 1_767_312_000), [0, 1]), (Date(timeIntervalSince1970: 9e9), [255, 255])] as [(Date, Bytes)] {
      #expect(try Bytes(opened(address(date))[1...2]) == day, "\(date)")
    }
    for n in [16, 100] { #expect(try opened(address(Self.day, Bytes(repeating: 7, count: n))).count == 27 + n) }
  }

  @Test("an app that was built without a service, or with something else in its place, has none") func none() throws {
    let key = service.line
    for (host, line) in [("", ""), ("push.example.org", ""), ("", key), ("https://push.example.org", key), ("push.example.org/", key), ("push.example.org:8443", key), ("push", key), ("push.example.org", String(key.dropFirst(2))), ("push.example.org", "256.\(key.dropFirst(2))"), ("push.example.org", String(key.dropLast())), ("push.example.org", "1.BA\(key.dropFirst(4))"), ("$(PUSH_HOST)", "$(PUSH_KEY)")] {
      #expect(PushService(host: host, key: line) == nil, "\(host) \(line)")
    }
    #expect(PushService(host: "push.example.org", key: "255.\(key.dropFirst(2))") != nil)
  }

  @Test("which of Apple's two places an app is known at, by the profile it was signed with") func places() {
    func profile(_ entitlements: String) -> Data { Data([0x30, 0x82, 0xff, 0x00]) + Data("<?xml version=\"1.0\"?>\n<plist version=\"1.0\"><dict><key>Entitlements</key><dict>\(entitlements)</dict></dict></plist>".utf8) + Data([0x00, 0xfe, 0x31]) }
    #expect(PushService.isDevelopment(profile: profile("<key>aps-environment</key><string>development</string>")))
    for other in [nil, Data(), profile("<key>aps-environment</key><string>production</string>"), profile(""), Data("<plist".utf8), Data("</plist><plist".utf8)] { #expect(!PushService.isDevelopment(profile: other)) }
  }

  @Test("what a computer has to ring with is kept with its keys, and nothing about it is the token") func kept() throws {
    var entry = Entry(name: "studio", keys: .home(HomeKeys(base: URL(string: "http://192.0.2.7:9480")!, id: "aaaaaaaaaaaa", key: Self.token)))
    entry.ring = Bell.Ring(mark: Self.mark, key: computer.b64u, made: "x", since: Self.day)
    #expect(Entry(try JSON(entry.json.bytes)) == entry)
    #expect(Entry(entry.json.with("ring", ["mark": "short", "key": "k"]))?.ring == nil)
  }
}

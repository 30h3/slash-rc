import CryptoKit
import Foundation
import Testing
@testable import SlashRCKit

/// iOS allows them, and Apple answers at once.
@MainActor private final class Willing: Bell.System {
  weak var bell: Bell?
  var isOn = false
  func isAllowed() async -> Bool? { true }
  func ask() async {}
  func register() {
    isOn = true
    bell?.arrived(Data(repeating: 7, count: 32))
  }
  func unregister() { isOn = false }
  func clear() {}
}

/// Takes nothing while there is no room, as the Keychain of a full iPhone may.
private final class Full: KeyStore, @unchecked Sendable {
  private let kept = MemoryKeys()
  var isFull = false
  func entries() -> [String: Data] { kept.entries() }
  func save(_ data: Data, as name: String) throws { if isFull { throw Keychain.Failure.status(errSecDiskFull) } else { kept.save(data, as: name) } }
  func remove(_ name: String) { kept.remove(name) }
}

// What happens between the app, a computer and Apple is in ios/test/bell.test.mjs.
@Suite("notifications on an iPhone that can't keep anything") @MainActor struct BellTests {
  private let keys = Full()

  private func start() async throws -> (Phone, Bell, Willing) {
    let system = Willing(), key = P256.KeyAgreement.PrivateKey().publicKey.x963Representation
    let bell = Bell(try #require(PushService(host: "push.example.org", key: "1.\(Bytes(key).b64u)")), system, isDevelopment: false), phone = Phone(name: "Phone", keys: keys, bell: bell)
    system.bell = bell
    phone.start()
    try await Task.sleep(for: .milliseconds(50))
    return (phone, bell, system)
  }

  @Test("the switch counts for now, the app says so, and it is kept as soon as there is room") func room() async throws {
    let (phone, bell, system) = try await start()
    await bell.turnOn()
    #expect(system.isOn && bell.words.hasPrefix("On. "))
    keys.isFull = true
    bell.turnOff()
    #expect(!system.isOn && bell.words == "Off for now. This iPhone couldn't keep that, so they are on again when the app starts.")
    #expect(try await start().1.state == .on)
    keys.isFull = false
    phone.setVisible(true)
    #expect(bell.words.hasPrefix("Off. "))
    #expect(try await start().1.state == .off)

    keys.isFull = true
    await bell.turnOn()
    #expect(system.isOn && bell.words == "On for now. This iPhone couldn't keep that, so they are off again when the app starts.")
    #expect(try await start().1.state == .off)
  }

  @Test("in front, somebody else's computer can only say that something is shared, whatever it rings with") func foreign() async throws {
    let (phone, bell, _) = try await start(), marks = [Bytes(repeating: 1, count: 8), Bytes(repeating: 2, count: 8)]
    for (mark, owner) in zip(marks, [nil, "bob"]) {
      var entry = Entry(name: "x", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: "R\(mark[0])", id: "bbbbbbbbbbbb", key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))))
      (entry.owner, entry.ring) = (owner, Bell.Ring(mark: mark, key: "key \(mark[0])"))
      phone.add("c\(mark[0])", entry)
    }
    let shown = marks.map { mark in [Bell.News.attention, .suggested, .shared].map { bell.shows(mark.b64u, about: $0) } }
    #expect(shown == [[true, true, true], [false, false, true]])
  }
}

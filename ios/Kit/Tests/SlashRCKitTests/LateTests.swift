import Foundation
import Testing
@testable import SlashRCKit

/// What waits for a moment can be called off just when that is over. If the main thread has something else to do then, as it does whenever a
/// screen is laid out, the time is up already, and nobody has come to that yet.
@Suite("called off just when its time is over", .serialized, .timeLimit(.minutes(1))) @MainActor struct LateTests {
  /// Lets what waits begin, and is busy until its time is up, with some more: the system may wake it a little late.
  private func pass(_ time: Duration) async throws {
    let end = ContinuousClock.now + time * 1.2 + .milliseconds(50)
    try await Task.sleep(for: .milliseconds(50))
    block(until: end)
  }
  private func block(until end: ContinuousClock.Instant) { while .now < end { usleep(1000) } }
  /// Whoever has been called off has had its turn after this.
  private func settle() async throws { try await Task.sleep(for: .milliseconds(20)) }

  private func until<T>(_ what: String, _ value: () -> T?) async throws -> T {
    for _ in 0..<1000 {
      if let v = value() { return v }
      try await Task.sleep(for: .milliseconds(5))
    }
    throw LinkError(message: "waited in vain for \(what)")
  }
  private func request(_ phone: Phone, in session: String) async throws -> Card {
    DemoLink.pace = 0.02
    phone.place = try await until("the session") { phone.rows.first { $0.session.id == session }?.id }
    return try await until("a request") { phone.conversation?.ready == true ? phone.conversation?.open : nil }
  }

  @Test("a request that moves then takes no tap, and no words, until it has been there for a moment") func moved() async throws {
    let phone = Phone.demo(), card = try await request(phone, in: "checkout")
    for _ in 0..<3 {
      card.settle(anew: true)
      try await pass(Card.settles)
      card.settle(anew: true)
      try await settle()
      #expect(!card.canChoose && !card.canTell)
      #expect(await card.choose(.allow) == nil)
    }
    try await Task.sleep(for: Card.settles + .milliseconds(100))
    #expect(card.canTell)
    #expect(await card.choose(.allow) == "allowed")
  }

  @Test("what became of a request is put right then, and stays to be read") func corrected() async throws {
    let phone = Phone.demo(), card = try await request(phone, in: "notes")
    card.end("answered", mine: true)
    try await pass(Card.stays)
    card.end("timeout")
    try await settle()
    #expect(phone.conversation?.shows(card) == true)
  }

  @Test("a computer that is back then isn't away") func back() async throws {
    let phone = Phone(name: "Phone", keys: MemoryKeys()), c = phone.add("n", home)
    c.link.onStatus(Link.Status(state: .live))
    c.link.onStatus(Link.Status(state: .down))
    try await pass(.seconds(2))
    c.link.onStatus(Link.Status(state: .live))
    try await settle()
    #expect(!c.isAway)
  }

  @Test("whoever opens a session then isn't taken to what a notification was about") func elsewhere() async throws {
    let phone = Phone(name: "Phone", keys: MemoryKeys()), c = phone.add("n", home), mark = Bytes(repeating: 7, count: 8)
    func session(_ id: String, _ state: String) -> JSON { ["sid": .text(id), "online": true, "state": .text(state)] }
    phone.start()
    c.keep(Bell.Ring(mark: mark, key: "a computer's"))
    c.link.onStatus(Link.Status(state: .live))
    phone.answer(mark.b64u)
    try await settle()
    c.link.onEvent("hello", ["computer": "studio", "sessions": .list([session("a", "idle"), session("b", "idle")])])
    c.link.heard()
    try await pass(.milliseconds(100))
    phone.place = Place(computer: "n", session: "a")
    c.link.onEvent("session", session("b", "waiting"))
    try await Task.sleep(for: .milliseconds(300))
    #expect(phone.place?.session == "a")
  }
}

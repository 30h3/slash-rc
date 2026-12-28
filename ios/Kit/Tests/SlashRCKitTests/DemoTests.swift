import Foundation
import Testing
@testable import SlashRCKit

@Suite("the demo", .timeLimit(.minutes(1))) @MainActor struct DemoTests {
  let phone: Phone

  init() {
    DemoLink.pace = 0.02
    phone = Phone.demo()
  }

  private func until<T>(_ what: String, _ value: () -> T?) async throws -> T {
    for _ in 0..<1000 {
      if let v = value() { return v }
      try await Task.sleep(for: .milliseconds(5))
    }
    throw LinkError(message: "waited in vain for \(what)")
  }
  private func state(_ id: String) -> Session.State? { phone.rows.first { $0.session.id == id }?.session.state }

  private func open(_ id: String) async throws -> Conversation {
    phone.place = try await until("\(id) in the list") { phone.rows.first { $0.session.id == id }?.id }
    return try await until("the conversation") { phone.conversation?.ready == true ? phone.conversation : nil }
  }
  /// The request that is open, as if it had been on the screen for a moment.
  private func card(_ c: Conversation, not old: Card? = nil) async throws -> Card {
    let card = try await until("a request") { c.open === old ? nil : c.open }
    card.settleNow()
    return card
  }
  private func says(_ c: Conversation, _ words: String) async throws {
    _ = try await until("“\(words)”") { c.items.contains { if case .said(let r) = $0 { r.text.contains(words) } else { false } } ? true : nil }
  }

  @Test("it has a session for everything the app can do, and is over when it is left") func list() async throws {
    let rows = try await until("the list, with what they ask") { phone.rows.count { $0.session.waits != nil } < 3 ? nil : phone.rows }
    #expect(rows.map(\.session.id) == ["checkout", "notes", "photos", "release", "login"])
    #expect(rows.map(\.session.state) == [.waiting, .waiting, .waiting, .working, .idle])
    #expect(rows.compactMap(\.session.waits?.kind) == [.permission, .question, .plan])
    #expect(rows.allSatisfy { !$0.session.folder.isEmpty && $0.session.tool.app == "Example tool" })
    let computer = rows[0].computer
    #expect(await computer.phones().map(\.isThis) == [true])
    phone.end()
    #expect(phone.computers.isEmpty)
    _ = try await until("the end of the connection") { computer.live ? nil : true }
  }

  @Test("a command and a change can be allowed, one after the other") func allow() async throws {
    let c = try await open("checkout"), first = try await card(c)
    #expect(first.title.plain == "Run this command?" && first.isWhole && first.hasRule)
    #expect(await first.choose(.allow) == "allowed")
    let second = try await card(c, not: first)
    #expect(second.title.plain == "Make this change?" && second.request?.blocks.count == 3)
    #expect(await second.choose(.session) == "allowed-session")
    try await says(c, "Done. The checkout is online")
    _ = try await until("the end") { state("checkout") == .idle ? true : nil }
  }

  @Test("a tap in the first moment was meant for something else and doesn't count, and nothing about the buttons says so") func moment() async throws {
    let c = try await open("checkout"), card = try await until("a request") { c.open }
    card.settle(anew: true)
    #expect(card.can(.allow) && card.can(.deny) && card.can(.session))
    #expect(await card.choose(.allow) == nil)
    try await Task.sleep(for: Card.settles + .milliseconds(200))
    #expect(await card.choose(.allow) == "allowed")
  }

  @Test("denied with words, it hears them, and says that it is a demo") func deny() async throws {
    let c = try await open("checkout")
    _ = try await card(c)
    c.draft = "Only the staging server"
    await c.send()
    try await says(c, "Only the staging server")
    try await says(c, "This is a demo")
    #expect(!c.items.contains { if case .said(let r) = $0 { r.text.contains("is online") } else { false } })
    c.draft = "And now?"
    await c.send()
    try await says(c, "Still the demo")
  }

  @Test("the questions, with a choice and in one's own words") func answer() async throws {
    let c = try await open("notes"), card = try await card(c)
    card.pick(0)
    card.turn(to: 1)
    for i in [0, 2] { card.pick(i) }
    card.write("Drawings")
    card.settleNow()
    #expect(await card.choose(.answer) == "answered")
    try await says(c, "Good: in plain files, with search, reminders and “Drawings”.")
    try await says(c, "The first version works")
  }

  @Test("what is left to the computer is answered there") func leave() async throws {
    let c = try await open("notes")
    #expect(await (try card(c)).choose(.leave) == "left")
    _ = try await until("the computer's turn") { state("notes") == .computer ? true : nil }
    try await says(c, "Good: in plain files, with search. I'll")
  }

  @Test("a plan") func plan() async throws {
    let c = try await open("photos"), card = try await card(c)
    #expect(card.title.plain == "Start on this plan?" && card.request?.isUnshown == false && card.warnings.isEmpty)
    #expect(await card.choose(.allow) == "allowed")
    try await says(c, "Your library is tidy")
  }

  @Test("one that works can be stopped, and a message waits for the end of the turn") func stop() async throws {
    DemoLink.pace = 0.2
    defer { DemoLink.pace = 0.02 }
    let c = try await open("release")
    c.draft = "Shorter, please"
    await c.send()
    _ = try await until("the message to wait") { c.items.contains { if case .message(let m) = $0 { m.state == .queued } else { false } } ? true : nil }
    #expect(await c.stop())
    try await says(c, "This is a demo")
    #expect(c.items.contains { if case .said(let r) = $0 { r.ending == "Stopped" } else { false } })
  }

  @Test("a session that isn't shared any more is gone") func off() async throws {
    let c = try await open("login")
    await c.stopSharing()
    _ = try await until("it to go") { state("login") == nil ? true : nil }
    #expect(phone.place == nil && phone.toasts.last?.title == "Session closed")
  }
}

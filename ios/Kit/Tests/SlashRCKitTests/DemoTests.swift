import CoreGraphics
import Foundation
import ImageIO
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
    let there = phone.connections(of: computer)
    there.ask()
    #expect(try await until("what is connected") { there.lines.isEmpty ? nil : there.lines.map(\.name) } == ["iPhone, this one"])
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

  // MARK: Sharing

  private func user(_ c: Conversation, _ text: String) async throws -> Record {
    try await until("“\(text)” in the conversation") { c.items.lazy.compactMap { if case .said(let r) = $0, r.kind == .user, r.text == text { r } else { nil } }.first }
  }

  @Test("somebody watches and suggests something: it goes as theirs, or as one's own") func suggested() async throws {
    let c = try await open("login"), one = try #require(c.suggestions.first)
    #expect(c.top.words == "Connected · anna is watching" && !c.top.isCall)
    #expect(await c.accept(one, from: .them) == .done)
    #expect(try await user(c, one.text).origin(for: nil) == "anna, sent on by you")
    #expect(c.suggestions.isEmpty)
  }

  @Test("whoever watches is in and out by a tap, and a session has the name that one gives it") func sharing() async throws {
    let c = try await open("release"), place = try #require(phone.place)
    phone.connections(of: c.computer).ask()
    let anna = try await until("whom to share with") { phone.candidates(for: place).first }
    #expect(anna.isIn && anna.watches == nil && c.session?.title(forGuests: false) == "Example tool session")
    #expect(await phone.share(place, with: anna.id, everything: true) == .done)
    #expect(try await until("anna to watch") { c.session?.watchers.first }.words == "Watching now. Sees everything")
    #expect(await phone.rename(place, to: "For Friday") == .done)
    #expect(try await until("the name") { c.session?.given } == "For Friday")
    #expect(await phone.unshare(place, with: anna.id) == .done)
    _ = try await until("anna to be out") { c.session?.watchers.isEmpty == true ? true : nil }
  }

  @Test("models and commands: one asks first, and leads to the new conversation") func orders() async throws {
    let c = try await open("login")
    #expect(await c.loadMenu() == .done)
    let menu = try #require(c.menu)
    #expect(menu.isUsed("opus") && !menu.isUsed("sonnet"))
    #expect(await c.use(model: "sonnet") == .done)
    #expect(try await until("the other model") { c.orders.last?.state == .done ? c.orders.last?.words : nil } == "Sonnet 5 is in use now.")
    let clear = try #require(menu.commands.first { $0.name == "clear" })
    #expect(await c.run(clear) == .asks(clear.warning!))
    #expect(await c.run(clear, knows: true) == .done)
    _ = try await until("the new conversation") { phone.place?.session == "login-new" ? true : nil }
  }

  @Test("a session of somebody else's: only to watch, and to suggest something") func watching() async throws {
    _ = try await until("what ben shares") { phone.sharedRows.first }
    phone.place = phone.sharedRows[0].id
    let c = try await until("the conversation") { phone.conversation?.ready == true ? phone.conversation : nil }
    #expect(c.isGuest && c.top.words == "Shared by ben · live" && c.begins == "You see the session from here on" && c.hint == "Suggest something to ben")
    c.draft = "Is there a train?"
    await c.send()
    #expect(try await until("it to wait") { c.suggestions.first }.words("ben") == "Waiting for ben")
    #expect(try await user(c, "Is there a train?").origin(for: c.session?.shared) == "you, sent on by ben")
    #expect(!c.talk.contains { if case .suggestion = $0 { true } else { false } }, "the message is in its place")
    #expect(!phone.rows.contains { $0.session.id == "trip" })
  }

  // MARK: Pictures

  /// A grey one, as a file that the phone takes a moment to read.
  private func file(_ width: Int = 90, _ height: Int = 60) -> @Sendable () async throws -> Data {
    {
      try await Task.sleep(for: .milliseconds(5))
      let paper = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
      let data = NSMutableData(), out = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
      CGImageDestinationAddImage(out, paper.makeImage()!, nil)
      CGImageDestinationFinalize(out)
      return data as Data
    }
  }
  private func ready(_ c: Conversation, _ count: Int) async throws -> [Picture] {
    try await until("\(count) pictures") { c.pictures.count == count && c.pictures.allSatisfy { $0.whole != nil } ? c.pictures : nil }
  }
  /// What somebody wrote that is part of the conversation now, the latest.
  private func written(_ c: Conversation, not old: Record? = nil) async throws -> Record {
    try await until("the message in the conversation") { c.items.lazy.compactMap { if case .said(let r) = $0, r.kind == .user, r.via == "phone", r.id != old?.id { r } else { nil } }.last }
  }

  @Test("pictures go along with a message, and one can go alone") func pictures() async throws {
    let c = try await open("login")
    #expect(c.takesPictures && c.spare == 6 && !c.canSend)
    c.add([file(), file(3000, 60), file()])
    #expect(c.pictures.count == 3 && c.spare == 3 && !c.canSend) // they are being made ready
    let three = try await ready(c, 3)
    #expect(c.canSend)
    c.takeOut(three[0])
    c.draft = "Which one is better?"
    await c.send()
    #expect(c.pictures.isEmpty && c.draft.isEmpty)
    let first = try await until("the message") { c.items.lazy.compactMap { if case .message(let m) = $0 { m } else { nil } }.last }
    #expect(first.words(c.tool) == "Sending 1 of 2…" && first.canTakeBack && first.pictures == Array(three[1...]))
    let said = try await written(c)
    #expect(said.text == "Which one is better?" && said.pictures.map(\.id) == three[1...].map(\.id) && said.pictures[0].small == nil)
    let shown = try await c.look(at: said.pictures[0])
    #expect(shown.small == three[1].small && shown.whole == three[1].whole) // its own copy

    c.add([file()])
    let one = try await ready(c, 1)[0]
    await c.send()
    let alone = try await written(c, not: said)
    #expect(alone.text.isEmpty && alone.pictures.map(\.id) == [one.id])
  }

  @Test("no more than six go together, and one that can't be read says so") func six() async throws {
    let c = try await open("login")
    c.add([{ throw LinkError(message: "It isn't on this phone.") }, { Data("no picture".utf8) }])
    _ = try await until("them to go") { c.pictures.isEmpty ? true : nil }
    #expect(phone.toasts.filter(\.isError).map { "\($0.title): \($0.text)" } == ["Couldn't add a picture: It isn't on this phone.", "Couldn't add a picture: This phone can't read it. Is it a picture?"])
    #expect(c.draft.isEmpty && !c.canSend && c.computer.drafts.isEmpty)
    c.add(Array(repeating: file(), count: 8))
    _ = try await ready(c, 6)
    #expect(c.spare == 0 && phone.toasts.last?.title == "No more than 6 pictures")
  }

  @Test("one that takes long to get holds nothing up but the sending, and the box says so") func slow() async throws {
    let c = try await open("login")
    c.add([{ try await Task.sleep(for: .seconds(60)); return Data() }, file()])
    _ = try await until("the second") { c.pictures.last?.whole }
    #expect(!c.canSend && c.awaits == "Still getting 1 of 2 pictures. You can send them once they're here.")
    c.takeOut(c.pictures[0])
    #expect(c.canSend && c.awaits == nil)
    c.add([{ throw URLError(.notConnectedToInternet) }])
    _ = try await until("it to go") { c.pictures.count == 1 ? true : nil }
    #expect(phone.toasts.last?.text == "This phone couldn't get it. One that is only in iCloud needs the internet." && c.canSend)
  }

  @Test("one that is taken back while its pictures are on their way is in the box again") func early() async throws {
    let c = try await open("login")
    c.add([file(), file()])
    let two = try await ready(c, 2)
    c.draft = "Never mind"
    await c.send()
    let message = try await until("the message") { c.items.lazy.compactMap { if case .message(let m) = $0 { m } else { nil } }.last }
    await c.discard(message)
    #expect(c.draft == "Never mind" && c.pictures == two && c.canSend)
    try await Task.sleep(for: .milliseconds(100))
    #expect(!c.items.contains { if case .message = $0 { true } else { false } } && c.pictures == two)
  }

  @Test("if one comes back with more pictures than go together, some have to be taken out first") func many() async throws {
    let c = try await open("login")
    c.add(Array(repeating: file(), count: 4))
    _ = try await ready(c, 4)
    await c.send()
    let message = try await until("the message") { c.items.lazy.compactMap { if case .message(let m) = $0 { m } else { nil } }.last }
    c.add(Array(repeating: file(), count: 3))
    await c.discard(message)
    let all = try await ready(c, 7)
    #expect(c.spare == -1 && !c.canSend && c.note?.hasPrefix("6 pictures at most") == true)
    c.takeOut(all[0])
    #expect(c.spare == 0 && c.canSend && c.note == nil)
  }

  @Test("a picture goes along with what to do instead, and with an answer") func instead() async throws {
    var c = try await open("checkout")
    _ = try await card(c)
    c.add([file()])
    let one = try await ready(c, 1)[0]
    #expect(c.sends == "Deny and send" && c.note != nil)
    await c.send()
    #expect(try await written(c).pictures.map(\.id) == [one.id])
    #expect(c.items.contains { if case .steps(let calls) = $0 { calls.contains { Line([$0], isOpen: false).alarm.hasPrefix("Denied") } } else { false } })

    c = try await open("notes")
    let card = try await card(c)
    card.pick(1)
    c.add([file(), file()])
    let two = try await ready(c, 2)
    await c.send()
    #expect(card.answers[0].pictures == two && card.answers[0].picked.isEmpty && c.pictures.isEmpty && card.page == 1 && c.spare == 4)
    card.turn(to: 0)
    card.rewrite()
    #expect(card.answers[0].isEmpty && c.pictures == two)
    card.settleNow()
    await c.send()
    card.settleNow()
    card.pick(0)
    #expect(await card.choose(.answer) == "answered")
    try await says(c, "Good: what you show me, with search")
  }

  @Test("a session that isn't shared any more is gone") func off() async throws {
    let c = try await open("login")
    await c.stopSharing()
    _ = try await until("it to go") { state("login") == nil ? true : nil }
    #expect(phone.place == nil && phone.toasts.last?.title == "Session closed")
  }
}

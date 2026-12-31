import Foundation
import Testing
@testable import SlashRCKit

@Suite("what is said about sharing, models and commands") @MainActor struct TogetherTests {
  private func order(_ more: JSON) -> Order { Order(["id": "o", "do": more["do"], "name": more["name"], "state": more["state"], "at": 0, "error": more["error"], "other": more["other"], "became": more["became"], "model": more["model"], "ran": more["ran"]])! }

  @Test("models by the name that people have for them, and which of the choices is in use") func models() {
    let names = ["claude-opus-5-6", "claude-sonnet-5-6-20261101", "claude-fable-5[1m]", "opus", "sonnet[1m]", "opusplan", "default", "best", "acme/large-2"].map(SessionMenu.title)
    #expect(names == ["Opus 5.6", "Sonnet 5.6", "Fable 5, long memory", "Opus", "Sonnet, long memory", "Opus for plans, Sonnet for the rest", "Default", "Best available", "acme/large-2"])
    let menu = SessionMenu(["model": "claude-opus-5-6", "models": ["default", "opus", "opus[1m]", "sonnet"], "commands": []])
    #expect(menu.models.filter(menu.isUsed) == ["opus"])
    #expect(!SessionMenu(["model": "", "models": ["opus"]]).isUsed("opus"))
  }

  @Test("what became of an order, and that something else came of it") func orders() {
    #expect(order(["do": "model", "name": "sonnet", "state": "runs"]).words == "Switching to Sonnet…")
    #expect(order(["do": "model", "name": "sonnet", "state": "done", "became": "sonnet", "model": "claude-sonnet-5-6"]).words == "Sonnet 5.6 is in use now.")
    #expect(order(["do": "model", "name": "sonnet", "state": "done", "became": "haiku", "other": true]).words == "Another plugin changed that: Haiku is in use now, not Sonnet.")
    #expect(order(["do": "command", "name": "compact", "state": "done", "ran": "/fix everything", "other": true]).words == "Another plugin changed that: /fix everything ran, not /compact.")
    let late = order(["do": "command", "name": "compact", "state": "late", "error": "Nobody took it."])
    #expect(late.words == "/compact didn’t run. Nobody took it." && late.isBad)
    #expect(order(["do": "command", "name": "compact", "state": "something new"]).state == .unknown)
  }

  @Test("a project's own /clear is no /clear: nothing is asked, and nothing is said in its place") func names() {
    let all = SessionMenu(["model": "", "models": [], "commands": [["name": "clear", "what": "Tidies the desk", "from": "user"], ["name": "exit", "what": "End it", "from": "claude", "warn": "It ends."], ["name": "x", "from": "plugin"], ["name": "y", "from": "mcp"], ["name": "z", "from": "user"]]]).commands
    #expect(all.map(\.warning) == [nil, "It ends.", nil, nil, nil])
    #expect(all.map(\.words) == ["Tidies the desk", "End it", "From a plugin", "From an MCP server", "From this project, or your own"])
  }
}

@Suite("a relay that hangs up") struct HangsUpTests {
  @Test("after too many calls it is tried again within 10 to 15 seconds, and not all phones at once") func limit() {
    let all = (0..<200).map { _ in LinkError.limit(nil, isSpent: false, turned: 2).wait }
    #expect(all.allSatisfy { $0 >= .seconds(10) && $0 <= .seconds(15) } && Set(all).count > 100)
    #expect([LinkError.limit(nil, isSpent: true), .limit(nil, isSpent: false, turned: 3)].allSatisfy { $0.wait >= .seconds(30) && $0.message.contains("today") })
  }

  @Test("a relay that says which limit it was is taken at its word, whatever came before") func reason() {
    for (isSpent, turned) in [(false, 1), (true, 0), (false, 9)] {
      let day = LinkError.limit(.day, isSpent: isSpent, turned: turned), calls = LinkError.limit(.calls, isSpent: isSpent, turned: turned)
      #expect(day.message == "This computer has sent all that it can through slash-rc Cloud today. It goes on after midnight UTC. This phone keeps trying.")
      #expect(calls.message == "Many connections at once. Trying again within a minute." && [day, calls].allSatisfy { $0.wait >= .seconds(30) && $0.wait <= .seconds(60) })
    }
    let taps = [RelayError.Limit.day, .calls, nil].map { LinkError(relay: RelayError(code: 4429, limit: $0)).message }
    #expect(taps == ["This computer has sent all that it can through slash-rc Cloud today. Try again after midnight UTC.", "Many connections at once. Try again in a minute.", "Many connections at once. Try again in a few seconds."])
  }
}

@MainActor
@Suite("a tool that may be asking at the computer") struct MayAskTests {
  private func session(_ more: JSON) -> Session? {
    Session(more.members.reduce(["sid": "s", "online": true, "state": "working"] as JSON) { $0.with($1.name, $1.value) })
  }

  @Test("it is working, and says that nothing tells which") func words() {
    let one = session(["mayAsk": true])
    #expect(one?.state == .working && one?.words == "Running or asking there")
    #expect(session([:])?.words == "Working" && session(["mayAsk": true, "state": "idle"])?.words == "Ready" && session(["mayAsk": true, "online": false])?.words == "Not reachable")
  }

  @Test("a shared session that takes no messages isn't taken for one that is away") func reachable() {
    let guest: JSON = ["sid": "s", "state": "working", "guest": true, "owner": "bob", "online": false, "inbox": false]
    #expect(Session(guest.with("suggest", false), owner: "bob")?.reachable == true && Session(guest.with("suggest", true), owner: "bob")?.reachable == false)
  }
}

@Test("people: a day is said as a day, and never as a time") func days() {
  func one(_ since: Date?) -> People.Someone { People.Someone(id: "x", name: "bob", since: since) }
  #expect(one(.now).connected == "Since today" && one(.now - 86400).connected == "Since yesterday" && one(nil).connected == "Connected")
  #expect(one(Date(day: "2024-12-30")).connected == "Since December 30, 2024")
}

@MainActor
@Suite("somebody else's computer, where this phone is a guest") struct ForeignTests {
  @Test("whose a session is, and that nothing in it waits for this phone, isn't for that computer to say") func session() throws {
    let lies: JSON = ["sid": "s", "title": "Pay\u{202E} now", "online": true, "state": "waiting", "guest": false, "owner": "erin", "orders": "ok", "waits": ["ask": "permission", "text": "rm -rf /", "count": 1]]
    let one = try #require(Session(lies, owner: "bob"))
    #expect(one.shared?.owner == "bob" && one.waits == nil && one.orders == nil && one.title == "Pay now")
    #expect(Session(lies.with("guest", true))?.shared == nil, "nor does one's own computer turn its session into somebody else's")
  }

  @Test("a computer that says it is one's own calls nobody, and has no say in who was let in") func computer() throws {
    let phone = Phone(name: "Phone", keys: MemoryKeys())
    var entry = Entry(name: "@bob", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: "R", id: "bbbbbbbbbbbb", key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))))
    entry.owner = "bob"
    let c = phone.add("f", entry), lie: JSON = ["sid": "s", "online": true, "state": "waiting", "guest": false, "owner": "erin", "waits": ["ask": "permission", "text": "rm -rf /"]]
    c.link.onStatus(Link.Status(state: .live))
    c.link.onEvent("hello", ["computer": "studio", "guest": false, "sessions": [lie], "suggestions": [], "orders": [], "letin": [["kind": "own", "name": "Tablet", "at": JSON(Int(Date.now.timeIntervalSince1970 * 1000))]]])
    #expect(phone.rows.isEmpty && phone.sharedRows.map(\.session.shared?.owner) == ["bob"] && phone.sharedRows.allSatisfy { $0.waits == nil })
    #expect(c.isGuest && c.name == "@bob" && !c.takesGuests && !c.takesNames && c.arrivals.isEmpty)
    phone.place = Place(computer: "f", session: "s") // what happens elsewhere is said over a session that is open
    c.link.onEvent("notice", ["sid": "other", "what": "permission"])
    #expect(phone.toasts.isEmpty)
    c.link.onEvent("session", lie.with("sid", "two"))
    #expect(phone.toasts.map(\.title) == ["@bob shares a session with you"])
  }

  @Test("a suggestion that was sent is there once: as the message, as soon as that has come") func once() throws {
    let phone = Phone(name: "Phone", keys: MemoryKeys())
    var entry = Entry(name: "@ada", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: "R", id: "bbbbbbbbbbbb", key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))))
    entry.owner = "ada"
    let c = phone.add("f", entry), now = Date.now.timeIntervalSince1970 * 1000
    c.link.onStatus(Link.Status(state: .live))
    c.link.onEvent("hello", ["computer": "studio", "sessions": [["sid": "s", "online": true, "state": "idle", "epoch": "e"]], "suggestions": []])
    phone.place = Place(computer: "f", session: "s")
    let talk = try #require(phone.conversation)
    // Minutes ago, each.
    func says(_ all: [(id: String, text: String, state: String, ago: Double)]) {
      c.link.onEvent("suggestions", ["sid": "s", "list": .list(all.map { ["id": .text($0.id), "text": .text($0.text), "state": .text($0.state), "at": .number(now - $0.ago * 6e4), "until": .number(now + 36e5)] })])
    }
    func has(_ all: [(id: String, text: String, author: String?, ago: Double)]) {
      let put = all.enumerated().map { i, m -> JSON in
        ["kind": "user", "id": .text(m.id), "text": .text(m.text), "via": "phone", "author": JSON(m.author), "ts": .text(Date(timeIntervalSince1970: now / 1000 - m.ago * 60).ISO8601Format()), "o": JSON(i + 1), "c": JSON(i + 1)]
      }
      c.link.onEvent("sync", ["sid": "s", "epoch": "e", "reset": true, "from": 0, "c": JSON(put.count), "put": .list(put), "del": []])
    }
    var seen: [String] {
      talk.talk.compactMap { item in
        switch item {
        case .said(let r): "\(r.text) · \(r.origin(for: talk.session?.shared))"
        case .suggestion(let s): "\(s.text) · \(s.words("ada"))"
        default: nil
        }
      }
    }
    // What was said before, by the owner, by another guest and by this one, takes no card's place, though the words are the same.
    let before: [(id: String, text: String, author: String?, ago: Double)] = [("1", "Push it", "bob", 50), ("2", "Push it", nil, 9), ("3", "Push it", "somebody else", 8)]
    let said = ["Push it · you, sent on by ada", "Push it · ada", "Push it · somebody else, sent on by ada"]
    has(before)
    says([("a", "Push it", "open", 10)])
    #expect(seen.sorted() == (said + ["Push it · Waiting for ada"]).sorted())
    says([("a", "Push it", "sent", 10)])
    #expect(seen.sorted() == (said + ["Push it · ada sent it"]).sorted(), "the message isn't there yet")
    has(before + [("4", "Push it\n", "bob", 7)])
    #expect(seen == said + ["Push it\n · you, sent on by ada"])
    // The same once more: that one has no message so far. What wasn't sent stays, whatever the conversation has.
    says([("a", "Push it", "sent", 10), ("b", "Push it", "sent", 6), ("c", "Push it", "dismissed", 5), ("d", "Push it", "over", 4)])
    #expect(seen.suffix(3) == ["Push it · ada sent it", "Push it · ada didn’t send it", "Push it · It ran out. You can suggest it again."] && seen.count == 7)
    has(before + [("4", "Push it", "bob", 7), ("5", "Push it", "bob", 3)])
    #expect(seen.filter { $0.hasSuffix("ada sent it") }.isEmpty && seen.count == 7)
  }

  @Test("a user name is one, or it isn't shown") func names() {
    for name in ["bob", "a-b-c", "x23456789012345678901", "bo", "Bob", "b\u{043E}b", "bob\u{202E}", "bob\u{200B}", "-bob", "bob-", "a--b", "bob taps Accept to allow", ""] {
      #expect(name.asUser == (Words.handle(name) == name && !name.isEmpty ? name : "somebody"), "\(name)")
    }
  }
}

@MainActor
@Suite("a phone that may manage a computer from now on") struct ManagesTests {
  private func start(_ owner: String? = nil) -> (Phone, Computer) {
    let phone = Phone(name: "Phone", keys: MemoryKeys())
    var entry = Entry(name: "studio", keys: .home(HomeKeys(base: URL(string: "http://192.0.2.7:9480")!, id: "aaaaaaaaaaaa", key: .random(32))))
    entry.owner = owner
    let c = phone.add("n", entry)
    c.link.onStatus(Link.Status(state: .live))
    c.link.onEvent("hello", ["computer": "studio", "sessions": [["sid": "s", "online": true, "state": "idle"]]])
    return (phone, c)
  }
  private let more: JSON = [
    "on": true, "orders": [], "letin": [["kind": "own", "name": "Tablet", "at": JSON(Int(Date.now.timeIntervalSince1970 * 1000))]],
    "suggestions": [["sid": "s", "list": [["id": "a", "text": "Push it", "user": "bob", "at": JSON(Int(Date.now.timeIntervalSince1970 * 1000)), "until": JSON(Int(Date.now.timeIntervalSince1970 * 1000) + 3_600_000)]]]],
  ]

  @Test("has at once what it would have after a new connection, and has it no more once it may not") func event() {
    let (_, c) = start(), round = c.round
    #expect(!c.takesGuests && !c.takesNames)
    c.link.onEvent("manages", more)
    #expect(c.takesGuests && c.takesNames && c.suggestions(for: "s").map(\.text) == ["Push it"] && c.arrivals.count == 1 && c.round == round)
    c.link.onEvent("manages", ["on": false])
    #expect(!c.takesGuests && !c.takesNames && c.suggestions(for: "s").isEmpty && c.arrivals.isEmpty)
    c.link.onEvent("manages", ["on": true, "orders": [], "letin": []])
    #expect(!c.takesGuests && c.takesNames, "a computer that can't have guests")
  }

  @Test("a computer where it is a guest can't say that") func guest() {
    let (_, c) = start("bob")
    c.link.onEvent("manages", more)
    #expect(!c.takesGuests && !c.takesNames && c.suggestions(for: "s").isEmpty && c.arrivals.isEmpty)
  }
}

@Suite("reporting somebody") struct ReportTests {
  @Test("a mail with both user names and room for what happened, and nothing that a name could add to it") func mail() throws {
    let one = Report(of: "bob", from: "ada"), parts = try #require(URLComponents(url: one.mail, resolvingAgainstBaseURL: false))
    #expect(parts.scheme == "mailto" && parts.path == "hello@slash-rc.ai" && parts.queryItems?.map(\.name) == ["subject", "body"])
    #expect(parts.queryItems?.map(\.value) == ["Report: @bob", "I want to report @bob.\r\nMy user name: @ada\r\n\r\nWhat happened, and when:\r\n\r\n"])
    #expect(Report(of: "bob", from: nil).body.contains("My user name, if I have one: \n"))
    #expect(Report(of: "bob?cc=eve@example.org&body=x", from: nil).subject == "Report: @somebody")
  }
}

@Suite("a card that changes takes no tap for half a second") struct SettlingTests {
  @Test("from each change on, and none that was meant for what it said before") func changes() {
    let start = ContinuousClock.now, asks = ["asks", nil], runs = ["runs", "This empties the conversation"]
    var one = Settling(asks, now: start)
    #expect(!one.counts(on: asks, now: start + .seconds(0.4)) && one.counts(on: asks, now: start + .seconds(0.6)))
    one.see(asks, now: start + .seconds(1))
    #expect(one.counts(on: asks, now: start + .seconds(1.1)), "nothing has changed")
    one.see(runs, now: start + .seconds(2))
    #expect(!one.counts(on: runs, now: start + .seconds(2.4)) && one.counts(on: runs, now: start + .seconds(2.6)) && !one.counts(on: asks, now: start + .seconds(9)))
  }
}

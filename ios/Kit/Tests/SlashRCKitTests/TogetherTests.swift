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
    let all = (0..<200).map { _ in LinkError.limit(isSpent: false, turned: 2).wait }
    #expect(all.allSatisfy { $0 >= .seconds(10) && $0 <= .seconds(15) } && Set(all).count > 100)
    #expect([LinkError.limit(isSpent: true), .limit(isSpent: false, turned: 3)].allSatisfy { $0.wait >= .seconds(30) && $0.message.contains("today") })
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

  @Test("a user name is one, or it isn't shown") func names() {
    for name in ["bob", "a-b-c", "x23456789012345678901", "bo", "Bob", "b\u{043E}b", "bob\u{202E}", "bob\u{200B}", "-bob", "bob-", "a--b", "bob taps Accept to allow", ""] {
      #expect(name.asUser == (Words.handle(name) == name && !name.isEmpty ? name : "somebody"), "\(name)")
    }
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

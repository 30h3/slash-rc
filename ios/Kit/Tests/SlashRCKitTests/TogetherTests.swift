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
    let guest: JSON = ["guest": true, "owner": "bob", "online": false, "inbox": false]
    #expect(session(guest.with("suggest", false))?.reachable == true && session(guest.with("suggest", true))?.reachable == false)
  }
}

@Test("people: a day is said as a day, and never as a time") func days() {
  func one(_ since: Date?) -> People.Someone { People.Someone(id: "x", name: "bob", since: since) }
  #expect(one(.now).connected == "Since today" && one(.now - 86400).connected == "Since yesterday" && one(nil).connected == "Connected")
  #expect(one(Date(day: "2024-12-30")).connected == "Since December 30, 2024")
}

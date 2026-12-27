import Foundation
import Security
import Testing
@testable import SlashRCKit

private let home = Entry(name: "studio", keys: .home(HomeKeys(base: URL(string: "http://192.0.2.7:9480")!, id: "aaaaaaaaaaaa", key: Bytes(repeating: 7, count: 32))))
private let cloud = Entry(name: "build-box", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: "R", id: "bbbbbbbbbbbb", key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))))

@Test("a computer's keys are kept as they are") func entries() throws {
  for entry in [home, cloud] { #expect(Entry(try JSON(entry.json.bytes)) == entry) }
  #expect(Entry(["v": 2, "way": "home", "id": "x"]) == nil)
  #expect(Entry(home.json.with("key", "short")) == nil)
}

/// In the Keychain of whoever runs this, under a name that nothing else has, and gone afterwards.
@Test("the Keychain keeps an entry for each computer, and gives up only that one") func keychain() throws {
  SecKeychainSetUserInteractionAllowed(false) // no window may ask for a password
  defer { SecKeychainSetUserInteractionAllowed(true) }
  let keys = Keychain(service: "slash-rc test \(randomId())")
  defer { for name in ["a", "b"] { try? keys.remove(name) } }
  #expect(try keys.entries().isEmpty)
  do { try keys.save(Data("one".utf8), as: "a") } catch Keychain.Failure.status(errSecInteractionNotAllowed) {
    try Test.cancel("this Mac's keychain is locked")
  }
  try keys.save(Data("two".utf8), as: "b")
  try keys.save(Data("three".utf8), as: "a")
  #expect(try keys.entries() == ["a": Data("three".utf8), "b": Data("two".utf8)])
  #expect(try Keychain(service: "slash-rc test").entries().isEmpty)
  try keys.remove("a")
  try keys.remove("a")
  #expect(try keys.entries() == ["b": Data("two".utf8)])
  try keys.remove("b")
  #expect(try keys.entries().isEmpty)
}

@Suite("the web app's words") struct WordsTests {
  private func request(_ json: String, tool: String = "claude") async throws -> Request {
    let ask = try #require(Record(JSON(Bytes(json.utf8))))
    return try await Reader.shared.request(ask, tool: Tool(["id": .text(tool)]), session: "atlas")
  }

  @Test("a request goes in as the computer wrote it: its order, long numbers and broken characters") func source() async throws {
    let r = try await request(#"{"id":"p1","kind":"ask","ask":"permission","tool":"mcp__x__y","input":{"zone":"\ud800","b":12345678901234567890,"a":[1,{"z":1,"y":2}]},"cwd":"/work/atlas"}"#)
    #expect(r.parameters.map(\.label.plain) == ["zone", "b", "a"])
    #expect(r.parameters[0].text.parts == [.init(kind: .mark, text: "U+D800", label: r.parameters[0].text.parts[0].label)])
    #expect(r.hidden == 1 && r.folder.plain == "/work/atlas" && r.session.plain == "atlas")
    #expect(r.parameters[2].text.plain.contains("z") && r.parameters[2].text.plain.range(of: "z")!.lowerBound < r.parameters[2].text.plain.range(of: "y")!.lowerBound)
  }

  @Test("one that makes no sense can't be shown, and stops nothing") func broken() async throws {
    await #expect(throws: (any Error).self) { try await request(#"{"id":"p1","kind":"ask","ask":"question","tool":"AskUserQuestion","input":{"questions":[null]}}"#) }
    #expect(try await request(#"{"id":"p2","kind":"ask","ask":"permission","tool":"Bash","input":{"command":"ls"}}"#).blocks.first?.text.plain == "ls")
  }

  @Test("the outcome of a prompt") @MainActor func outcome() {
    #expect(Words.outcome("denied") == "Denied")
    #expect(Words.outcome("allowed", by: "Ada", app: "Slack").contains("Ada in Slack"))
  }
}

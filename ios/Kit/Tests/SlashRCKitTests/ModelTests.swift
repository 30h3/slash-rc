import Foundation
import Security
import Testing
@testable import SlashRCKit

let home = Entry(name: "studio", keys: .home(HomeKeys(base: URL(string: "http://192.0.2.7:9480")!, id: "aaaaaaaaaaaa", key: Bytes(repeating: 7, count: 32))))
private let cloud = Entry(name: "build-box", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: "R", id: "bbbbbbbbbbbb", key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))))

@Test("a computer's keys are kept as they are") func entries() throws {
  for entry in [home, cloud] { #expect(Entry(try JSON(entry.json.bytes)) == entry) }
  #expect(Entry(["v": 2, "way": "home", "id": "x"]) == nil)
  #expect(Entry(home.json.with("key", "short")) == nil)
}

/// In the Keychain of whoever runs this, under a name that nothing else has, and gone afterwards. Only if they say so: the app's own
/// Keychain is tried in a simulator, by ios/test/screens.test.mjs.
@Test("the Keychain keeps an entry for each computer, and gives up only that one", .enabled(if: ProcessInfo.processInfo.environment["SLASH_RC_KEYCHAIN"] == "1", "it writes to this Mac's keychain: SLASH_RC_KEYCHAIN=1"))
func keychain() throws {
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

@Test("what an app left in the Keychain is of no use without the file that went with it") func sealed() throws {
  let file = URL.temporaryDirectory.appending(path: randomId()), below = MemoryKeys(["old": Data("from before".utf8)]), keys = Sealed(below, with: file)
  defer { try? FileManager.default.removeItem(at: file) }
  #expect(try keys.entries().isEmpty && below.entries().isEmpty)
  try keys.save(Data("secret".utf8), as: "a")
  #expect(try keys.entries() == ["a": Data("secret".utf8)] && Sealed(below, with: file).entries() == keys.entries())
  #expect(below.entries()["a"]?.range(of: Data("secret".utf8)) == nil)
  let left = below.entries()
  try FileManager.default.removeItem(at: file)
  #expect(try keys.entries().isEmpty && below.entries().isEmpty)
  // Even if something had kept a copy of it.
  below.save(left["a"]!, as: "a")
  #expect(try keys.entries().isEmpty)
}

@Test("keys that can't be read, on a phone that is locked, are read when somebody opens the app again") @MainActor func locked() throws {
  final class Locked: KeyStore, @unchecked Sendable {
    var isLocked = true
    func entries() throws -> [String: Data] { if isLocked { throw Keychain.Failure.status(errSecInteractionNotAllowed) } else { ["a": Data(home.json.bytes)] } }
    func save(_ data: Data, as name: String) {}
    func remove(_ name: String) { Issue.record("a key is gone") }
  }
  let keys = Locked(), phone = Phone(name: "Phone", keys: keys)
  phone.start()
  #expect(phone.trouble != nil && phone.computers.isEmpty)
  keys.isLocked = false
  phone.setVisible(true)
  #expect(phone.trouble == nil && phone.computers.map(\.name) == ["studio"])
  phone.computers[0].link.stop()
}

/// The connections are played here: what a computer says, and when it is gone.
@Suite("a computer that is paired both ways") @MainActor struct BothWaysTests {
  let phone = Phone(name: "Phone", keys: MemoryKeys()), near: Computer, far: Computer

  init() { (near, far) = (phone.add("n", home), phone.add("f", Entry(name: "studio", keys: cloud.keys))) }

  private func connect(_ c: Computer, as name: String = "studio", _ sessions: String...) {
    c.link.onStatus(Link.Status(state: .live))
    c.link.onEvent("hello", ["computer": .text(name), "sessions": .list(sessions.map { ["sid": .text($0), "online": true, "state": "idle"] })])
  }
  private func lose(_ c: Computer) { c.link.onStatus(Link.Status(state: .down)) }
  private var rows: [String] { phone.rows.map { "\($0.session.id) \($0.computer.way)" }.sorted() }

  @Test("the list has each session once, under the way that is connected or was last") func once() {
    connect(near, "both", "near")
    connect(far, "both", "far")
    #expect(rows == ["both home", "far cloud", "near home"] && phone.headings.map(\.way) == [.home, .cloud])
    lose(near)
    #expect(rows == ["both cloud", "far cloud", "near home"] && phone.headings.map(\.way) == [.cloud, .home] && phone.isSpare(near))
    lose(far)
    #expect(rows == ["both cloud", "far cloud", "near home"] && phone.headings.map(\.way) == [.home, .cloud] && !phone.isSpare(near))
    connect(near, "both", "near")
    lose(near)
    #expect(rows == ["both home", "far cloud", "near home"])
  }

  @Test("the way that has nothing left to say has no heading, and one that shares nothing has") func headings() {
    connect(near, "both")
    connect(far, "both")
    #expect(phone.headings.map(\.way) == [.home])
    connect(near)
    #expect(rows == ["both cloud"] && phone.headings.map(\.way) == [.home, .cloud])
  }

  @Test("two that are connected under different names are two computers, whatever they share") func two() {
    connect(near, "both")
    connect(far, as: "laptop", "both")
    #expect(rows == ["both cloud", "both home"] && phone.mark(of: near) == nil)
    lose(near) // it can't be told any more, and one of them can be opened
    #expect(rows == ["both cloud"] && !phone.isSpare(near))
  }

  @Test("two of the same name are told apart by what is different: the way, the address, or the day of pairing") func twins() {
    #expect([near, far].map(phone.mark) == ["Home network", "slash-rc Cloud"] && phone.hasOtherWay(near))
    func other(_ base: String, _ since: Double) -> Computer {
      phone.add(randomId(), Entry(name: "studio", keys: .home(HomeKeys(base: URL(string: base)!, id: "cccccccccccc", key: .random(32))), since: Date(timeIntervalSince1970: since)))
    }
    let office = other("http://192.0.2.8", 1_798_000_000)
    #expect([near, far, office].map(phone.mark) == ["192.0.2.7:9480", "slash-rc Cloud", "192.0.2.8"])
    connect(office)
    #expect(!phone.isSpare(near)) // nothing says that it is the same computer
    let old = other("http://192.0.2.7:9480", 1_797_000_000)
    #expect(phone.mark(of: old)?.wholeMatch(of: /192\.0\.2\.7:9480, paired .*2026.*/) != nil && phone.mark(of: near) == "192.0.2.7:9480")
  }

  @Test("once a computer has been away for a moment its sessions wait for nobody, and are still there") func away() async throws {
    connect(near)
    near.link.onEvent("session", ["sid": "s", "online": true, "state": "waiting", "waits": ["ask": "permission", "text": "ls", "code": true, "since": 9, "count": 1]])
    let row = try #require(phone.rows.first)
    #expect(row.words == "Needs you" && row.isWaiting && row.waits?.text.plain == "ls")
    lose(near)
    #expect(row.isWaiting) // or the list would blink whenever somebody opens the app
    for _ in 0..<400 where !near.isAway { try await Task.sleep(for: .milliseconds(10)) }
    #expect(row.words == "Not connected" && !row.isWaiting && row.waits == nil && row.state == nil && rows == ["s home"])
    connect(near, "s")
    #expect(phone.rows.map(\.words) == ["Ready"])
  }

  private func open(_ c: Computer) -> Conversation {
    phone.place = nil // back to the list, where it is opened
    phone.place = Place(computer: c.id, session: "s")
    return phone.conversation!
  }

  @Test("words that wait for a request to be denied go along when the session is opened the other way, and don't go from there any more") func held() {
    connect(near, "s")
    connect(far, "s")
    let there = open(near), held = near.hold("Don't push yet", [], for: "s", epoch: "e", about: "r1")
    there.draft = "And then"
    lose(near)
    let here = open(far)
    #expect(here.draft == "Don't push yet\n\nAnd then" && near.outbox.isEmpty)
    #expect(far.drafts["s"]?.begunFor == ["r1", ""])
    near.go(held, written: .now) // the computer has denied it after all
    #expect(near.outbox.isEmpty)
    connect(near, "s")
    #expect(open(near).draft == "Don't push yet\n\nAnd then" && far.drafts.isEmpty)
  }

  @Test("what comes back later goes to where the session is open by then, and so does a picture that takes long") func later() async throws {
    connect(near, "s")
    connect(far, "s")
    near.drafts["s"] = Draft(pictures: [Picture()])
    let slow = near.drafts["s"]!.pictures[0]
    near.make(slow, from: {
      try await Task.sleep(for: .milliseconds(200))
      throw LinkError(message: "It can't be read.")
    }, for: "s")
    lose(near)
    let here = open(far)
    #expect(here.pictures.map(\.id) == [slow.id])
    here.draft = "since"
    near.giveBack("An answer", to: "s", about: "q1")
    #expect(here.draft == "An answer\n\nsince" && near.drafts.isEmpty)
    for _ in 0..<400 where !here.pictures.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
    #expect(here.pictures.isEmpty && phone.toasts.map(\.text) == ["It can't be read."])
    phone.place = nil
    near.giveBack("Nobody looks", to: "s")
    #expect(near.drafts["s"]?.words == "Nobody looks") // until somebody opens it
  }
}

/// The connection is played here too.
@Suite("what a session is at, and what the message box is for then") @MainActor final class LiveTests {
  let computer: Computer
  private var changes = 0
  private var heard = Date.now // when the computer last said what the session is at: on a busy Mac the next line comes a second later
  private var says: String? { computer.conversation!.live?.words(at: heard) }

  init() {
    computer = Phone(name: "Phone", keys: MemoryKeys()).add("n", home)
    computer.link.onStatus(Link.Status(state: .live))
    hello(["turn": 260_000])
    computer.show("s")
  }

  private func session(_ more: JSON) -> JSON { more.members.reduce(["sid": "s", "online": true, "state": "working"]) { $0.with($1.name, $1.value) } }
  private func hello(_ more: JSON) { computer.link.onEvent("hello", ["computer": "studio", "pictures": ["most": 6, "bytes": 5_242_880, "piece": 131_072], "sessions": [session(more)]]); heard = .now }
  private func becomes(_ more: JSON) { computer.link.onEvent("session", session(more)); heard = .now }
  private func comes(_ records: JSON..., all: Bool = false) {
    changes += 1
    let put = records.map { $0.with("o", JSON($0["o"].int ?? changes)).with("c", JSON(changes)) }
    let d: JSON = ["sid": "s", "epoch": "e", "reset": .bool(all), "from": JSON(changes - 1), "c": JSON(changes), "put": .list(put), "del": []]
    computer.link.onEvent("sync", try! JSON(d.bytes)) // read from text, as it comes: that is where a request's words are from
  }

  @Test("how long the turn has been going on, as the computer counts it, and what it is at") func turn() {
    #expect(says == nil) // not before this phone has all of it
    comes(["id": "1", "kind": "user", "text": "Go on"], all: true)
    #expect(says == "4m 20s · Thinking…")
    comes(["id": "2", "kind": "tool", "name": "Bash", "state": "running", "o": 9])
    #expect(says == "4m 20s · Working…" && computer.conversation!.live?.spoken("Claude") == "Claude is working")
    comes(["id": "2", "kind": "tool", "name": "Bash", "state": "done", "o": 9])
    becomes(["turn": 300_000, "helpers": 6])
    #expect(says == "5m 00s · Thinking… · 6 subagents at work" && computer.conversation!.live?.spoken("Claude") == "Claude is thinking, 6 subagents at work")
    becomes(["turn": .null, "helpers": 1])
    #expect(says == "Thinking… · 1 subagent at work") // it doesn't know, after it was started again
    becomes([:])
    #expect(says == "Thinking…") // an older one, which says neither

    computer.link.onStatus(Link.Status(state: .retry))
    #expect(says == nil)
    computer.link.onStatus(Link.Status(state: .live))
    hello(["turn": 4000])
    #expect(says == nil)
    comes()
    #expect(says == "4s · Thinking…")
  }

  @Test("a request with numbers that make no sense is one like any other") func odd() async throws {
    let c = computer.conversation!
    comes(["id": "1", "kind": "user", "text": "Go on"], all: true)
    for (i, n) in [1e300, -1e300, 9e15].enumerated() {
      becomes(["turn": .number(n), "helpers": .number(n), "lastActivity": .number(n), "waits": ["ask": "permission", "since": .number(n), "count": .number(n)]])
      let id = "p\(i)", d: JSON = ["id": .text(id), "kind": "ask", "state": "open", "ask": "permission", "tool": "Bash", "input": ["command": "ls"], "expires": .number(n), "after": .number(n)]
      comes(d, ["id": .text("t\(i)"), "kind": "turn", "ms": .number(n), "helpers": .number(n)])
      for _ in 0..<300 where !c.cards.contains(where: { $0.id == id }) { try await Task.sleep(for: .milliseconds(10)) }
      let card = try #require(c.cards.first { $0.id == id })
      #expect(card.status().hasSuffix("the first answer counts.") && card.warnings.isEmpty)
    }
  }

  @Test("some questions take no pictures, and those in the box stay there until it is over") func words() async throws {
    let c = computer.conversation!
    comes(["id": "1", "kind": "user", "text": "Go on"], all: true)
    c.add([{ try await Task.sleep(for: .seconds(60)); return Data() }])
    #expect(c.takesPictures && c.pictures.count == 1 && c.note == nil)
    func asks(_ id: String, _ more: JSON) async throws {
      let question: JSON = more.members.reduce(["question": "How many?", "options": []]) { $0.with($1.name, $1.value) }
      comes(["id": .text(id), "kind": "ask", "state": "open", "ask": "question", "tool": "Ask", "input": ["questions": [question]]])
      for _ in 0..<300 where c.current?.id != id { try await Task.sleep(for: .milliseconds(10)) }
    }
    func over(_ id: String) {
      computer.link.onEvent("sync", ["sid": "s", "epoch": "e", "from": JSON(changes), "c": JSON(changes + 1), "put": [], "del": [.text(id)]])
      changes += 1
    }
    try await asks("p", ["pictures": false])
    #expect(!c.takesPictures && c.note == "This question takes no pictures." && !c.canSend && c.hint == "Type your answer")
    var said: [Toast] = []
    computer.onToast = { said.append($0) }
    c.add([{ Data() }])
    #expect(said.map(\.text) == ["This question takes no pictures."] && c.pictures.count == 1)
    over("p")
    c.turn(to: try #require(c.current))
    try await asks("q", [:])
    #expect(c.current?.id == "q" && c.takesPictures && c.note == "Sending this answers the question above.")
    becomes(["pictures": false])
    #expect(!c.takesPictures && c.note == "This Claude Code can't take pictures from a phone.")
  }

  @Test("nothing while it waits for an answer, and after a turn only its subagents, which nobody stops from here") func others() async throws {
    let c = computer.conversation!
    comes(["id": "1", "kind": "user", "text": "Go on"], all: true)
    #expect(c.stops)
    becomes(["state": "waiting", "turn": 5000])
    #expect(says == nil)
    comes(["id": "2", "kind": "turn", "ms": 5000, "helpers": true])
    becomes(["helpers": 6])
    #expect(says == "6 subagents at work" && c.live?.spoken("Claude") == "6 subagents at work")
    #expect(!c.stops && !c.canSend)
    c.draft = "And the docs?"
    #expect(!c.stops && c.canSend)
    c.draft = ""
    becomes([:])
    #expect(says == "Subagents at work" && !c.stops)
    // One of them asks something: then Stop is with that.
    comes(["id": "p", "kind": "ask", "state": "open", "ask": "permission", "tool": "Bash", "input": ["command": "ls"], "agent": "Explore", "agentOnly": true])
    becomes(["state": "waiting"])
    for _ in 0..<300 where c.current == nil { try await Task.sleep(for: .milliseconds(10)) }
    #expect(says == nil && c.current?.hasStop == true && !c.stops)
    becomes(["state": "waiting", "turn": .null]) // one that would say so if there were a turn
    #expect(c.current?.hasStop == false && !c.stops)
    becomes(["state": "waiting", "turn": 900])
    #expect(c.current?.hasStop == true && !c.stops)
    computer.link.onEvent("sync", ["sid": "s", "epoch": "e", "from": 3, "c": 4, "put": [], "del": ["p"]])
    changes = 4
    becomes(["turn": 1000]) // somebody has written something, and that isn't here yet
    #expect(says == "1s · Thinking…" && c.stops)
    becomes(["state": "idle"])
    #expect(says == nil)
  }
}

@Suite("the line that stands for steps or a thought") @MainActor struct LineTests {
  private func step(_ state: String, _ does: String = "", _ more: JSON = [:]) throws -> Record {
    let base: JSON = ["id": .text(randomId()), "kind": "tool", "name": "Bash", "summary": "npm test", "does": does.isEmpty ? .null : .text(does), "state": .text(state)]
    return try #require(Record(more.members.reduce(base) { $0.with($1.name, $1.value) }))
  }

  @Test("steps: what the latest does, how many there are, and first of all what went wrong") func steps() throws {
    let done = try step("done", "Run the tests"), bare = try step("done"), running = try step("running", "Read lib/core.mjs"), failed = try step("error", "Look at the log")
    let denied = try step("error", "Push it", ["decided": ["how": "denied", "by": "iPhone"]]), stopped = try step("stopped", "Build it")
    let lines: [([Record], Bool, String, Record.Sign)] = [
      ([done], false, "Run the tests", .done), ([done], true, "Run the tests", .done), ([bare], false, "Bash, npm test", .done),
      ([running], false, "Running, Read lib/core.mjs", .running), ([failed], false, "Failed, Look at the log", .failed), ([denied], false, "Denied on iPhone, Push it", .stopped),
      ([bare, done], false, "2 steps · Run the tests", .done), ([bare, done], true, "2 steps", .done), ([done, bare], false, "2 steps · Bash, npm test", .done),
      ([done, failed, bare], false, "1 of 3 failed, Bash, npm test", .failed), ([done, failed, bare], true, "1 of 3 failed", .failed),
      ([failed, denied, running], false, "Running, 1 of 3 failed, Read lib/core.mjs", .running), ([done, stopped], false, "1 of 2 stopped, Build it", .stopped),
    ]
    for (calls, isOpen, words, sign) in lines {
      let line = Line(calls, isOpen: isOpen)
      #expect(line.spoken == words && line.sign == sign)
    }
  }

  @Test("a thought: how it begins, without its marks") func thought() {
    #expect(Line(thought: "**Planning the fix**\n\nI look at `retry.js` first.", isOpen: false).words == "Planning the fix")
    #expect(Line(thought: "\n1. Look at\n   `retry.js`\n2. Change it", isOpen: false).words == "Look at retry.js")
    let long = Line(thought: "First the tests, then the docs.", isOpen: false)
    #expect(long.words == "First the tests, then the docs." && long.spoken == "Thought, First the tests, then the docs." && long.sign == nil)
    #expect(Line(thought: "First the tests.", isOpen: true).spoken == "Thought")
  }

  @Test("letters that run from right to left turn nothing round in it") func directions() throws {
    let line = Line([try step("error", "\u{5D0}\u{5D1}", ["name": "\u{202E}Bash", "decided": ["how": "allowed", "by": "iPhone"]]), try step("done", "")], isOpen: false)
    #expect(line.alarm == "1 of 2 failed" && line.isBad && line.words == "Bash" && line.code == "npm test")
    #expect(Line([try step("done", "\u{5D0}\u{5D1}")], isOpen: false).words == "\u{2068}\u{5D0}\u{5D1}\u{2069}")
  }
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

  @Test("one that makes no sense can't be shown, nor can what the computer says so of, but it still has a name and a place") func unshown() async throws {
    for odd in [
      #"{"id":"p1","kind":"ask","ask":"question","tool":"AskUserQuestion","input":{"questions":[null]},"cwd":"/work/atlas"}"#,
      #"{"id":"p1","kind":"ask","ask":"question","tool":"AskUserQuestion","input":{},"cwd":"/work/atlas"}"#,
      #"{"id":"p1","kind":"ask","ask":"permission","tool":"AskUserQuestion","input":null,"unshown":true,"cwd":"/work/atlas"}"#,
    ] {
      let r = try await request(odd)
      #expect(r.isUnshown && r.tool.plain == "AskUserQuestion" && r.folder.plain == "/work/atlas" && r.blocks.isEmpty && r.questions.isEmpty)
    }
    let next = try await request(#"{"id":"p2","kind":"ask","ask":"permission","tool":"Bash","input":{"command":"ls"}}"#)
    #expect(!next.isUnshown && next.blocks.first?.text.plain == "ls")
  }

  @Test("the outcome of a prompt") @MainActor func outcome() {
    #expect(Words.outcome("denied") == "Denied")
    #expect(Words.outcome("allowed", by: "Ada", app: "Slack").contains("Ada in Slack"))
  }
}

@Suite("what the list and the conversation say") @MainActor struct ListTests {
  private func made(_ base: JSON, _ more: JSON) -> JSON { more.members.reduce(base) { $0.with($1.name, $1.value) } }
  private func session(_ id: String, _ more: JSON) throws -> Session { try #require(Session(made(["sid": .text(id), "online": true], more))) }

  @Test("what needs somebody comes first, the longest wait before the others, and then the latest") func order() throws {
    let all = [
      try session("old", ["state": "idle", "lastActivity": 10]), try session("new", ["state": "working", "lastActivity": 20]),
      try session("later", ["state": "waiting", "lastActivity": 30, "waits": ["ask": "permission", "text": "ls", "code": true, "since": 9, "count": 1]]),
      try session("first", ["state": "waiting", "lastActivity": 5, "waits": ["ask": "plan", "text": "Read", "since": 7, "count": 2]]),
      try session("before", ["state": "waiting", "lastActivity": 6]), // from a computer that doesn't say what waits
    ]
    #expect(all.sorted { $0.comes(before: $1) }.map(\.id) == ["before", "first", "later", "new", "old"])
  }

  @Test("a tap on the one button counts once that has meant the same for a moment, or at once after somebody's own words") func meaning() {
    let start = ContinuousClock.now
    var button = Meaning()
    button.turn(own: false, at: start) // words went out, and now it means Stop
    #expect(!button.takes(start - .seconds(1)) && !button.takes(start + .milliseconds(200)) && !button.takes(start + .milliseconds(690)) && button.takes(start + .milliseconds(710)))
    button.turn(own: true, at: start + .seconds(2)) // somebody writes "ok", and sends it at once
    #expect(!button.takes(start + .milliseconds(1990)) && button.takes(start + .milliseconds(2010)))
  }

  @Test("a name that is long is cut where it stands between other words") func names() {
    #expect("Fix the login".brief == "Fix the login" && String(repeating: "a", count: 80).brief.count == 80)
    #expect(String(repeating: "Look at it. ", count: 20).brief == String(repeating: "Look at it. ", count: 6) + "Look at…")
  }

  @Test("how a step went, and a turn") func ends() throws {
    func record(_ more: JSON) throws -> Record { try #require(Record(made(["id": "x", "kind": "tool"], more))) }
    let allowed: JSON = ["how": "allowed", "by": "iPhone"], denied: JSON = ["how": "denied", "by": "Ada", "app": "Slack"]
    let steps: [(JSON, Record.Sign, String)] = [
      (["state": "running"], .running, ""), (["state": "done"], .done, ""), (["state": "error"], .failed, ""), (["state": "stopped"], .stopped, ""),
      (["state": "error", "decided": denied], .stopped, "Denied by Ada in Slack"), (["state": "error", "decided": ["how": "timeout"]], .stopped, "Nobody answered in time"),
      (["state": "done", "decided": allowed], .done, "Allowed on iPhone"), (["state": "error", "decided": allowed], .failed, "Allowed on iPhone"),
    ]
    for (more, sign, decision) in steps {
      let r = try record(more)
      #expect(r.sign == sign && Line([r], isOpen: false).sign == sign && r.decision == decision)
    }
    let turns: [(JSON, String)] = [([:], "Done"), (["ms": 400], "Done · 1s"), (["ms": 123_400], "Done · 2m 03s"), (["ms": 5000, "helpers": true], "Subagents still work · 5s"), (["interrupted": true, "helpers": true], "Stopped. Its subagents go on.")]
    for (more, words) in turns { #expect(try record(more).ending == words) }
  }
}

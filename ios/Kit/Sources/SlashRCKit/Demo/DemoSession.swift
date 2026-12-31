import Foundation

/// One session of the demo: its conversation, what it waits on, and what it goes on to do.
@MainActor
final class DemoSession {
  typealias Work = @MainActor (DemoSession) async throws -> Void
  enum News { case state, suggestions, records([JSON], [String]), needs(String) }
  /// Somebody said no to something, and that is the end of the turn.
  private struct Refused: Error {}

  /// What waits for an answer.
  private struct Ask {
    let record: JSON
    let gist: JSON
    let answers: AsyncStream<JSON>.Continuation
  }

  let sid: String
  private let title: String
  private var given: String? // by somebody here
  private var watcher: (isAll: Bool, since: Date)? // anna
  var owner: String? // whose it is, if this phone only watches
  var suggestions: [JSON] = []
  private(set) var commanded: String?
  var model = "opus"
  private let folder: String
  private let work: Work? // what it does by itself
  private(set) var records: [JSON] = []
  private(set) var changes = 0
  private var places = 0
  private var state = "idle"
  private var ask: Ask?
  private var inbox: [JSON] = []
  private var turn: Task<Void, Never>?
  private var lastActivity: Date
  private var began: Date?
  var onChange: (News) -> Void = { _ in }

  /// `past`: its conversation so far. `ago`: how many minutes that is.
  init(_ sid: String, _ title: String, in folder: String, ago: Double, past: [JSON], work: Work? = nil) {
    (self.sid, self.title, self.folder, self.work) = (sid, title, folder, work)
    lastActivity = .now - ago * 60
    for r in past { put(r.with("ts", .text(lastActivity.stamp))) }
  }

  func start() { if let work { begin(work) } }

  func end() {
    onChange = { _ in }
    inbox = []
    turn?.cancel()
  }

  /// How long the turn has been going on, in milliseconds.
  private var lasted: JSON { began.map { .number(Date.now.timeIntervalSince($0) * 1000) } ?? .null }

  var summary: JSON {
    if let owner {
      return [
        "sid": .text(sid), "epoch": "demo", "guest": true, "computer": "studio", "owner": .text(owner), "harness": Self.tool, "title": .text(title), "state": .text(state), "waits": .null, "turn": lasted, "online": true,
        "all": false, "since": .text((Date.now - 300).stamp), "suggest": true, "lastActivity": .number(lastActivity.timeIntervalSince1970 * 1000), "inbox": false, "pictures": false, "cwd": "",
      ]
    }
    let guests: JSON = watcher.map { [["id": .text(Self.guest), "user": "anna", "all": .bool($0.isAll), "since": .text($0.since.stamp), "here": true]] } ?? []
    let waits: JSON = ask.map { a in a.gist.with("ask", a.record["ask"]).with("since", a.record["created"]).with("count", 1) } ?? .null
    return [
      "sid": .text(sid), "epoch": "demo", "harness": Self.tool, "title": .text(given ?? title), "name": JSON(given), "guests": guests, "orders": "ok", "cwd": .text(folder), "state": .text(ask == nil ? state : "waiting"),
      "waits": waits, "online": true, "inbox": true, "lastActivity": .number(lastActivity.timeIntervalSince1970 * 1000), "turn": lasted,
    ]
  }

  // MARK: Sharing it

  static let guest = "demo-guest-of-anna-000"
  var isShared: Bool { watcher != nil }

  /// `everything`: as anna is to see it. Nil: not any more.
  func share(_ everything: Bool?) {
    watcher = everything.map { ($0, .now) }
    if watcher == nil { suggestions = [] }
    onChange(.state)
    onChange(.suggestions)
  }

  func rename(_ name: String) {
    given = name.isEmpty ? nil : name
    onChange(.state)
  }

  /// The same place, and nothing said there yet.
  func anew() -> DemoSession { DemoSession("\(sid)-new", title, in: folder, ago: 0, past: []) }

  static func suggestion(_ id: String, _ text: String, by user: String, state: String? = nil) -> JSON {
    let now = Date.now.timeIntervalSince1970 * 1000
    return ["id": .text(id), "text": .text(text), "user": .text(user), "state": JSON(state), "at": .number(now), "until": .number(now + 36e5)]
  }

  /// Somebody says yes or no to what anna suggests. False if it is a command, which is up to the computer.
  func decides(_ body: JSON) throws -> Bool {
    guard let i = suggestions.firstIndex(where: { $0["id"] == body["id"] }) else { throw LinkError(message: "That suggestion isn't open any more.", code: "gone") }
    let one = suggestions.remove(at: i), text = one["text"].text ?? ""
    onChange(.suggestions)
    guard body["do"].text == "send" else { return true }
    if text.hasPrefix("/"), !text.contains(" ") {
      commanded = String(text.dropFirst())
      return false
    }
    take(["id": .text(randomId()), "text": .text(text), "author": body["as"].text == "me" ? .null : one["user"], "pictures": []])
    return true
  }

  /// This phone suggests something to ben, who sends it a little later.
  func suggest(_ body: JSON) {
    let id = body["id"].text ?? "", text = body["text"].text ?? ""
    suggestions.append(Self.suggestion(id, text, by: "", state: "open"))
    onChange(.suggestions)
    Task {
      guard (try? await DemoLink.pause(6)) != nil else { return }
      guard let i = suggestions.firstIndex(where: { $0["id"].text == id }) else { return }
      suggestions[i] = suggestions[i].with("state", "sent")
      onChange(.suggestions)
      inbox.append(["id": .text(randomId()), "text": .text(text), "author": "you", "pictures": []])
      if state == "idle" { begin(next) }
    }
  }

  func takeBack(_ id: String) {
    suggestions.removeAll { $0["id"].text == id }
    onChange(.suggestions)
  }

  // MARK: The conversation

  /// Something in it is new, or has changed.
  private func put(_ record: JSON) {
    changes += 1
    var r = record.with("c", JSON(changes))
    if let i = records.firstIndex(where: { $0["id"] == record["id"] && !record["id"].isNull }) {
      r = r.with("o", records[i]["o"])
      records[i] = r
    } else {
      places += 1
      r = r.with("o", JSON(places))
      if r["id"].isNull { r = r.with("id", .text(randomId())) }
      if r["ts"].isNull { r = r.with("ts", .text(Date.now.stamp)) }
      records.append(r)
    }
    onChange(.records([r], []))
  }

  func forget(_ id: String) {
    changes += 1
    inbox.removeAll { $0["id"].text == id }
    records.removeAll { $0["id"].text == id }
    onChange(.records([], [id]))
  }

  // MARK: What it does

  /// One turn: it works until that is done, somebody says no, or stops it.
  private func begin(_ work: @escaping Work) {
    state = "working"
    began = .now
    onChange(.state)
    turn = Task {
      do {
        try await work(self)
        put(["kind": "turn", "ms": lasted])
      } catch { put(["kind": "turn", "interrupted": true]) }
      (state, began) = ("idle", nil)
      lastActivity = .now
      onChange(.state)
      if !inbox.isEmpty { begin(next) } else if !Task.isCancelled, records.last?["interrupted"].bool != true { onChange(.needs("done")) }
    }
  }

  /// Says something, or only thinks it.
  func say(_ text: String, thought: Bool = false, after seconds: Double = 2) async throws {
    try await DemoLink.pause(seconds)
    put(["kind": "assistant", "thought": .bool(thought), "text": .text(text)])
  }

  /// Does something: `does` in words, `summary` as the computer would. `rule`: somebody has to allow it first, and this is what "Allow for this session" would allow.
  func run(_ name: String, _ does: String, _ summary: String, _ input: JSON = [:], rule: String? = nil, takes seconds: Double = 2, _ output: String = "") async throws {
    var call: JSON = ["id": .text(randomId()), "kind": "tool", "name": .text(name), "does": .text(does), "summary": .text(summary), "state": "running"]
    put(call)
    do {
      if let rule {
        let how = try await asks("permission", name, input, ["text": .text(summary), "code": true], rule: rule)["how"]
        call = call.with("decided", how == "allowed-computer" ? ["how": how] : ["how": how, "by": "iPhone"])
        put(call)
      }
      try await DemoLink.pause(seconds)
      put(call.with("state", "done").with("out", .text(output)))
    } catch {
      put(error is Refused ? call.with("state", "error").with("decided", ["how": "denied", "by": "iPhone"]) : call.with("state", "stopped"))
      throw error
    }
  }

  /// Puts a question, a plan or a permission in front of whoever is there, and waits for the answer. Whoever leaves it to the computer
  /// finds that somebody there says yes a little later.
  func asks(_ kind: String, _ tool: String, _ input: JSON, _ gist: JSON, rule: String = "") async throws -> JSON {
    let now = Date.now.timeIntervalSince1970 * 1000, (answers, line) = AsyncStream<JSON>.makeStream()
    let record: JSON = [
      "id": .text(randomId()), "kind": "ask", "state": "open", "ask": .text(kind), "tool": .text(tool), "input": input, "cwd": .text(folder), "rule": .text(rule),
      "created": .number(now), "expires": .number(now + 864e5),
    ]
    ask = Ask(record: record, gist: gist, answers: line)
    put(record)
    onChange(.state)
    onChange(.needs(kind))
    for await answer in answers {
      switch answer["how"] {
      case "denied": throw Refused()
      case "left":
        state = "computer"
        onChange(.state)
        try await DemoLink.pause(6)
        state = "working"
        onChange(.state)
        return ["how": kind == "question" ? "answered-computer" : "allowed-computer"]
      default: return answer
      }
    }
    throw CancellationError()
  }

  // MARK: What somebody does

  func decide(_ id: String, _ body: JSON) throws -> String {
    guard let ask, ask.record["id"].text == id else { throw LinkError(message: "That request isn't open any more.", code: "gone") }
    let how = ["allow": "allowed", "session": "allowed-session", "deny": "denied", "leave": "left"][body["decision"].text ?? ""] ?? "answered"
    settle(how)
    ask.answers.yield(["how": .text(how), "choices": body["choices"]])
    return how
  }

  private func settle(_ how: String) {
    guard let ask else { return }
    self.ask = nil
    put(ask.record.with("state", "done").with("how", .text(how)).with("sure", true).with("by", ["id": "demo", "name": "iPhone"]))
    onChange(.state)
  }

  func stop() -> String {
    guard state != "idle" else { return "idle" }
    settle("stopped")
    turn?.cancel()
    return "now"
  }

  /// A message. It waits until the turn is over.
  func take(_ sent: JSON) {
    let message: JSON = ["id": sent["id"], "kind": "msg", "text": sent["text"], "author": sent["author"], "pictures": Self.named(sent["pictures"]), "state": "queued", "by": ["id": "demo", "name": "iPhone"], "ts": .text(Date.now.stamp)]
    inbox.append(message)
    put(message)
    if state == "idle" { begin(next) }
  }

  private func next(_ s: DemoSession) async throws {
    let message = inbox.removeFirst(), text = message["text"].text ?? ""
    if owner == nil { put(message.with("state", "handed")) } // a guest sees nothing of that
    try await DemoLink.pause(0.8)
    forget(message["id"].text ?? "")
    put(["kind": "user", "via": "phone", "text": .text(text), "author": message["author"], "pictures": message["pictures"]])
    try await answer(text)
  }
  private static func named(_ ids: JSON) -> JSON { .list(ids.list.map { ["id": $0] }) }
}

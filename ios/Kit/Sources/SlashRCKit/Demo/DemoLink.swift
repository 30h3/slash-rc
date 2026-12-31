import Foundation

/// A computer that isn't there: a few made-up sessions that answer as slash-rc on a computer does (lib/core.mjs). It is for whoever has no
/// computer at hand, and for the people at Apple who try an app before it goes into the App Store. Nothing of it leaves the phone, and
/// nothing is kept.
final class DemoLink: Link {
  /// How long things take. Tests are in a hurry.
  static var pace = 1.0
  static func pause(_ seconds: Double) async throws { guard await elapsed(.seconds(seconds * pace)) else { throw CancellationError() } }

  private var sessions: [DemoSession] = []
  private var watched: String? // the session on the screen
  private let owner: String? // of a computer that is somebody else's, and shares one session with this phone
  private var name = "Demo computer"
  private var guestIsIn = true

  init(owner: String? = nil) {
    self.owner = owner
    super.init()
  }

  override func connect() async throws {
    if sessions.isEmpty {
      sessions = owner.map(DemoSession.shared) ?? DemoSession.all()
      sessions.forEach(begin)
    }
    let phone: JSON = ["id": "demo", "name": "iPhone", "created": .text(Date.now.stamp)]
    let listed = JSON.list(sessions.filter { !$0.suggestions.isEmpty }.map { ["sid": .text($0.sid), "list": .list($0.suggestions)] })
    let hello: JSON = ["api": JSON(Self.api), "computer": .text(owner == nil ? name : ""), "device": phone, "sessions": .list(sessions.map(\.summary)), "suggestions": listed]
    hear("hello", owner == nil ? hello.with("orders", []).with("letin", []).with("pictures", ["most": 6, "bytes": 5_242_880, "piece": 131_072]) : hello.with("guest", true))
    watched = follow()["sid"].text
    connected()
    catchUp()
    while true {
      heard()
      try await Task.sleep(for: .seconds(20))
    }
  }

  private func begin(_ s: DemoSession) {
    s.onChange = { [weak self, unowned s] news in self?.tell(s, news) }
    s.start()
  }

  /// All of a session that has just come on the screen.
  private func catchUp() {
    guard let s = sessions.first(where: { $0.sid == watched }) else { return }
    hear("sync", ["sid": .text(s.sid), "epoch": "demo", "reset": true, "c": JSON(s.changes), "put": .list(s.records), "older": "none"])
  }

  /// As if it came over a wire: a request is laid out from its text.
  private func hear(_ event: String, _ message: JSON) {
    if let message = try? JSON(message.bytes) { onEvent(event, message) }
  }

  private func tell(_ s: DemoSession, _ news: DemoSession.News) {
    switch news {
    case .state: hear("session", s.summary)
    case .suggestions: hear("suggestions", ["sid": .text(s.sid), "list": .list(s.suggestions)])
    case .needs(let what): hear("notice", ["sid": .text(s.sid), "what": .text(what)])
    case .records(let put, let del):
      guard s.sid == watched, live else { return }
      hear("sync", ["sid": .text(s.sid), "epoch": "demo", "from": JSON(s.changes - 1), "c": JSON(s.changes), "put": .list(put), "del": .list(del.map { .text($0) })])
    }
  }

  package override func request(_ method: String, _ path: String, _ body: JSON = [:], timeout: Duration = .seconds(15)) async throws -> JSON {
    try await Self.pause(0.2)
    let parts = path.split(separator: "/").map(String.init)
    switch parts[1] {
    case "here": return [:]
    case "watch":
      watched = body["sid"].text
      catchUp()
      return [:]
    case "connections":
      let shared = sessions.map { s -> JSON in ["sid": .text(s.sid), "places": ["home"]] }
      return ["all": false, "phones": [["id": "demo", "name": "iPhone", "me": true, "here": true, "ways": ["home"], "created": .text(Date.now.stamp)]], "sessions": .list(shared), "guests": guestIsIn ? [guest] : []]
    case "devices": return [:]
    case "computer":
      name = body["name"].text.flatMap { $0.isEmpty ? nil : $0 } ?? "Demo computer"
      hear("computer", ["computer": .text(name)])
      return [:]
    case "guests":
      guestIsIn = false
      sessions.forEach { $0.share(nil) }
      return [:]
    default: break
    }
    guard let s = sessions.first(where: { $0.sid == body["sid"].text ?? parts[2] }) else { throw LinkError(message: "That session isn't shared with this phone any more.", code: "gone") }
    if parts[1] == "pending" { return ["how": .text(try s.decide(parts[2], body))] }
    switch parts[3] {
    case "picture": // it has only what this phone took there, and that is the phone's own copy
      guard method == "POST" else { throw LinkError(message: "That picture isn't there any more.", code: "gone") }
      return ["id": body["id"], "ready": .bool(body["n"].int == (body["of"].int ?? 0) - 1)]
    case "send": s.take(body)
    case "name": s.rename(body["name"].text ?? "")
    case "guests": s.share(body["on"].bool == true ? body["all"].bool == true : nil)
    case "suggest": s.suggest(body)
    case "unsuggest": s.takeBack(body["id"].text ?? "")
    case "suggestion": if try !s.decides(body) { return try await order(["id": .text(randomId()), "do": "command", "name": .text(s.commanded ?? "")], in: s) }
    case "menu": return DemoSession.menu(s.model)
    case "order": return try await order(body, in: s)
    case "unsend": s.forget(body["id"].text ?? "")
    case "interrupt": return ["how": .text(s.stop())]
    case "off":
      s.end()
      sessions.removeAll { $0 === s }
      hear("gone", ["sid": .text(s.sid), "why": "turned off from a phone", "left": []])
    default: break
    }
    return [:]
  }

  /// Another model, or a command.
  private func order(_ body: JSON, in s: DemoSession) async throws -> JSON {
    let isModel = body["do"].text == "model", name = body["name"].text ?? ""
    let order: JSON = ["id": body["id"], "do": body["do"], "name": body["name"], "state": "runs", "at": .number(Date.now.timeIntervalSince1970 * 1000)]
    hear("order", ["sid": .text(s.sid), "order": order])
    Task {
      guard (try? await Self.pause(1.5)) != nil else { return }
      var done = order.with("state", "done")
      if isModel {
        s.model = name
        done = done.with("became", .text(name)).with("model", .text("claude-\(name)-5"))
      } else if name == "context" { done = done.with("text", "**42 %** of the memory is in use. This is a demo, so the number is made up.") } else if name == "clear" || name == "exit" {
        s.end()
        sessions.removeAll { $0 === s }
        hear("gone", ["sid": .text(s.sid), "why": .text(name == "clear" ? "the conversation was cleared" : "the session has ended"), "left": []])
        if name == "clear" {
          let new = s.anew()
          sessions.append(new)
          begin(new)
          hear("session", new.summary)
          done = done.with("to", .text(new.sid))
        }
      }
      hear("order", ["sid": .text(s.sid), "order": done])
    }
    return ["ok": true, "order": order]
  }

  private var guest: JSON {
    ["id": .text(DemoSession.guest), "user": "anna", "created": .text((Date.now - 86400 * 3).stamp), "lastSeen": .text(Date.now.stamp), "here": true, "sessions": .list(sessions.filter { $0.isShared }.map { ["sid": .text($0.sid)] }), "more": 0]
  }

  package override func stop() {
    super.stop()
    for s in sessions { s.end() }
    sessions = []
  }
}

extension Phone {
  /// A phone with a computer that is made up, to try the app without one.
  public static func demo() -> Phone {
    let phone = Phone(name: "iPhone", keys: MemoryKeys())
    phone.add("demo", Entry(name: "Demo computer", keys: .demo)).link.start()
    var theirs = Entry(name: "@ben", keys: .demo)
    theirs.owner = "ben"
    phone.add("demo-ben", theirs).link.start()
    return phone
  }

  /// The end of it.
  public func end() {
    for c in computers { drop(c) }
  }
}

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

  override func connect() async throws {
    if sessions.isEmpty {
      sessions = DemoSession.all()
      for s in sessions {
        s.onChange = { [weak self, unowned s] news in self?.tell(s, news) }
        s.start()
      }
    }
    let phone: JSON = ["id": "demo", "name": "iPhone", "created": .text(Date.now.stamp)]
    hear("hello", ["api": JSON(Self.api), "computer": "Demo computer", "device": phone, "sessions": .list(sessions.map(\.summary)), "pictures": ["most": 6, "bytes": 5_242_880, "piece": 131_072]])
    watched = follow()["sid"].text
    connected()
    catchUp()
    while true {
      heard()
      try await Task.sleep(for: .seconds(20))
    }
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
      return ["all": false, "phones": [["id": "demo", "name": "iPhone", "me": true, "here": true, "ways": ["home"], "created": .text(Date.now.stamp)]], "sessions": .list(shared)]
    default: break
    }
    guard let s = sessions.first(where: { $0.sid == body["sid"].text ?? parts[2] }) else { throw LinkError(message: "That session isn't shared with this phone any more.", code: "gone") }
    if parts[1] == "pending" { return ["how": .text(try s.decide(parts[2], body))] }
    switch parts[3] {
    case "picture": // it has only what this phone took there, and that is the phone's own copy
      guard method == "POST" else { throw LinkError(message: "That picture isn't there any more.", code: "gone") }
      return ["id": body["id"], "ready": .bool(body["n"].int == (body["of"].int ?? 0) - 1)]
    case "send": s.take(body)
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
    return phone
  }

  /// The end of it.
  public func end() {
    for c in computers { drop(c) }
  }
}

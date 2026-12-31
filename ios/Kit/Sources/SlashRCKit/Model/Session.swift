import Foundation

/// The AI tool that a session runs in.
public struct Tool: Sendable, Equatable {
  public var id = "claude"
  public var app = "Claude Code" // its name
  public var who = "Claude" // what it is called in a sentence
  public var command = "/slash-rc" // what a person types there

  init() {}

  init(_ json: JSON) {
    id = json["id"].text ?? id
    app = json["app"].text?.brief ?? app
    who = json["who"].text?.brief ?? who
    command = json["command"].text?.brief ?? command
  }
}

/// One session that a computer shares, as its list shows it.
public struct Session: Identifiable, Sendable, Equatable {
  /// `computer`: it asks something that only counts at the computer. `offline`: the session can't be reached.
  public enum State: String, Sendable { case working, waiting, computer, idle, offline }

  /// The request that has waited longest here.
  public struct Waits: Sendable, Equatable {
    public let kind: Card.Kind
    public let text: Exact // a line or two of it
    public let isCode: Bool // that is on the computer, or would run there
    public let since: Date
    public let count: Int // of all that wait
  }

  public let id: String
  let epoch: String? // of the computer's record of it. After a restart, or if it is shared anew, that is another one
  public let title: String
  public let folder: String
  public let tool: Tool
  public let waits: Waits?
  public let state: State
  /// While it is working: its tool runs a step, or asks about it at the computer, and nothing tells which.
  let mayAsk: Bool
  /// Whether it can take a message from a phone at all.
  public let listens: Bool
  /// What to say about it if it can't, though it could once: its computer has the words
  let deaf: String
  /// Claude's desktop app has closed it. What was said can still be read, and the conversation says what to do now.
  public let isClosed: Bool
  /// Whether its tool can look at pictures.
  public let looks: Bool
  public let lastActivity: Date
  /// When the turn began that is running, if the computer says so. It says how long ago that is, so no two clocks have to agree.
  public let began: Date?
  let tellsTurns: Bool // an older one says nothing about them
  public let subagents: Int // that work in the background, or 0 if it doesn't say so
  let isBusy: Bool // there is something to stop
  /// The name that somebody has given it, which is its title then, and what its tool calls it.
  public let given: String?, called: String?
  /// Who else may watch it.
  public let watchers: [Watcher]
  /// Nil if its computer is from before that.
  public let orders: Orders?
  /// It is somebody else's, and shared with this phone. Nil for one's own.
  public let shared: Shared?

  @MainActor
  /// `owner`: whose computer it is, if this phone is a guest there. Then it is theirs whatever that computer says of it, and nothing in it waits for this phone.
  init?(_ json: JSON, owner: String? = nil) {
    guard let id = json["sid"].text else { return nil }
    self.id = id
    epoch = json["epoch"].text
    let name = (json["title"].text ?? "").brief
    title = name.isEmpty ? id : name
    folder = shortPath(json["cwd"].text ?? "", 80)
    tool = Tool(json["harness"])
    listens = json["inbox"].bool != false
    deaf = json["deaf"].text?.cut(400) ?? ""
    isClosed = json["over"].text != nil
    looks = json["pictures"].bool != false
    lastActivity = json["lastActivity"].time ?? .distantPast
    began = json["turn"].span.map { Date.now - $0 / 1000 }
    tellsTurns = json.members.contains { $0.name == "turn" }
    subagents = json["helpers"].count(999) ?? 0
    (given, called) = (json["name"].text?.brief, json["called"].text?.brief)
    watchers = owner == nil ? json["guests"].list.compactMap(Watcher.init) : []
    orders = owner != nil ? nil : json["orders"].text.map { Orders(rawValue: $0) ?? .soon }
    shared = owner.map { Shared(json, owner: $0) }
    let w = json["waits"]
    waits = owner != nil ? nil : w["ask"].text.map { ask in
      Waits(kind: Card.Kind(rawValue: ask) ?? .permission, text: Words.inspect((w["text"].text ?? "").cut(400)), isCode: w["code"].bool == true, since: w["since"].time ?? .distantPast, count: w["count"].count(999) ?? 1)
    }
    let said = json["state"].text ?? ""
    isBusy = said != "idle"
    // Without a way in for messages there is no telling whether it is still there.
    let reachable = json["online"].bool == true || !(shared.map(\.suggests) ?? listens) || said == "waiting" || said == "computer"
    state = reachable ? State(rawValue: said) ?? .working : .offline
    mayAsk = state == .working && json["mayAsk"].bool == true
  }

  /// What it is doing, in the words of the list and of the line at the top.
  @MainActor public var words: String { Words.state(mayAsk ? "mayAsk" : state.rawValue) }
  public var reachable: Bool { state != .offline }

  /// What needs somebody comes first, and there what has waited longest. The rest follows, the latest first.
  public func comes(before other: Session) -> Bool {
    if (state == .waiting) != (other.state == .waiting) { return state == .waiting }
    let since = waits?.since ?? .distantPast, others = other.waits?.since ?? .distantPast
    return since == others ? lastActivity > other.lastActivity : since < others
  }
}

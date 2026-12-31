import Foundation

// What the screens say about sharing a session, about who watches, and about models and commands. The web app says the same.

extension Conversation {
  /// The second line at the top, while the phone is connected. `isCall`: it needs whoever holds the phone.
  public var top: (words: String, isCall: Bool) {
    let state = session?.state ?? .offline, isWaiting = state == .waiting
    if isGuest {
      let owner = session?.shared?.owner ?? "", does = switch state {
      case .working: "working"
      case .waiting, .computer: "waiting for \(owner)"
      case .idle: "live"
      case .offline: "not reachable"
      }
      return ("Shared by \(owner) · \(does)", false)
    }
    let here = session?.watchers.filter(\.isHere).map(\.handle) ?? []
    let does = isClearing ? "Clearing…" : isWaiting || here.isEmpty ? (state == .working ? "Working…" : Words.state(state)) : here.count == 1 ? "\(here[0]) is watching" : "\(here.count == 2 ? here.listed() : "\(here[0]) and \(here.count - 1) others") are watching"
    return ("Connected · \(does)", isWaiting && !isClearing)
  }

  /// Where the session begins for whoever watches.
  public var begins: String? { session?.shared.map { $0.isAll ? "You see the session from the beginning" : "You see the session from here on" } }

  /// What somebody who watches reads of a request, in place of what it asks.
  public func words(for ask: Record) -> String {
    let owner = session?.shared?.owner ?? ""
    let asks = switch ask.json["ask"].text {
    case "question": "\(tool.who) asks a question. \(owner) answers it."
    case "plan": "\(tool.who) has a plan. \(owner) decides."
    default: "\(tool.who) asks for permission. \(owner) decides."
    }
    guard ask.state != "open" else { return asks }
    let how = ask.json["how"].text ?? ""
    return how.hasPrefix("allowed") ? "Allowed" : how.hasPrefix("denied") || how == "stopped" ? "Not allowed" : how.hasPrefix("answered") ? "Answered" : "Over"
  }

  /// Whether the text of a suggestion is one of the session's commands, and nothing else. Such a one runs as the owner's own.
  public func runs(_ one: Suggestion) -> Bool { one.command != nil && session?.orders != nil && session?.orders != .tool }

  /// Why there are no models and commands here, or nil if there are, or if the computer is from before that.
  public var noOrders: String? {
    switch session?.orders {
    case .tool: "Models and commands can’t be used from here with \(tool.app)."
    case .old: "To switch models and run commands from here, update Claude Code on your computer."
    case .mods: "To switch models and run commands from here, plugins with mods have to be allowed in Claude Code."
    case .soon: "Models and commands are there after the next message in this session."
    case .ok, nil: nil
    }
  }

  /// The command that is being typed, by its beginning. Nil if that isn't one, or if the session takes none now.
  public var typing: (name: String, hasMore: Bool)? {
    guard !isGuest, session?.orders == .ok, open == nil, pictures.isEmpty, draft.hasPrefix("/"), !draft.contains("\n") else { return nil }
    let parts = draft.dropFirst().split(separator: " ", maxSplits: 1, omittingEmptySubsequences: false)
    return (String(parts[0]), parts.count > 1 && !parts[1].allSatisfy(\.isWhitespace))
  }

  /// The conversation with what was ordered from phones, and for a guest with what they have suggested, where each came.
  public var talk: [Item] {
    var others = orders.map { ($0.at, Item.order($0)) }
    if isGuest {
      others += suggestions.map { ($0.at, .suggestion($0)) }
      others += copy.inOrder.filter { $0.kind == .ask }.map { ($0.at ?? $0.json["created"].time ?? .now, .asked($0)) }
    }
    guard !others.isEmpty else { return items }
    others.sort { $0.0 < $1.0 }
    var all: [Item] = [], rest = others[...]
    for item in items {
      let at = item.at ?? .distantPast
      while let next = rest.first, next.0 < at { all.append(rest.removeFirst().1) }
      all.append(item)
    }
    return all + rest.map(\.1)
  }
}

extension Conversation.Item {
  /// A message that is still on its way stays below everything.
  var at: Date? {
    switch self {
    case .said(let r): r.at
    case .steps(let calls): calls[0].at
    case .message: .distantFuture
    case .order(let o): o.at
    case .suggestion(let s): s.at
    case .asked(let r): r.at
    }
  }
}

extension Record {
  /// Who wrote it, for the owner's phones and for whoever watches.
  public func origin(for shared: Session.Shared?) -> String {
    guard let shared else { return author.map { "\($0), sent on by you" } ?? origin }
    return author ?? (via == "peer" ? origin : shared.owner)
  }
}

extension Suggestion {
  /// What became of one's own. `owner`: who decides.
  public func words(_ owner: String) -> String {
    switch state {
    case .open: "Waiting for \(owner)"
    case .sent: "\(owner) sent it"
    case .dismissed: "\(owner) didn’t send it"
    case .over: "It ran out. You can suggest it again."
    case .sending: "Sending…"
    case .unsure: "It isn’t certain that it arrived."
    }
  }
}

extension Session.Watcher {
  /// What they see of a session.
  public var words: String {
    let sees = isAll ? "Sees everything" : since.map { "Sees what comes since \($0.brief)" } ?? "Sees what comes next"
    return isHere ? "Watching now. \(sees)" : sees
  }
}

extension Guest {
  /// What is shared with them. `titles`: of the sessions that this phone sees.
  public func words(_ sessions: [Session]) -> String {
    let n = self.sessions.count + more
    if let one = sessions.first(where: { $0.watchers.contains { $0.id == id && $0.isHere } }) { return "Watching “\(one.title.cut(Connected.name))”" }
    return n == 0 ? "Nothing shared" : n == 1 ? "1 session shared" : "\(n) sessions shared"
  }
}

extension Order {
  /// How it goes, in the conversation.
  public var words: String {
    let why = error.isEmpty ? "" : " \(error)"
    if what == .model {
      let name = SessionMenu.title(name)
      return switch state {
      case .sending, .unsure, .waits, .runs: "Switching to \(name)…"
      case .done: isOther ? "Claude Code uses \(SessionMenu.title(became.isEmpty ? model : became)) instead." : "\(name) is in use now."
      case .failed: "The model didn’t change.\(why)"
      case .late: "The model wasn’t switched: the session was busy for too long."
      case .unknown: "It isn’t certain that the model was switched. Look at the session before you try again."
      }
    }
    return switch state {
    case .sending, .unsure, .waits, .runs: name == "clear" ? "Clearing…" : "Running \(title)…"
    case .done: isOther && !ran.isEmpty ? "This ran in place of \(title): \(ran)" : "\(title) ran."
    case .failed: "\(title) didn’t run.\(why)"
    case .late: "\(title) wasn’t run: the session was busy for too long."
    case .unknown: "It isn’t certain that \(title) ran. Look at the session before you run it again."
    }
  }
  public var isBad: Bool { state == .failed || state == .late || state == .unknown }
}

extension SessionMenu {
  /// A model, by the name that Claude Code has for it, or by its whole id.
  public static func title(_ model: String) -> String {
    let isLong = model.hasSuffix("[1m]"), bare = isLong ? String(model.dropLast(4)) : model
    let name = switch bare {
    case "default": "Default"
    case "best": "Best available"
    case "opusplan": "Opus for plans, Sonnet for the rest"
    default: ["opus", "sonnet", "haiku", "fable"].first { bare == $0 || bare.hasPrefix("claude-\($0)-") }?.begun ?? bare
    }
    return isLong ? "\(name), long memory" : name
  }
  /// Of the names to choose from, the one in use.
  public func isUsed(_ name: String) -> Bool { !model.isEmpty && Self.title(name) == Self.title(model) }

  static let known = [
    "compact": "Shorten the conversation so far", "context": "See how full the memory is", "init": "Write a CLAUDE.md for this project", "code-review": "Look for mistakes in the changes",
    "security-review": "Look for security holes in the changes", "simplify": "Make the changed code simpler", "clear": "Start over in this session", "exit": "End Claude Code on your computer",
  ]
}

extension SessionMenu.Command {
  /// What it does, in a line.
  public var words: String {
    if from == .claude, let words = SessionMenu.known[name] { return words }
    if !about.isEmpty { return about }
    return switch from {
    case .claude: "From Claude Code"
    case .user: "Yours, or this project’s"
    case .plugin: name.contains(":") ? "From the plugin \(name.split(separator: ":")[0])" : "From a plugin"
    case .mcp: "From a connected server"
    case .other: "From somewhere else"
    }
  }

  /// The question before one that ends or empties something.
  public var question: (title: String, yes: String) {
    switch name {
    case "clear": ("Start over?", "Clear")
    case "exit": ("End Claude Code?", "End it")
    default: ("Run /\(name)?", "Run")
    }
  }
}

extension Phone.Arrival {
  /// Who, and what happened. `at`: what the computer is called.
  public func words(at computer: String) -> (first: String, rest: String) {
    switch kind {
    case .guest: (name, " was let in as a guest. Wasn’t that you? Look under Connections.")
    case .phone: ("“\(name)”", " was connected. Wasn’t that you? Look under Connections.")
    case .own: ("“\(name)”", " can manage \(computer) now. Wasn’t that you? Look under Connections.")
    }
  }
}

extension Date {
  /// The time, if that is today, or the day.
  public var brief: String { day == "today" ? clock : day.hasPrefix("on ") ? String(day.dropFirst(3)) : day }
}

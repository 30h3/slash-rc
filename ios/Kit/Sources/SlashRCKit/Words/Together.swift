import Foundation

// What the screens say about sharing a session, about who watches, and about models and commands. The web app says the same.

extension Conversation {
  /// The second line at the top, while the phone is connected. `isCall`: it needs whoever holds the phone.
  /// `short`: the same without "Connected", where there is too little room for both. The dot still says that.
  public var top: (words: String, short: String, isCall: Bool) {
    let state = session?.state ?? .offline, isWaiting = state == .waiting
    if isGuest {
      let owner = session?.shared?.owner ?? "", does = switch state {
      case .working: "working"
      case .waiting, .computer: "waiting for \(owner)"
      case .idle: "live"
      case .offline: "not reachable"
      }
      let words = "Shared by \(owner) · \(does)"
      return (words, words, false)
    }
    let here = session?.watchers.filter(\.isHere).map(\.handle) ?? []
    let does = isClearing ? "Clearing…" : here.isEmpty || ![.idle, .working].contains(state) || session?.mayAsk == true ? session?.words ?? Words.state("offline") : here.count == 1 ? "\(here[0]) is watching" : "\(here.count == 2 ? here.listed() : "\(here[0]) and \(here.count - 1) others") are watching"
    return ("Connected · \(does)", does, isWaiting && !isClearing)
  }

  /// Where the session begins for whoever watches.
  public var begins: String? { session?.shared.map { $0.isAll ? "You see the session from the beginning" : "You see the session from here on" } }

  /// What somebody who watches reads of a request, in place of what it asks.
  public func words(for ask: Record) -> String {
    let owner = session?.shared?.owner ?? ""
    let asks = switch ask.json["ask"].text {
    case "question": "\(tool.who) asks a question. \(owner) answers it."
    case "plan": "\(tool.who) has a plan ready. \(owner) decides."
    default: "\(tool.who) asks for permission. \(owner) decides."
    }
    guard ask.state != "open" else { return asks }
    let how = ask.json["how"].text ?? ""
    let asked = switch ask.json["ask"].text {
    case "question": "asked a question"
    case "plan": "had a plan ready"
    default: "asked for permission"
    }
    return "\(tool.who) \(asked) · \(Words.outcome(how))"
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
      others += untold.map { ($0.at, .suggestion($0)) }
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

  /// A guest's own suggestions, but for those that were sent and stand in the conversation as messages: each is there once. The same words can have been
  /// suggested twice, so a message takes the place of one of them, and never of one that is newer than it is.
  private var untold: [Suggestion] {
    var told = items.compactMap { if case .said(let r) = $0, r.kind == .user, r.isMine { r } else { nil } }
    func same(_ a: String, _ b: String) -> Bool { a.trimmingCharacters(in: .whitespacesAndNewlines) == b.trimmingCharacters(in: .whitespacesAndNewlines) }
    return suggestions.filter { one in
      guard one.state == .sent, let i = told.firstIndex(where: { same($0.text, one.text) && ($0.at ?? .now) > one.at - 1 }) else { return true } // a tool may write down whole seconds
      told.remove(at: i)
      return false
    }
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
    guard let author else { return via == "peer" ? origin : shared.owner }
    return "\(isMine ? "you" : author), sent on by \(shared.owner)"
  }

  /// For a guest: whether it is what they suggested. What another guest wrote has "somebody else" there, which nobody's user name can be.
  var isMine: Bool { author != nil && author != "somebody else" }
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
    let sees = isAll ? "Sees everything" : "Sees what comes since \(since?.moment ?? "then")"
    return isHere ? "Watching now. \(sees)" : sees
  }
}

extension Guest {
  /// What is shared with them. `sessions`: those that this phone sees.
  public func words(_ sessions: [Session]) -> String {
    let n = self.sessions.count + more
    let first = n == 1 ? sessions.first { $0.watchers.contains { $0.id == id } }?.title.cut(Connected.name) : nil
    return "Guest, \(n == 0 ? "nothing is shared with them" : n == 1 ? "sees \(first ?? "1 session")" : "sees \(n) sessions")\(isHere ? ", here now" : "")"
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
      case .done: isOther ? "Another plugin changed that: \(SessionMenu.title(became.isEmpty ? model : became)) is in use now, not \(name)." : "\(SessionMenu.title(model.isEmpty ? self.name : model)) is in use now."
      case .failed, .late: "The model wasn’t switched.\(why)"
      case .unknown: "It isn’t certain that the model is \(name) now.\(why)"
      }
    }
    return switch state {
    case .sending, .unsure, .waits, .runs: "Running \(title)…"
    case .done: isOther ? "Another plugin changed that: \(ran.isEmpty ? "something else" : ran) ran, not \(title)." : "\(title) ran."
    case .failed, .late: "\(title) didn’t run.\(why)"
    case .unknown: "It isn’t certain that \(title) ran.\(why)"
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
    default: Self.families.contains(bare) ? bare.begun : full(bare) ?? bare
    }
    return isLong ? "\(name), long memory" : name
  }
  private static let families = ["opus", "sonnet", "haiku", "fable"]
  /// "Opus 5.6" for claude-opus-5-6, with or without a date behind it.
  private static func full(_ id: String) -> String? {
    guard let m = id.wholeMatch(of: /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?/), families.contains(String(m.1)) else { return nil }
    return "\(String(m.1).begun) \(m.2)\(m.3.map { ".\($0)" } ?? "")"
  }
  /// Of the names to choose from, the one in use.
  public func isUsed(_ name: String) -> Bool {
    if name == model { return true }
    let isLong = name.hasSuffix("[1m]"), bare = isLong ? String(name.dropLast(4)) : name
    return isLong == model.hasSuffix("[1m]") && Self.families.contains(bare) && model.hasPrefix("claude-\(bare)-")
  }
}

extension SessionMenu.Command {
  /// What it does, in a line.
  public var words: String {
    if !about.isEmpty { return about }
    return switch from {
    case .claude: "From Claude Code"
    case .user: "From this project, or your own"
    case .plugin: "From a plugin"
    case .mcp: "From an MCP server"
    case .other: "From somewhere else"
    }
  }
}

extension Phone.Arrival {
  /// Who, and what happened. `at`: what the computer is called.
  public func words(at computer: String) -> (first: String, rest: String) {
    let when = "\(at.dayAndTime), on \(computer)."
    return switch kind {
    case .guest: (name, " was let in as a guest \(when)")
    case .phone: (name, " was let in at the computer \(when)")
    case .own: (name, " was let in as a phone of your own \(when)")
    }
  }
}

extension Date {
  /// "9:41 AM", or "December 29, 9:41 AM" if that was another day.
  public var moment: String { day == "today" ? clock : "\(brief), \(clock)" }
  /// The time, if that is today, or the day.
  public var brief: String { day == "today" ? clock : day.hasPrefix("on ") ? String(day.dropFirst(3)) : day }
}

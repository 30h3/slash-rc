import Foundation

/// One thing in a conversation, as the computer sent it. docs/harness.md and lib/transcript.mjs have the kinds and what is in them.
public struct Record: Identifiable, Sendable, Equatable {
  public enum Kind: String, Sendable { case assistant, user, tool, turn, note, msg, ask }

  package let json: JSON
  public let id: String
  /// Nil for a kind from a newer computer, which this app has no way to show.
  public let kind: Kind?
  let order: Int
  package let change: Int

  package init?(_ json: JSON) {
    guard let id = json["id"].text else { return nil }
    (self.json, self.id) = (json, id)
    kind = json["kind"].text.flatMap(Kind.init)
    order = json["o"].int ?? 0
    change = json["c"].int ?? 0
  }

  public var text: String { json["text"].text ?? "" }
  /// What the model thinks between two steps, and no answer to anybody.
  public var isThought: Bool { json["thought"].bool == true }
  public var state: String { json["state"].text ?? "" }
  public var at: Date? { Date(stamp: json["ts"]) }
  public var pictures: [Picture] { json["pictures"].list.compactMap(Picture.init) }
  /// Where a message came from: "terminal", "phone", "chat" or "peer".
  public var via: String { json["via"].text ?? "" }

  /// The same in words, for a message that is part of the conversation.
  public var origin: String { ["phone": "from a phone", "chat": "from a chat app", "peer": "from another session"][via] ?? "typed at the computer" }

  // A tool's call.
  public var name: String { json["name"].text ?? "" }
  public var summary: String { json["summary"].text ?? "" }
  /// What it does in words, or "". That is only the tool's word for it: what a request asks never goes by this.
  public var does: String { json["does"].text ?? "" }
  public var output: String { json["out"].text ?? (state == "running" ? "No output yet." : "No output.") }
  public var hasMore: Bool { (json["more"].int ?? 0) > 0 }

  /// How a call went. What a person denied didn't fail.
  public enum Sign: Sendable { case running, done, failed, stopped }
  public var sign: Sign {
    switch state {
    case "running": .running
    case "error": isRefused ? .stopped : .failed
    case "stopped": .stopped
    default: .done
    }
  }
  /// The same in words, or "" if it simply went well. One that was allowed and then failed says that it failed.
  @MainActor public var became: String {
    switch sign {
    case .running: "Running"
    case .done: ""
    case .failed: "Failed"
    case .stopped: isRefused ? decision : "Stopped"
    }
  }
  /// What was decided about it and where, or "" if nobody was asked.
  @MainActor public var decision: String {
    let decided = json["decided"]
    return decided["how"].text.map { Words.outcome($0, by: decided["by"].text, app: decided["app"].text) } ?? ""
  }
  private var isRefused: Bool { json["decided"]["how"].text?.contains(/^(denied|stopped|timeout)/) == true }

  // The end of a turn. `helpers`: its subagents work in the background and go on.
  var interrupted: Bool { json["interrupted"].bool == true }
  var isRest: Bool { kind == .turn && json["helpers"].bool == true }
  public var ending: String {
    let helpers = json["helpers"].bool == true
    if interrupted { return helpers ? "Stopped. Its subagents go on." : "Stopped" }
    return "\(helpers ? "Subagents still work" : "Done")\(json["ms"].number.map { " · \(($0 / 1000).lasted)" } ?? "")"
  }
}

/// What this phone has of one session: it applies what the computer sends (lib/sessionlog.mjs), in order, once. web/sync.js is the
/// other implementation.
package struct SessionCopy: Sendable {
  package enum Older: String, Sendable { case none, more, computer } // where earlier conversation is, if there is any

  package struct Change {
    package var reset = false
    package var put: [Record] = []
    package var del: [String] = []
    package var gap = false
  }

  package let sid: String
  package private(set) var epoch: String?
  package private(set) var c = 0 // everything up to this change has been applied
  package private(set) var records: [String: Record] = [:]
  package private(set) var older = Older.none

  package init(sid: String) { self.sid = sid }

  /// What to ask the computer for: changes after this cursor, or a snapshot when there is none yet.
  package var mark: JSON {
    epoch.map { ["sid": .text(sid), "epoch": .text($0), "c": JSON(c)] } ?? ["sid": .text(sid)]
  }

  /// Returns what changed. `gap` means that something is missing and the caller should ask again from `mark`; nothing was applied.
  package mutating func apply(_ m: JSON) -> Change {
    let put = m["put"].list.compactMap(Record.init), upTo = m["c"].int ?? 0
    if m["reset"].bool == true {
      let kept = Set(put.map(\.id)), del = records.keys.filter { !kept.contains($0) }
      (epoch, c, older) = (m["epoch"].text, upTo, Older(m["older"]))
      records = Dictionary(put.map { ($0.id, $0) }) { $1 }
      return Change(reset: true, put: put, del: del)
    }
    if m["epoch"].text != epoch || m["from"].int ?? 0 > c { return Change(gap: true) }
    if upTo <= c { return Change() } // already applied
    var change = Change()
    for r in put where r.change > records[r.id]?.change ?? 0 {
      records[r.id] = r
      change.put.append(r)
    }
    for id in m["del"].list.compactMap(\.text) where records.removeValue(forKey: id) != nil { change.del.append(id) }
    c = upTo
    return change
  }

  /// A page of earlier conversation that the person asked for. It doesn't move the cursor.
  package mutating func prepend(_ page: JSON) {
    guard page["epoch"].text == epoch else { return }
    for r in page["put"].list.compactMap(Record.init) where records[r.id] == nil { records[r.id] = r }
    older = Older(page["older"])
  }

  /// The place of the earliest thing in the conversation.
  package var first: Int? {
    records.values.filter { $0.kind != .ask && $0.kind != .msg }.map(\.order).min()
  }

  package var inOrder: [Record] { records.values.sorted { $0.order < $1.order } }
}

private extension SessionCopy.Older {
  init(_ json: JSON) { self = json.text.flatMap(Self.init(rawValue:)) ?? .none }
}

extension TimeInterval {
  /// How long something went on: "12s", "4m 05s" or "1h 12m".
  public var lasted: String {
    let seconds = max(1, Int(rounded())), minutes = seconds / 60
    func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
    return minutes == 0 ? "\(seconds)s" : minutes < 60 ? "\(minutes)m \(two(seconds % 60))s" : "\(minutes / 60)h \(two(minutes % 60))m"
  }
}

/// A time as slash-rc writes it: 2026-01-05T09:00:00.000Z.
extension Date {
  private static let format = Date.ISO8601FormatStyle().year().month().day().time(includingFractionalSeconds: true)
  var stamp: String { formatted(Self.format) }
  init?(stamp: JSON) {
    guard let text = stamp.text, let date = try? Date(text, strategy: Self.format) else { return nil }
    self = date
  }
}

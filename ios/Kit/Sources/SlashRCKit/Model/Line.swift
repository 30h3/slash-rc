import Foundation

/// The one quiet line that stands for steps, or for a thought, until somebody opens it. All that it says is said here, so that it can be said
/// in other words.
public struct Line: Sendable, Equatable {
  /// First of all, if it didn't simply go well: "Failed", "1 of 3 failed", "Denied on iPhone".
  public private(set) var alarm = ""
  public private(set) var words = ""
  /// The call itself, where the tool has no words for what it does.
  public private(set) var code = ""
  /// How it went, or how it goes. A thought has none.
  public private(set) var sign: Record.Sign?

  /// Steps that follow each other: how many, and what the latest does. Open, they stand below it one by one.
  @MainActor public init(_ calls: [Record], isOpen: Bool) {
    let all = calls.count, last = calls[all - 1], failed = calls.count { $0.sign == .failed }, stopped = calls.count { $0.sign == .stopped }
    sign = calls.contains { $0.sign == .running } ? .running : failed > 0 ? .failed : stopped > 0 ? .stopped : .done
    if failed + stopped > 0 { alarm = all == 1 ? last.became : failed > 0 ? "\(failed) of \(all) failed" : "\(stopped) of \(all) stopped" }
    let count = all > 1 && alarm.isEmpty ? "\(all) steps" : ""
    if all > 1, isOpen { words = count } else {
      words = [count, last.does.isEmpty ? last.name.inPlace : last.does.apart].filter { !$0.isEmpty }.joined(separator: " · ")
      if last.does.isEmpty { code = last.summary.inPlace }
    }
  }

  /// What the model thinks between two steps: how it begins. Open, all of it stands below.
  @MainActor public init(thought: String, isOpen: Bool) {
    words = isOpen ? "Thought" : Markdown.of(thought).beginning.apart
  }

  /// For somebody who listens: what the signs say, too.
  public var spoken: String {
    let kind = sign == .running ? "Running" : sign == nil && words != "Thought" ? "Thought" : ""
    return [kind, alarm, words, code].filter { !$0.isEmpty }.joined(separator: ", ")
  }
}

/// What a session is at while it works, for the last line of its conversation.
public struct Live: Sendable, Equatable {
  public let isTurn: Bool // or only its subagents are at work, in the background
  public let isRunning: Bool // a step is
  public let subagents: Int // 0 if there are none, or nobody says how many
  public let began: Date? // the turn, if the computer has said so

  /// "4m 20s · Thinking… · 6 subagents at work"
  public func words(at now: Date) -> String {
    [isTurn ? began.map { now.timeIntervalSince($0).lasted } : nil, isTurn ? isRunning ? "Working…" : "Thinking…" : nil, others].compactMap(\.self).joined(separator: " · ")
  }

  /// For somebody who listens: without the time, or it would be said anew with every second.
  public func spoken(_ who: String) -> String {
    [isTurn ? "\(who) is \(isRunning ? "working" : "thinking")" : nil, others].compactMap(\.self).joined(separator: ", ")
  }

  private var others: String? { subagents > 0 ? "\(subagents) subagent\(subagents == 1 ? "" : "s") at work" : isTurn ? nil : "Subagents at work" }
}

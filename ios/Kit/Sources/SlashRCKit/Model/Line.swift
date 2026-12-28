import Foundation

/// The one quiet line that stands for steps, or for a thought, until somebody opens it. What it says is said in web/words.js, for both apps.
public struct Line: Sendable, Equatable {
  /// First of all, if it didn't simply go well: "Failed", "1 of 3 failed", "Denied on iPhone".
  public let alarm: String
  /// Something failed. That somebody denied or stopped it isn't a fault.
  public let isBad: Bool
  public let words: String
  /// The call itself, where the tool has no words for what it does.
  public let code: String
  /// How it went, or how it goes. A thought has none.
  public let sign: Record.Sign?
  /// For somebody who listens: what the sign says, too.
  public let spoken: String

  private init(_ said: JSON) {
    func text(_ name: String) -> String { said[name].text ?? "" }
    (alarm, isBad, words, code) = (text("alarm"), said["bad"].bool == true, text("words"), text("code"))
    sign = said["sign"].text.map(Record.Sign.init)
    spoken = [text("aloud"), alarm, words, code].filter { !$0.isEmpty }.joined(separator: ", ")
  }

  /// Steps that follow each other: how many, and what the latest does. Open, they stand below it one by one.
  @MainActor public init(_ calls: [Record], isOpen: Bool) { self.init(Words.steps(calls, isOpen: isOpen)) }

  /// What the model thinks between two steps: how it begins. Open, all of it stands below.
  @MainActor public init(thought: String, isOpen: Bool) { self.init(Words.thought(isOpen ? "" : Markdown.of(thought).beginning.apart, isOpen: isOpen)) }
}

/// What a session is at while it works, for the last line of its conversation.
public struct Live: Sendable, Equatable {
  public let isTurn: Bool // or only its subagents are at work, in the background
  public let isRunning: Bool // a step is
  public let subagents: Int // 0 if there are none, or nobody says how many
  public let began: Date? // the turn, if the computer has said so

  package init(isTurn: Bool, isRunning: Bool, subagents: Int, began: Date?) { (self.isTurn, self.isRunning, self.subagents, self.began) = (isTurn, isRunning, subagents, began) }

  /// "4m 20s · Thinking… · 6 subagents at work"
  @MainActor public func words(at now: Date) -> String { Words.atWork(self, at: now)["words"].text ?? "" }
  /// For somebody who listens: without the time, or it would be said anew with every second.
  @MainActor public func spoken(_ who: String) -> String { Words.atWork(self, who)["aloud"].text ?? "" }
}

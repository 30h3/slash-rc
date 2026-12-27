import Foundation
import Observation

/// The card for something a session is waiting on: a permission prompt, a plan or questions.
///
/// It can be answered only while this phone is connected and up to date with the session, once, and never by itself: a choice that
/// got no answer from the computer isn't repeated. What a request would do is shown whole.
@MainActor
@Observable
public final class Card: Identifiable {
  public enum Kind: String, Sendable { case permission, plan, question }

  public enum Choice: Sendable, Equatable {
    case allow, session, deny, leave
    case answers([Answer]) // one for each question
  }

  public struct Answer: Sendable, Equatable {
    public var picked: Set<Int> = [] // options, by their number
    public var other = "" // something typed instead, or as well
    public init() {}
    public var isEmpty: Bool { picked.isEmpty && typed.isEmpty }
    package var typed: String { other.trimmingCharacters(in: .whitespacesAndNewlines) }
  }

  /// What became of it.
  public struct Ending: Sendable, Equatable {
    public let words: String
    public let good: Bool // allowed or answered
    public let bad: Bool // denied or stopped
    let how: String
    let sure: Bool
  }

  public nonisolated let id: String
  public let kind: Kind
  /// Nil when it can't be shown here. It can be refused then, but not allowed.
  public let request: Request?
  public let title: String
  public let agentOnly: Bool // a refusal ends only the subagent that asks
  public let tooLong: Int? // in KB, when it is too long to be shown here
  public let alone: Bool // the computer doesn't ask at the same time
  public let expires: Date
  public private(set) var sending = false
  /// Why it can't be answered this moment, or what went wrong.
  public private(set) var problem: String?
  public private(set) var ending: Ending?

  let order: Int
  private unowned let conversation: Conversation
  private var unsure = 0 // the connection on which a choice got no answer
  private var mine = false // this phone answered it
  @ObservationIgnored private var leaving: Task<Void, Never>?

  init(_ record: Record, request: Request?, in conversation: Conversation) {
    let d = record.json, who = conversation.tool.who
    (id, order, self.request, self.conversation) = (record.id, record.order, request, conversation)
    kind = request == nil ? .permission : Kind(rawValue: d["ask"].text ?? "") ?? .permission
    title = switch kind {
    case .question: "\(who) has \(request?.questions.count ?? 0 > 1 ? "questions" : "a question")"
    case .plan: "Start on this plan?"
    case .permission: "Allow \(request?.tool.plain ?? "this")?"
    }
    agentOnly = d["agentOnly"].bool == true
    tooLong = d["cut"].int.map { Int((Double($0) / 1024).rounded()) }
    alone = d["alone"].bool == true
    expires = Date(timeIntervalSince1970: (d["expires"].number ?? 0) / 1000)
  }

  /// Whether a choice would count now. A screen adds a moment of its own after a card appears or moves.
  public var open: Bool { conversation.ready && !sending && ending == nil && unsure == 0 }
  public var canAllow: Bool { request != nil && tooLong == nil }
  public var canAllowSession: Bool { canAllow && kind == .permission && request?.rule.isEmpty == false }

  public func choose(_ choice: Choice) async {
    guard open else { return }
    sending = true
    problem = nil
    do {
      let how = try await conversation.answer(self, choice)
      sending = false
      end(how, mine: true)
    } catch let e as LinkError {
      sending = false
      switch e.code {
      case "resolved": end(e.data["how"].text ?? "computer")
      case "gone": end("computer")
      case "expired": end("expired")
      default:
        unsure = e.unsure ? conversation.round : 0
        problem = e.unsure ? "No answer from your computer, so it isn't clear whether your choice arrived. This phone is checking." : e.message
      }
    } catch { sending = false }
  }

  /// The computer's own word on this prompt.
  func heard(_ record: Record) {
    if record.state != "open" {
      let by = record.json["by"]
      end(record.json["how"].text ?? "", mine: ending != nil && mine, by: by["name"].text, app: by["app"].text, sure: record.json["sure"].bool ?? true)
    } else if unsure > 0, conversation.ready, conversation.round > unsure {
      // Still open on a new connection: the choice never arrived, and the computer won't take it any more.
      unsure = 0
      problem = "Your choice didn't reach the computer. Choose again."
    }
  }

  /// Shows what became of it, then goes.
  func end(_ how: String, mine: Bool = false, by: String? = nil, app: String? = nil, sure: Bool = true) {
    if let ending, ending.how == how, ending.sure == sure { return }
    let corrected = ending != nil && ending?.how != how
    self.mine = mine || self.mine
    let words = corrected ? "\(Outcome.words(how, by: by, app: app)), before your answer arrived" : self.mine ? Outcome.words(how) : Outcome.words(how, by: by, app: app)
    ending = Ending(words: words, good: how.hasPrefix("allowed") || how.hasPrefix("answered"), bad: how.hasPrefix("denied") || how.hasPrefix("stopped"), how: how, sure: sure)
    leaving?.cancel()
    leaving = Task { [weak self] in
      guard (try? await Task.sleep(for: .seconds(corrected ? 6 : 2.2))) != nil, let self else { return }
      conversation.leave(self)
    }
  }
}

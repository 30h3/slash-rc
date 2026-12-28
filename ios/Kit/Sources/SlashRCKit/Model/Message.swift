import Foundation

/// A message from a phone that isn't part of the conversation yet: one that waits on the computer, or one of this phone that the
/// computer hasn't confirmed.
public struct Message: Identifiable, Sendable, Equatable {
  public enum State: String, Sendable {
    case held // the request that it is about is being denied first
    case sending, accepted // on its way to the computer; it has it, and its record of it is on the way here
    case queued, handed, sent, failed, unknown // the computer's own words
    case unsure, notsent, maybe // no answer; it never got there; only the conversation can tell
  }

  public let id: String
  public let text: String
  public let pictures: [Picture]
  public internal(set) var state: State
  /// How many of its pictures the computer has, for as long as they are on their way. The words go after the last.
  public internal(set) var carried: Int?
  /// The conversation was read anew since it went out. If it arrived, it is in there, or was.
  var isCovered = false
  /// The request that has to be denied first, or "".
  var about = ""
  let session: String
  var epoch: String?
  let at: String // when it was written, as ISO 8601

  init(id: String = randomId(), session: String, epoch: String?, text: String, pictures: [Picture] = [], state: State = .sending, at: String = Date.now.stamp) {
    (self.id, self.session, self.epoch, self.text, self.pictures, self.state, self.at) = (id, session, epoch, text, pictures, state, at)
  }

  /// One without a state is from an older computer, at the end of a session: it still waited there.
  init(_ r: Record, session: String) {
    self.init(id: r.id, session: session, epoch: nil, text: r.text, pictures: r.pictures, state: r.state.isEmpty ? .queued : State(rawValue: r.state) ?? .unknown, at: r.json["ts"].text ?? "")
  }

  /// Only the computer that took it can tell what became of it.
  var isOpen: Bool { [.sending, .accepted, .unsure].contains(state) }
  public var canSendAgain: Bool { [.failed, .unknown, .notsent, .maybe].contains(state) }
  public var canTakeBack: Bool { state == .queued || carried != nil }

  @MainActor public func words(_ tool: Tool) -> String {
    switch state {
    case .held, .sending, .accepted: carried.map { Words.onTheWay($0, of: pictures.count) } ?? "Sending…"
    case .queued: "Waiting for the session"
    case .handed: "Handing it to \(tool.app)…"
    case .sent: "Sent"
    case .failed: "\(tool.app) didn't take it."
    case .unknown: "Not confirmed: it may have reached \(tool.who). Check above before you send it again."
    case .unsure: "No answer from your computer. Checking whether it arrived…"
    case .notsent: "Not sent: it didn't reach your computer."
    case .maybe: "Not confirmed: your computer restarted, and it may already have it. Check above before you send it again."
    }
  }
}

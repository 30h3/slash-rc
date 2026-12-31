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
  /// Whose words these are, if somebody has sent on what a guest suggested: their user name.
  public private(set) var author: String?
  let session: String
  var epoch: String?
  let at: String // when it was written, as ISO 8601

  init(id: String = randomId(), session: String, epoch: String?, text: String, pictures: [Picture] = [], state: State = .sending, at: String = Date.now.stamp) {
    (self.id, self.session, self.epoch, self.text, self.pictures, self.state, self.at) = (id, session, epoch, text, pictures, state, at)
  }

  /// One without a state is from an older computer, at the end of a session: it still waited there.
  init(_ r: Record, session: String, epoch: String? = nil) {
    self.init(id: r.id, session: session, epoch: epoch, text: r.text, pictures: r.pictures, state: r.state.isEmpty ? .queued : State(rawValue: r.state) ?? .unknown, at: r.json["ts"].text ?? "")
    author = r.author
  }

  /// The same message, of which nobody knows whether the tool has it.
  private var perhaps: Message {
    var m = self
    m.state = .unknown
    return m
  }

  /// What goes back into the message box when a session closes: what this phone had written there and the conversation never showed, in the order
  /// in which it was on the screen. `word`: the event `gone`, the computer's word on that. `epoch`: of its record, as this phone heard last.
  /// `there`: what this phone knew that the computer had; `here`: what was only here, or on its way.
  static func left(_ word: JSON, in session: String, _ epoch: String? = nil, there: [Message] = [], here: [Message] = []) -> [Message] {
    func its(_ list: String) -> [Message] { word[list].list.compactMap(Record.init).map { Message($0, session: session) } }
    // The tool gets them as they were written, so where no time is said, one that it can have is older than one that still waited.
    let named = (its("maybe").map(\.perhaps) + its("left")).sorted { $0.at < $1.at }, own = there + here
    // What the computer had and doesn't name was in the conversation, or will be, or it says so later. But if it was started again since, it has
    // forgotten what it was handing over; an older one leaves some out; and a phone that was away hears nothing. Then there is only what this
    // phone knew last, and one that waited there can have gone on since.
    func isAccountedFor(_ m: Message) -> Bool { !word["maybe"].isNull && m.epoch == epoch }
    let others = there.filter { !isAccountedFor($0) }.map { $0.state == .queued ? $0.perhaps : $0 } + here.filter { $0.state != .accepted || !isAccountedFor($0) }
    return named.filter { m in !own.contains { $0.id == m.id } } + own.compactMap { m in (named + others).first { $0.id == m.id } }
  }

  /// Only the computer that took it can tell what became of it.
  var isOpen: Bool { [.sending, .accepted, .unsure].contains(state) }
  /// Whether the tool surely doesn't have it. Words go after their pictures.
  var isUntaken: Bool { [.held, .queued, .failed, .notsent].contains(state) || carried != nil }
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
    case .maybe: "Not confirmed: this session was reloaded, and \(tool.who) may already have it. Check above before you send it again."
    }
  }
}

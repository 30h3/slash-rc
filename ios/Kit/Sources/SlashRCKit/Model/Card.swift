import Foundation
import Observation

/// Something a session is waiting on: a permission prompt, a plan or questions.
///
/// It can be answered only while this phone is connected and up to date with the session, once, and never by itself: a choice that
/// got no answer from the computer isn't repeated. If some of it can't be shown here, it can only be allowed at the computer.
@MainActor
@Observable
public final class Card: Identifiable {
  public enum Kind: String, Sendable { case permission, plan, question }
  public enum Choice: Sendable { case allow, session, deny, leave, answer }

  /// The answer to one of its questions.
  public struct Answer: Sendable, Equatable {
    public internal(set) var picked: Set<Int> = [] // options, by their number
    public internal(set) var words = "" // something typed instead, or as well
    public internal(set) var pictures: [Picture] = [] // and what goes along with that
    var typed: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Whether there is something in one's own words, or pictures.
    public var isOwn: Bool { !typed.isEmpty || !pictures.isEmpty }
    public var isEmpty: Bool { picked.isEmpty && !isOwn }
  }

  /// What became of it.
  public struct Ending: Sendable, Equatable {
    public let words: String
    public let good: Bool // allowed or answered
    public let bad: Bool // denied or stopped
    let how: String
    let sure: Bool
  }

  static let settles = Duration.milliseconds(500) // after it appears or moves: a tap in that time was meant for what was there before
  static let stays = Duration.milliseconds(2200) // what became of it, before it goes

  public nonisolated let id: String
  public let kind: Kind
  /// What it asks, laid out.
  public let request: Request?
  public let title: Exact
  public let agentOnly: Bool // a refusal ends only the subagent that asks
  let tooLong: Int? // in KB, when it is too long to be shown here
  private let expires: Date?
  private let alone: Bool // the computer doesn't ask at the same time

  public private(set) var sending = false
  private var run = 0 // counts the choices: one that was given up while its pictures were on their way changes nothing any more
  /// How many of the pictures in its answers the computer has, while they are on their way.
  var carried: Int?
  /// Why it can't be answered this moment, or what went wrong.
  public private(set) var problem: String?
  public private(set) var ending: Ending?
  /// It has been where it is for a moment, so a tap was meant for it.
  public private(set) var settled = false
  /// It has been on the screen for a moment, so words in the message box are meant for it. That box doesn't move with it.
  private var noticed = false
  /// Which of its questions is on the screen, and the answers so far.
  public private(set) var page = 0
  public package(set) var answers: [Answer]

  let order: Int
  private let conversation: Conversation
  private var unsure: Conversation.Connection? // on which a choice got no answer
  /// This phone answered it.
  public private(set) var mine = false
  @ObservationIgnored private var onEnd: () -> Void = {}
  @ObservationIgnored private var settling: Task<Void, Never>?
  @ObservationIgnored private var noticing: Task<Void, Never>?
  @ObservationIgnored private var leaving: Task<Void, Never>?

  init(_ record: Record, request: Request?, in conversation: Conversation) {
    let d = record.json, who = conversation.tool.who, questions = request?.questions ?? []
    (id, order, self.request, self.conversation) = (record.id, record.order, request, conversation)
    kind = Kind(rawValue: d["ask"].text ?? "") ?? .permission
    title = switch kind {
    case .question: Exact("\(who) has \(questions.count > 1 ? "\(questions.count) questions" : "a question")")
    case .plan: Exact("Start on this plan?")
    case .permission: request?.title ?? Exact("Allow this?")
    }
    agentOnly = d["agentOnly"].bool == true
    tooLong = d["cut"].count(1 << 50).map { ($0 + 512) / 1024 }
    alone = d["alone"].bool == true
    expires = d["expires"].time
    answers = questions.map { _ in Answer() }
  }

  // MARK: What it says

  /// Who asks, as it is called in a sentence.
  public var who: String { conversation.tool.who }

  /// What deserves a second look before anybody allows this.
  public var warnings: [Exact] {
    var out: [Exact] = []
    if !isWhole {
      let (what, done) = kind == .question ? ("question", "answered") : ("request", "allowed")
      out.append(Exact("This \(what) \(tooLong.map { "is too long to show here (\($0) KB)" } ?? "can't be shown here"), so it can only be \(done) at the computer."))
    }
    guard let request else { return out }
    out += request.notes
    if kind == .plan, request.blocks.isEmpty { out.append(Exact("\(who) sent no plan with this request. Read its last reply before you decide.")) }
    for p in request.parameters where p.warns { out.append(p.text.plain == "yes" ? p.label : p.label + Exact(": ") + p.text) }
    if request.hidden > 0 {
      out.append(Exact(request.hidden == 1 ? "Has a character you couldn't see. It is marked by number, like " : "Has \(request.hidden) characters you couldn't see. They are marked by number, like ") + Exact([.init(kind: .mark, text: "U+200B", label: "")]) + Exact("."))
    }
    if request.odd > 0 { out.append(Exact("Has \(request.odd == 1 ? "a character that can pass for another one" : "\(request.odd) characters that can pass for others"), marked in the text.")) }
    return out
  }

  /// Whether this phone is connected, and who else can answer.
  public func status(at now: Date = .now) -> String {
    if sending { return carried.map { Words.onTheWay($0, of: answers.reduce(0) { $0 + $1.pictures.count }) } ?? "Sending your choice…" }
    guard conversation.ready else {
      return "\(conversation.computer.live ? "This phone is catching up." : "This phone isn't connected.") \(alone ? "The computer asks this once somebody uses it." : "The computer is still asking.")"
    }
    guard kind != .question || isWhole else { return "Connected to \(conversation.computer.name)." } // nobody can answer that here
    let left = expires.map { max(0, Int($0.timeIntervalSince(now))) }
    let soon = left.map { $0 < 5 * 60 ? " You can answer here for another \($0 / 60):\($0 % 60 < 10 ? "0" : "")\($0 % 60)." : "" } ?? ""
    return "Connected to \(conversation.computer.name). \(alone ? "It asks there once somebody uses it." : "It asks there too: the first answer counts.")\(soon)"
  }
  public var isConnected: Bool { conversation.ready }

  /// What the message box is for while this is open: its hint, and what sending does.
  public struct Box: Sendable, Equatable {
    public enum Purpose: Sendable { case deny, answer, none } // deny it and say what to do instead, answer it, or words are no answer
    public let purpose: Purpose
    public let hint: String
    public let line: String
    var takesPictures = true
  }

  public var box: Box {
    let instead = "Tell \(who) what to do instead"
    switch kind {
    case .plan: return Box(purpose: .deny, hint: instead, line: "Sending this turns the plan down and tells \(who) this.")
    case .permission: return Box(purpose: .deny, hint: instead, line: "Sending this denies the \(agentOnly ? "subagent's " : "")request and tells \(who) this.")
    case .question:
      guard isWhole else { return Box(purpose: .none, hint: "Answer at the computer", line: "This question can't be answered here. \(who) waits for an answer at the computer.") }
      let q = questions[page]
      if q.secret { return Box(purpose: .none, hint: "Answer above", line: "Answer above, where nobody can read what you type.") }
      if !q.typed { return Box(purpose: .none, hint: "Choose above", line: "This question takes only the answers above.") }
      let one = answers[page].picked.first
      return Box(
        purpose: .answer, hint: q.options.isEmpty ? "Type your answer" : "Or answer in your own words",
        line: "Sending this answers the question\(one == nil ? " above" : q.many ? ", together with what you chose" : ", instead of “\(q.options[one!].label.plain.prefix(60))”").", takesPictures: q.takesPictures)
    }
  }

  // MARK: Whether it can be answered

  /// It has appeared on the screen (`anew`), or its buttons have moved there. A moment later they count.
  public func settle(anew: Bool = false) {
    guard ending == nil else { return }
    settled = false
    settling?.cancel()
    settling = Task { [weak self] in if await elapsed(Self.settles) { self?.settled = true } }
    guard anew else { return }
    noticed = false
    noticing?.cancel()
    noticing = Task { [weak self] in if await elapsed(Self.settles) { self?.noticed = true } }
  }

  /// Somebody who was about to send words has been told of it, and said that they are for this.
  func told() {
    noticing?.cancel()
    noticed = true
  }

  /// For whoever plays this without a screen.
  package func settleNow() {
    settling?.cancel()
    noticing?.cancel()
    (settled, noticed) = (true, true)
  }

  /// Whether there is something to choose: this phone is connected, and no choice is on its way.
  public var isFree: Bool { conversation.ready && !sending && ending == nil && unsure == nil }
  /// Whether a tap on a choice would count now, and whether words from the message box would.
  package var canChoose: Bool { settled && isFree }
  var canTell: Bool { noticed && isFree }
  /// Whether what somebody begins to write now is about this. While a choice of theirs is on its way, it is about what comes after that.
  var isWanted: Bool { noticed && !sending }
  /// A choice got no answer, so it isn't clear whether it counted.
  var isUnsure: Bool { unsure != nil && ending == nil }
  /// Whether it can be allowed or answered from here at all: not if some of it can't be shown.
  public var isWhole: Bool { request?.isUnshown == false && tooLong == nil }
  /// Whether it has a button of its own to stop the turn. Deny does that, but a question has no Deny, and of what a subagent asks it ends only
  /// that one. Those can go on after the turn, and nobody stops them from here.
  public var hasStop: Bool { agentOnly ? conversation.hasTurn : kind == .question }
  /// Whether it can be allowed for the rest of the session, too.
  public var hasRule: Bool { isWhole && kind == .permission && request?.rule.isEmpty == false }

  /// Whether a button for it can be tapped. In the moment before a tap counts it looks as it always does.
  public func can(_ choice: Choice) -> Bool { isFree && offers(choice) }

  private func offers(_ choice: Choice) -> Bool {
    switch choice {
    case .leave: true
    case .deny: kind != .question
    case .allow: kind != .question && isWhole
    case .session: hasRule
    case .answer: kind == .question && isWhole && !answers.contains { $0.isEmpty }
    }
  }

  /// Sends a choice, once. Returns what became of it, "closed" if the session is, or nil if it didn't count. `typed`: it comes from the message box.
  @discardableResult
  public func choose(_ choice: Choice, typed: Bool = false) async -> String? {
    guard typed ? canTell : canChoose, offers(choice) else { return nil }
    sending = true
    problem = nil
    onEnd = {} // what was to be said about the last one
    run += 1
    let now = run, connection = conversation.connection
    do {
      let how = try await conversation.answer(self, choice) { self.run == now }
      sending = false
      end(how, mine: true)
      return how
    } catch {
      guard run == now else { return nil }
      (sending, carried) = (false, nil)
      if !conversation.shows(self) { giveBack() }
      if error is CancellationError { return nil } // it was over before its pictures were there
      let e = error as? LinkError ?? LinkError(message: "Something went wrong. Choose again.")
      switch e.code {
      case "gone" where e.isClosed: return "closed" // nobody has answered it. The word that all of it is over comes in a moment
      case "resolved": end(e.data["how"].text ?? "computer")
      case "gone": end("computer")
      case "expired": end("expired")
      default:
        unsure = e.unsure ? connection : nil
        problem = e.unsure ? "No answer from your computer, so it isn't clear whether your choice arrived. This phone is checking." : e.message
        if conversation.shows(self) { conversation.showCards() } // it may have gone on over the other way, and heard from there already
      }
      return nil
    }
  }

  /// Stops the session, and with it what it asks. Until the computer has said that this is over nothing else can be chosen, and words can't
  /// go: they would still be an answer.
  public func stop() async {
    guard canChoose else { return }
    sending = true
    if await conversation.stop() { try? await Task.sleep(for: Self.stays) }
    sending = false
  }

  // MARK: Questions, one at a time

  public var questions: [Request.Question] { request?.questions ?? [] }

  public func turn(to page: Int) {
    self.page = page
    settle()
  }

  /// Whether its answers can still be changed. Not once they are on their way, or the screen would say something else than the computer has.
  public var isOpenToChange: Bool { !sending || carried != nil }

  /// The same for whoever changes them. If only their pictures are on their way, that ends, and nothing goes until somebody sends it again.
  private func changes() -> Bool {
    guard isOpenToChange else { return false }
    if sending { (sending, carried, run) = (false, nil, run + 1) }
    return true
  }

  /// Takes an option, or gives it back. Where one answer is wanted, it takes the place of what was chosen or typed.
  public func pick(_ option: Int) {
    guard answers[page] != Answer(picked: [option]) || questions[page].many, changes() else { return }
    if questions[page].many { answers[page].picked.formSymmetricDifference([option]) } else { answers[page] = Answer(picked: [option]) }
  }

  /// One's own words, and pictures with them, which take the place of what was chosen where one answer is wanted.
  public func write(_ words: String, _ pictures: [Picture] = []) {
    guard changes() else { return }
    (answers[page].words, answers[page].pictures) = (words, pictures)
    if answers[page].isOwn, !questions[page].many { answers[page].picked = [] }
  }

  /// Takes them back into the message box, to be changed.
  public func rewrite() {
    guard changes() else { return }
    conversation.computer.giveBack(answers[page].words, answers[page].pictures, to: conversation.id, about: id)
    write("")
  }

  /// Another session comes on the screen. An answer in one's own words that hasn't gone waits in the message box. One that is on its way comes
  /// back only if it doesn't get there.
  func leave() { if changes() { giveBack() } }

  /// All that was answered in one's own words and didn't get to the computer goes back there. What nobody should read doesn't.
  @discardableResult
  func giveBack() -> Bool {
    let own = zip(questions, answers).filter { !$0.secret && $1.isOwn }.map(\.1)
    for i in answers.indices { (answers[i].words, answers[i].pictures) = ("", []) }
    if !own.isEmpty { conversation.computer.giveBack(own.map(\.words).filter { !$0.isEmpty }.joined(separator: "\n\n"), own.flatMap(\.pictures), to: conversation.id, about: id) }
    return !own.isEmpty
  }

  /// What is in the message box answers the question on the screen. With the last one, everything goes.
  func say(_ words: String, _ pictures: [Picture]) async {
    write(words, pictures)
    if let next = page < answers.count - 1 ? page + 1 : answers.firstIndex(where: \.isEmpty) { return turn(to: next) }
    await choose(.answer, typed: true)
  }

  // MARK: What became of it

  /// Once it is over. Until then it isn't clear whether this phone's choice counted.
  func atEnd(_ what: @escaping () -> Void) { onEnd = what }

  /// The computer's own word on this prompt.
  func heard(_ record: Record) {
    if record.state != "open" {
      let by = record.json["by"]
      end(record.json["how"].text ?? "", mine: ending != nil ? mine : conversation.computer.isMine(record), by: by["name"].text, app: by["app"].text, after: record.json["after"].count(30 * 86400), sure: record.json["sure"].bool ?? true)
    } else if let was = unsure, conversation.ready, conversation.connection != was {
      // Still open on a new connection: the choice never arrived, and the computer won't take it any more. Of the one before it that doesn't hold if
      // that was the other way there: until that has ended at the computer too, what was sent over it counts.
      unsure = nil
      problem = conversation.connection.way == was.way ? "Your choice didn't reach the computer. Choose again." : "Your choice hasn't reached the computer yet. Choose again: whichever arrives first counts."
    }
  }

  /// Shows what became of it, then goes. `after`: how many seconds the tool had waited for an answer that didn't come.
  func end(_ how: String, mine: Bool = false, by: String? = nil, app: String? = nil, after: Int? = nil, sure: Bool = true) {
    if let ending, ending.how == how, ending.sure == sure { return }
    let corrected = ending != nil && ending?.how != how, late = ". Your answer came too late"
    let isLate = corrected && self.mine && ending?.how != "left"
    self.mine = mine || self.mine
    let words = if how == "timeout" { "\(Words.outcome(how)). \(Words.wentOn(conversation.tool.who, after: after))\(isLate ? late : "")" }
      else if corrected { "\(Words.outcome(how, by: by, app: app))\(how == "expired" ? late : ", before your answer arrived")" }
      else { Words.outcome(how, by: self.mine ? nil : by, app: self.mine ? nil : app) }
    ending = Ending(words: words, good: how.hasPrefix("allowed") || how.hasPrefix("answered"), bad: how.hasPrefix("denied") || how.hasPrefix("stopped"), how: how, sure: sure)
    onEnd()
    onEnd = {}
    let isMyAnswer = self.mine && (how == "answered" || how == "left")
    if !isMyAnswer, giveBack(), !(self.mine && how == "stopped") {
      conversation.computer.say(Toast(title: "Your answer wasn't sent", text: "The question had been answered already. What you wrote is in the message box.", isError: true))
    }
    leaving?.cancel()
    let stays: Duration = corrected || how == "timeout" ? .seconds(6) : conversation.waiting.isEmpty ? Self.stays : .milliseconds(1200)
    leaving = Task { [weak self] in
      guard await elapsed(stays), let self else { return }
      conversation.leave(self)
    }
  }
}

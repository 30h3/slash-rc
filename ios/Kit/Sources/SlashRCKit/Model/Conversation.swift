import Foundation
import Observation

/// The session on screen: what was said and done, what waits to be sent, and what waits for an answer.
@MainActor
@Observable
public final class Conversation: Identifiable {
  public enum Item: Identifiable, Sendable, Equatable {
    case said(Record) // a reply, a message, a note or the end of a turn
    case steps([Record]) // calls of tools, one after another
    case message(Message)
    case order(Order) // another model, or a command, from a phone
    case suggestion(Suggestion) // a guest's own
    case asked(Record) // for a guest: that something was asked, and not what

    public var id: String {
      switch self {
      case .said(let r): r.id
      case .steps(let calls): "steps-\(calls[0].id)"
      case .message(let m): m.id
      case .order(let o): "order-\(o.id)"
      case .suggestion(let s): "suggestion-\(s.id)"
      case .asked(let r): r.id
      }
    }
  }

  public nonisolated let id: String
  public private(set) var items: [Item] = []
  /// Everything the session waits on, longest first, and for a moment what became of it.
  public private(set) var cards: [Card] = []
  /// The one that is open. The others stand below it in a line each.
  public private(set) var current: Card?
  /// This phone's copy is up to date on the connection that is open now.
  package internal(set) var synced = false
  package internal(set) var copy: SessionCopy
  /// What there is to choose from here, once somebody has asked for it (Orders.swift).
  public internal(set) var menu: SessionMenu?
  /// The latest turn was stopped, here or there: the session waits to be told what to do instead.
  public private(set) var stopped = false
  private var isRunning = false // a step
  private var isResting = false // the last thing is the end of a turn, and subagents go on

  /// The computer, over the way that it is open now. If that one is gone, this goes on over the other one: see `goOn`.
  public internal(set) var computer: Computer
  @ObservationIgnored private let tray = Tray()
  @ObservationIgnored private var fetched: [String: URL] = [:] // what lies in it, by its id
  @ObservationIgnored private var making: [Record] = [] // prompts whose cards are being worked out
  @ObservationIgnored private var maker: Task<Void, Never>?

  init(_ id: String, on computer: Computer) {
    (self.id, self.computer) = (id, computer)
    copy = SessionCopy(sid: id)
  }

  /// What the computer's list says of it; nil once it isn't shared any more.
  public var session: Session? { computer.sessions.first { $0.id == id } }
  public var tool: Tool { session?.tool ?? Tool() }
  public var loaded: Bool { copy.epoch != nil }
  /// The tool's latest words, or what it has sent. What its model thinks isn't among them: that is no answer to anybody.
  public var latest: String {
    for case .said(let record) in items.reversed() {
      if record.kind == .shown { return record.shown.spoken }
      if record.kind == .assistant, !record.isThought { return record.text }
    }
    return ""
  }
  /// Connected and up to date, so that what a person decides is about what they see.
  public var ready: Bool { computer.live && synced }
  /// A turn runs, and not only subagents that go on after one.
  private var isTurn: Bool { !isResting || session?.began != nil }
  /// The same for what has to stay where nobody can tell: an older computer doesn't say whether one runs.
  var hasTurn: Bool { isTurn || session?.tellsTurns == false }
  /// What the session is at, unless it waits for an answer.
  public var live: Live? {
    guard ready, let session, session.state == .working, waiting.isEmpty else { return nil }
    return Live(isTurn: isTurn, isRunning: isRunning, subagents: session.subagents, began: session.began)
  }
  public var hasEarlier: Bool { copy.older == .more }
  /// Earlier conversation is on the computer only.
  public var startsLater: Bool { copy.older == .computer }
  /// A connection, of either way to the computer.
  struct Connection: Equatable { let way: String, round: Int }
  var connection: Connection { Connection(way: computer.id, round: computer.round) }

  /// Works out what is on screen after something changed.
  func show() {
    let records = copy.inOrder
    var out: [Item] = []
    for r in records {
      switch r.kind {
      case .tool:
        if case .steps(let calls) = out.last { out[out.count - 1] = .steps(calls + [r]) } else { out.append(.steps([r])) }
      case .msg: out.append(.message(Message(r, session: id)))
      case .assistant, .user, .turn, .note, .shown: out.append(.said(r))
      case .ask, nil: break
      }
    }
    items = out + computer.outbox.filter { $0.session == id && copy.records[$0.id] == nil }.map(Item.message)
    let last = records.last { ![.msg, .note, .ask, nil].contains($0.kind) }
    stopped = last?.kind == .turn && last?.interrupted == true
    isRunning = records.contains { $0.kind == .tool && $0.sign == .running }
    isResting = records.last { ![.msg, .ask, nil].contains($0.kind) }?.isRest == true
    showCards(records.filter { $0.kind == .ask })
  }

  func showCards() { showCards(copy.inOrder.filter { $0.kind == .ask }) }

  private func showCards(_ asks: [Record]) {
    if isGuest { return } // nothing here is theirs to answer
    for r in asks {
      if let card = cards.first(where: { $0.id == r.id }) { card.heard(r) } else if r.state == "open", !making.contains(where: { $0.id == r.id }) { // if not, it was over before this phone saw it
        making.append(r)
        if maker == nil { maker = Task { await make() } }
      }
    }
    for card in waiting where !asks.contains(where: { $0.id == card.id }) { card.end("computer") }
    arrange()
  }

  /// All that wait come on the screen at once, so that none moves for the next one while somebody reads it.
  private func make() async {
    var made: [Card] = []
    while let ask = making.first(where: { ask in !made.contains { $0.id == ask.id } }) {
      let request = try? await Reader.shared.request(ask, tool: tool, session: session?.title ?? "this session")
      guard !Task.isCancelled else { return }
      made.append(Card(ask, request: request, in: self))
    }
    (making, maker) = ([], nil)
    // Some may be over by now, or another session on screen.
    guard computer.conversation === self else { return }
    cards = (cards + made.filter { copy.records[$0.id]?.state == "open" }).sorted { $0.order < $1.order }
    arrange()
  }

  var waiting: [Card] { cards.filter { $0.ending == nil } }
  /// The request that is open, unless it has been answered.
  public var open: Card? { current?.ending == nil ? current : nil }
  public var others: [Card] { waiting.filter { $0 !== current } }

  /// Opens another request in place of the one that is open.
  public func turn(to card: Card) {
    current = card
    arrange()
  }

  /// The one that has waited longest is open, unless the person chose another. One that is over makes room if it isn't on the screen.
  private func arrange() {
    cards.removeAll { $0.ending != nil && $0 !== current }
    if current == nil || !cards.contains(where: { $0 === current }) { current = cards.first }
  }

  func leave(_ card: Card) {
    cards.removeAll { $0 === card }
    arrange()
  }

  /// Another session comes on screen.
  func close() {
    (synced, doubt) = (false, nil)
    for card in waiting { card.leave() }
  }

  func shows(_ card: Card) -> Bool { computer.conversation === self && cards.contains { $0 === card } }

  /// It comes on screen, again or for the first time.
  func reopen() {
    forget()
    show()
  }

  /// Its cards hold on to it, so they go before it does.
  func forget() {
    maker?.cancel()
    (cards, current, making, maker) = ([], nil, [], nil)
  }

  /// The pictures in it go first. It counts on the connection it was given on, so if that is lost meanwhile, or this phone sleeps, it doesn't go.
  /// `stands`: nobody has changed it.
  func answer(_ card: Card, _ choice: Card.Choice, stands: () -> Bool) async throws -> String {
    let epoch = copy.epoch, given = ContinuousClock.now
    let body: JSON = switch choice {
    case .allow: ["decision": "allow"]
    case .session: ["decision": "session"]
    case .deny: ["decision": "deny"]
    case .leave: ["decision": "leave"]
    case .answer: ["choices": .list(card.answers.map { a in
      let choice: JSON = ["picked": .list(a.picked.sorted().map { JSON($0) }), "other": .text(a.typed)]
      return a.pictures.isEmpty ? choice : choice.with("pictures", .list(a.pictures.map { .text($0.id) }))
    })]
    }
    if choice == .answer {
      do {
        try await computer.carry(card.answers.flatMap(\.pictures), to: id, epoch: epoch) { n in
          guard card.ending == nil, stands() else { throw CancellationError() }
          guard computer.isSteady(since: given) else { throw LinkError.unwanted }
          card.carried = n
        }
      } catch let e as LinkError where e.unsure { throw LinkError(message: "Not sent: the pictures didn't reach your computer. Try again.") }
    }
    return try await computer.decisive("POST", "/api/pending/\(card.id)", body.with("sid", .text(id)).with("epoch", JSON(epoch)))["how"].text ?? ""
  }

  // MARK: What the person asks for

  /// Asks for something to read. That can be asked again: if this goes on over the other way meanwhile, or is about to, it comes from there.
  private func read(_ what: String, _ body: () -> JSON) async throws -> JSON {
    while true {
      let way = computer
      do { return try await way.link.request("GET", "/api/sessions/\(id)/\(what)", body()) } catch {
        while way === computer, !way.live, way.other(with: id) != nil, await elapsed(.milliseconds(100)) {}
        if way === computer { throw error }
      }
    }
  }

  public func loadEarlier() async {
    do {
      prepend(try await read("items") { ["epoch": JSON(copy.epoch), "before": copy.first.map { JSON($0) } ?? .null] })
    } catch { computer.say("Couldn't load earlier messages", error) }
  }

  package func prepend(_ page: JSON) {
    copy.prepend(page)
    show()
  }

  /// All of what a tool gave back, or nil if that didn't work.
  public func output(of call: Record) async -> String? {
    do {
      let text = try await read("output") { ["id": .text(call.id)] }["output"].text ?? ""
      return text.isEmpty ? "No output." : text
    } catch {
      computer.say("Couldn't load the output", error)
      return nil
    }
  }

  /// What is typed and not sent. It is about what was open when somebody began to write it, or began to write in place of all of it.
  public var draft: String {
    get { computer.drafts[id]?.words ?? "" }
    set {
      let was = draft
      guard newValue != was else { return }
      // Somebody who marks all of it and types leaves one letter. A phone that corrects or dictates replaces all of it too, by words: iOS 27
      // makes “Use the” of “Teh”. That isn't begun anew, or these words would be for a request that has just come up.
      let one = newValue.count == 1 ? newValue.lowercased() : nil
      let isBegun = was.isEmpty || (one != nil && one != was.first?.lowercased() && one != was.last?.lowercased())
      if isBegun { computer.drafts[id, default: Draft()].begunFor = [subject] }
      computer.drafts[id]!.words = newValue
      if computer.drafts[id]!.isEmpty { computer.drafts[id] = nil }
    }
  }

  /// What somebody who begins to write now, or goes to choose a picture, has seen last: the request that is open, or "".
  public var subject: String { open.flatMap { $0.isWanted ? $0.id : nil } ?? "" }

  /// The pictures that go along with it, in the order in which they were chosen. One without anything to show is being made ready.
  public var pictures: [Picture] { computer.drafts[id]?.pictures ?? [] }
  /// Whether pictures can go along with what is written now. Where words are no answer, or secret ones, there is no place for them.
  public var takesPictures: Bool { !isGuest && noPictures == nil && !isDeaf }
  /// Why none can go along with what is written now.
  private var noPictures: String? { neverPictures ?? open.flatMap { $0.box.purpose == .none ? $0.box.line : $0.box.takesPictures ? nil : "This question takes no pictures." } }
  /// The same, if none can go to this session at all.
  private var neverPictures: String? {
    if computer.limits == nil { return "slash-rc on your computer is too old to take pictures. Update it there first." }
    return session?.looks == true ? nil : "This \(tool.app) can't take pictures from a phone."
  }
  /// How many more can, with those in answers to the same request. Less than none if a message that came back brought some along.
  public var spare: Int { (computer.limits?.most ?? 0) - pictures.count - (open?.answers.reduce(0) { $0 + $1.pictures.count } ?? 0) }

  /// Adds pictures, as files that are still to be fetched. `about`: what somebody had seen when they went to choose them, or nil if they had them
  /// at hand. A request can come up behind the screens for that, and these aren't for it. If it takes none, they wait in the box, which says so.
  public func add(_ files: [@Sendable () async throws -> Data], about: String? = nil) {
    if let why = about == nil ? noPictures : neverPictures { return computer.say(Toast(title: "Couldn't add a picture", text: why, isError: true)) }
    let new = files.prefix(max(0, spare)).map { (picture: Picture(), file: $0) }
    if new.count < files.count, let most = computer.limits?.most {
      computer.say(Toast(title: "No more than \(most) pictures", text: "That is as many as go together. Send the others after them.", isError: true))
    }
    guard !new.isEmpty else { return }
    computer.drafts[id, default: Draft()].pictures += new.map(\.picture)
    for (picture, file) in new {
      computer.drafts[id]!.chosenFor[picture.id] = about ?? subject
      computer.make(picture, from: file, for: id)
    }
  }

  /// What the box waits for, for when that takes longer than a moment: a photo can be in iCloud only, and until it is here nothing can be sent.
  public var awaits: String? {
    let all = pictures.count, some = pictures.count { $0.whole == nil }
    if some == 0 { return nil }
    return all == 1 ? "Still getting the picture. You can send it once it's here." : "Still getting \(some) of \(all) pictures. You can send them once they're here."
  }

  public func takeOut(_ picture: Picture) { computer.takeOut(picture, of: id) }

  /// What this phone has of one that is in the conversation.
  public func known(_ picture: Picture) -> Picture { computer.album[picture.id].map { picture.with($0) } ?? picture }

  /// A file that was opened here before: it needn't come again.
  public func fetched(_ file: SentFile) -> URL? { fetched[file.id] }

  /// Brings one here, for the system's own screens and for other apps. `told`: how many bytes of it there are so far.
  public func fetch(_ file: SentFile, _ told: (Int) -> Void) async throws -> URL {
    let place = try await fetch(file, into: tray, told)
    fetched[file.id] = place
    return place
  }

  /// A picture as a file, to pass it on. All of it has to be here.
  public func file(of picture: Picture) throws -> URL {
    if let place = fetched[picture.id] { return place }
    let place = try tray.keep(picture.whole ?? Data(), as: picture.name.isEmpty ? "Picture" : picture.name, type: picture.type)
    fetched[picture.id] = place
    return place
  }

  /// The tool takes no messages from a phone. An answer doesn't go the way that messages go. And nothing gets to a session that is closed.
  public var isDeaf: Bool { isGuest ? session?.shared?.suggests != true : session?.isClosed == true || (session?.listens == false && open?.box.purpose != .answer) }
  public var hint: String { isGuest ? "Suggest something to \(session?.shared?.owner ?? "")" : (isDeaf ? nil : open?.box.hint) ?? (session?.state == .idle && stopped ? "What should \(tool.who) do instead?" : "Message \(tool.who)") }
  public var canSend: Bool {
    if isGuest { return ready && !isBlank && noSuggesting == nil }
    guard ready, !isWaiting, !isDeaf, !isBlank, pictures.isEmpty || (noPictures == nil && spare >= 0), pictures.allSatisfy({ $0.whole != nil }) else { return false }
    return open.map { $0.box.purpose != .none && $0.canTell } ?? true
  }
  /// Words of theirs wait until a request is denied, or to be sent again. What is written next doesn't overtake them, also if that request is over
  /// for everybody else.
  private var isWaiting: Bool { computer.outbox.contains { $0.session == id && $0.state == .held } || computer.again.contains { $0.session == id } }
  /// What is in the box, to see whether somebody changes that.
  var written: [String] { [draft] + pictures.map(\.id) }
  /// Nothing is in the box, neither words nor a picture.
  public var isBlank: Bool { draft.allSatisfy(\.isWhitespace) && pictures.isEmpty }
  /// What sending does, for the button that has only a sign.
  public var sends: String {
    if isGuest { return "Suggest" }
    return switch open?.box.purpose {
    case .deny: "Deny and send"
    case .answer: "Send answer"
    default: "Send"
    }
  }
  /// The box to write in has one button. It sends what is written there; while nothing is, it stops the turn that runs. While a request is
  /// open it only sends: what stops the turn is with that. And nobody stops subagents that go on after a turn from here.
  public var stops: Bool { !isGuest && session?.isBusy == true && isTurn && open == nil && (isBlank || isDeaf) }

  /// The line above the message box: what becomes of what is written there.
  public var note: String? {
    guard ready, let session else { return nil }
    if isGuest { return noSuggesting }
    if session.isClosed { return "This session is closed: nothing can be sent to it." }
    if isDeaf, !session.deaf.isEmpty { return session.deaf } // the computer knows why
    if isDeaf { return "This \(tool.app) can't take messages from a phone\(tool.id == "claude" ? ": that needs version 2.1.224 or later" : ""). You can follow it and answer its prompts." }
    if !pictures.isEmpty {
      if let noPictures { return noPictures }
      if spare < 0, let most = computer.limits?.most { return "\(most) pictures at most can go together. Take some out, and send them after these." }
    }
    if let open { return isBlank || open.sending ? nil : open.box.line } // while an answer is on its way, this is about what comes after that
    return session.reachable ? nil : "The session isn't reachable right now: its terminal may be closed or still starting. Messages you send wait until it is."
  }

  /// What is in the message box, or some of it, was meant for another request, or for none, and by now sending it does something else.
  public struct Doubt: Sendable, Equatable {
    public let title: String
    /// What is open now: the question it puts, and about what.
    public let now: (title: Exact, gist: Exact)?
    public let line: String // what sending does
    public let button: String
    let about: String
    public static func == (a: Doubt, b: Doubt) -> Bool { a.about == b.about && a.title == b.title }
  }

  /// To be asked before anything is sent.
  public private(set) var doubt: Doubt?

  private func doubted(_ about: String) -> Doubt {
    guard let open else { return Doubt(title: "That has been answered already", now: nil, line: "Send this to \(tool.who) as a message?", button: "Send", about: "") }
    let what = open.kind == .question ? "question" : "request"
    return Doubt(title: about.isEmpty ? "A \(what) came up" : "Another \(what) is open now", now: (open.title, open.request?.gist.short(60) ?? Exact("")), line: open.box.line, button: sends, about: open.id)
  }

  /// Sends what is in the message box: to the session, as the answer to the question that is open, or, while a request is open, as
  /// what to do instead. `all the same`: they have been asked, and want it. If something else is open by then, they are asked again.
  public func send(allTheSame doubt: Doubt? = nil) async {
    self.doubt = nil
    guard canSend || doubt != nil, let draft = computer.drafts[id] else { return }
    let text = draft.words.trimmingCharacters(in: .whitespacesAndNewlines)
    if isGuest {
      computer.drafts[id] = nil
      _ = await computer.suggest(text, to: id, epoch: copy.epoch)
      return
    }
    if open?.box.purpose == .deny, Words.isVerdict(text) {
      return computer.say(Toast(title: "Nothing was sent", text: "A yes or no in words doesn't count here. Use the buttons, or write what \(tool.who) should do instead."))
    }
    if let doubt { computer.drafts[id]!.settle(for: doubt.about) }
    if let other = computer.drafts[id]!.stray(from: open?.id ?? "") {
      if open?.box.purpose != Card.Box.Purpose.none { self.doubt = doubted(other) } // else no words are an answer to it, as the line above the box says
      return
    }
    if doubt != nil { open?.told() }
    guard canSend else { return }
    if let open, open.box.purpose == .deny { return await instead(text, draft.pictures, of: open) }
    computer.drafts[id] = nil
    if let open { await open.say(text, draft.pictures) } else { computer.deliver(text, draft.pictures, to: id, epoch: copy.epoch) }
  }

  public func cancel() { doubt = nil }

  /// The request is denied first, and the words go once the computer has confirmed that. If it doesn't, or the request was answered elsewhere,
  /// they are in the box again: they were meant for this request, and may not fit any more.
  private func instead(_ text: String, _ pictures: [Picture], of card: Card) async {
    let written = ContinuousClock.now, message = computer.hold(text, pictures, for: id, epoch: copy.epoch, about: card.id)
    func stays() { computer.say(Toast(title: "Your message wasn't sent", text: "The request had been answered already. The message is still in the box.", isError: true)) }
    computer.drafts[id] = nil // what comes into the box meanwhile isn't part of it: a message that didn't get there, or what they write next
    let how = await card.choose(.deny, typed: true)
    if how == "denied" { return computer.go(message, written: written) }
    if how == "closed" { return computer.mark(message.id, .notsent) } // the word of that puts them into the box again, below what was written before
    guard computer.forget(message.id) else { return } // they have them back already: somebody wanted that, or the session is closed
    computer.giveBack(text, pictures, to: id, about: card.id)
    show()
    if card.ending != nil { stays() } else if card.isUnsure { card.atEnd(stays) } // maybe it was denied, but the words won't go by themselves
  }

  /// It is to be sent again, and the computer hasn't let go of it yet.
  public func goesAgain(_ message: Message) -> Bool { computer.again.contains { $0.id == message.id } }

  /// Sends a message that didn't make it again, as a new one.
  public func sendAgain(_ message: Message) async {
    guard ready else { return computer.say(Toast(title: "Not connected", text: "Send it again once this phone is connected.", isError: true)) }
    guard !goesAgain(message) else { return }
    let written = ContinuousClock.now
    computer.again.append(message)
    defer { computer.again.removeAll { $0.id == message.id } }
    guard await remove(message, again: true), goesAgain(message) else { return }
    // If that one may have arrived, it has its pictures, and these are others. Those that this phone has no copy of any more are still the same.
    let isOver = [.unknown, .maybe].contains(message.state), pictures = message.pictures.map { computer.copy($0) ?? $0 }
    computer.deliver(message.text, isOver ? pictures.map { $0.whole == nil ? $0 : $0.again } : pictures, to: id, epoch: copy.epoch, written: written)
  }

  /// Takes back a message that still waits, or clears one that didn't make it. One whose pictures were still on their way is in the box again.
  public func discard(_ message: Message) async {
    let isEarly = computer.outbox.first { $0.id == message.id }?.carried != nil
    guard isEarly == (message.carried != nil) else { return } // it has just gone out
    if await remove(message, again: false), isEarly { computer.giveBack(message.text, message.pictures, to: id) }
  }

  private func remove(_ message: Message, again: Bool) async -> Bool {
    defer { show() }
    computer.takeBack(message.id)
    if computer.forget(message.id), copy.records[message.id] == nil { return true }
    do {
      _ = try await computer.decisive("POST", "/api/sessions/\(id)/unsend", ["id": .text(message.id), "epoch": JSON(copy.epoch)])
      return true
    } catch {
      let e = error as? LinkError, isClosed = e?.isClosed == true
      // The session can be what is gone, and the word of that brings the words back into the box. At home it can come a moment after this answer, in
      // which an older computer doesn't say what is gone.
      if again, e?.code == "gone", !isClosed { _ = await elapsed(.milliseconds(300)) }
      if again, isClosed || !goesAgain(message) { return false }
      if again, e?.unsure == true { computer.rescue(message) }
      if e?.code != "gone" { computer.say("Couldn't do that", error) } else if again {
        computer.say(Toast(title: "Not sent again", text: "Your computer doesn't have it waiting any more: it arrived, or another phone took care of it."))
      }
      return false
    }
  }

  /// Returns whether there was something to stop.
  @discardableResult
  public func stop() async -> Bool { await computer.stop(self) }

  /// Every phone stops seeing the session; it goes on at the computer.
  public func stopSharing() async {
    do {
      guard try await computer.post("off", [:], to: id, epoch: copy.epoch)["unwritten"].bool == true else { return }
      computer.say(Toast(title: "Your computer couldn't write that down", text: "The session is off. It would be on again after a restart of slash-rc. Is the disk full?", isError: true))
    } catch { computer.say("Couldn't turn it off", error) }
  }
}

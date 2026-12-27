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

    public var id: String {
      switch self {
      case .said(let r): r.id
      case .steps(let calls): "steps-\(calls[0].id)"
      case .message(let m): m.id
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
  /// The latest turn was stopped, here or there: the session waits to be told what to do instead.
  public private(set) var stopped = false

  public let computer: Computer
  @ObservationIgnored private var making: [Record] = [] // prompts whose cards are being worked out, one after another

  init(_ id: String, on computer: Computer) {
    (self.id, self.computer) = (id, computer)
    copy = SessionCopy(sid: id)
  }

  /// What the computer's list says of it; nil once it isn't shared any more.
  public var session: Session? { computer.sessions.first { $0.id == id } }
  public var tool: Tool { session?.tool ?? Tool() }
  public var loaded: Bool { copy.epoch != nil }
  /// Connected and up to date, so that what a person decides is about what they see.
  public var ready: Bool { computer.live && synced }
  public var hasEarlier: Bool { copy.older == .more }
  /// Earlier conversation is on the computer only.
  public var startsLater: Bool { copy.older == .computer }
  var round: Int { computer.round }

  /// Works out what is on screen after something changed.
  func show() {
    let records = copy.inOrder
    var out: [Item] = []
    for r in records {
      switch r.kind {
      case .tool:
        if case .steps(let calls) = out.last { out[out.count - 1] = .steps(calls + [r]) } else { out.append(.steps([r])) }
      case .msg: out.append(.message(Message(r, session: id)))
      case .assistant, .user, .turn, .note: out.append(.said(r))
      case .ask, nil: break
      }
    }
    items = out + computer.outbox.filter { $0.session == id }.map(Item.message)
    let last = records.last { ![.msg, .note, .ask, nil].contains($0.kind) }
    stopped = last?.kind == .turn && last?.interrupted == true
    showCards(records.filter { $0.kind == .ask })
  }

  func showCards() { showCards(copy.inOrder.filter { $0.kind == .ask }) }

  private func showCards(_ asks: [Record]) {
    for r in asks {
      if let card = cards.first(where: { $0.id == r.id }) { card.heard(r) } else if r.state == "open", !making.contains(where: { $0.id == r.id }) { // if not, it was over before this phone saw it
        making.append(r)
        if making.count == 1 { Task { await make() } }
      }
    }
    for card in waiting where !asks.contains(where: { $0.id == card.id }) { card.end("computer") }
    arrange()
  }

  private func make() async {
    while let ask = making.first {
      let request = try? await Reader.shared.request(ask, tool: tool, session: session?.title ?? "this session")
      making.removeFirst()
      // It may be over by now, or another session on screen.
      guard computer.conversation === self, copy.records[ask.id]?.state == "open" else { continue }
      cards.append(Card(ask, request: request, in: self))
      cards.sort { $0.order < $1.order }
      arrange()
    }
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
  func close() { synced = false }

  /// It comes on screen, again or for the first time.
  func reopen() {
    forget()
    show()
  }

  /// Its cards hold on to it, so they go before it does.
  func forget() { (cards, current, making) = ([], nil, []) }

  func answer(_ card: Card, _ choice: Card.Choice) async throws -> String {
    let body: JSON = switch choice {
    case .allow: ["decision": "allow"]
    case .session: ["decision": "session"]
    case .deny: ["decision": "deny"]
    case .leave: ["decision": "leave"]
    case .answer: ["choices": .list(card.answers.map { ["picked": .list($0.picked.sorted().map { JSON($0) }), "other": .text($0.typed)] })]
    }
    return try await computer.decisive("/api/pending/\(card.id)", body.with("sid", .text(id)).with("epoch", JSON(copy.epoch)))["how"].text ?? ""
  }

  // MARK: What the person asks for

  public func loadEarlier() async {
    do {
      prepend(try await computer.link.request("GET", "/api/sessions/\(id)/items", ["epoch": JSON(copy.epoch), "before": copy.first.map { JSON($0) } ?? .null]))
    } catch { computer.say("Couldn't load earlier messages", error) }
  }

  package func prepend(_ page: JSON) {
    copy.prepend(page)
    show()
  }

  /// All of what a tool gave back, or nil if that didn't work.
  public func output(of call: Record) async -> String? {
    do {
      let text = try await computer.link.request("GET", "/api/sessions/\(id)/output", ["id": .text(call.id)])["output"].text ?? ""
      return text.isEmpty ? "No output." : text
    } catch {
      computer.say("Couldn't load the output", error)
      return nil
    }
  }

  /// What is typed and not sent.
  public var draft: String {
    get { computer.drafts[id] ?? "" }
    set { computer.drafts[id] = newValue }
  }

  /// What goes out is on its way: the request it is about is being denied, so it can't be changed.
  public private(set) var telling = false
  /// The tool takes no messages from a phone. An answer doesn't go the way that messages go.
  public var isDeaf: Bool { session?.listens == false && open?.box.purpose != .answer }
  public var hint: String { (isDeaf ? nil : open?.box.hint) ?? (session?.state == .idle && stopped ? "What should \(tool.who) do instead?" : "Message \(tool.who)") }
  public var canSend: Bool {
    guard ready, !isDeaf, !telling, !draft.allSatisfy(\.isWhitespace) else { return false }
    return open.map { $0.box.purpose != .none && $0.canTell } ?? true
  }
  /// What sending does, for the button that has only a sign.
  public var sends: String {
    switch open?.box.purpose {
    case .deny: "Deny and send"
    case .answer: "Send answer"
    default: "Send"
    }
  }
  /// Deny stops what a request holds up. While something else goes on, there is that to stop.
  public var canStop: Bool { session.map { $0.isBusy && open?.agentOnly != false } ?? false }

  /// The line above the message box: what becomes of what is written there.
  public var note: String? {
    guard ready, let session else { return nil }
    if isDeaf { return "This \(tool.app) can't take messages from a phone\(tool.id == "claude" ? ": that needs version 2.1.224 or later" : ""). You can follow it and answer its prompts." }
    if let open { return draft.allSatisfy(\.isWhitespace) ? nil : open.box.line }
    return session.reachable ? nil : "The session isn't reachable right now: its terminal may be closed or still starting. Messages you send wait until it is."
  }

  /// Sends what is in the message box: to the session, as the answer to the question that is open, or, while a request is open, as
  /// what to do instead.
  public func send() async {
    guard canSend else { return }
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    if let open, open.box.purpose == .deny { return await instead(text, of: open) }
    draft = ""
    if let open { await open.say(text) } else { computer.deliver(text, to: id, epoch: copy.epoch) }
  }

  /// The request is denied first, and the words go once the computer has confirmed that. Until then, or if it was answered elsewhere,
  /// they stay in the box: they were meant for this request, and may not fit any more.
  private func instead(_ text: String, of card: Card) async {
    if Words.isVerdict(text) {
      return computer.say(Toast(title: "Nothing was sent", text: "Words can't allow or deny anything here. Use the buttons, or write what \(tool.who) should do instead."))
    }
    let epoch = copy.epoch
    telling = true
    let how = await card.choose(.deny, typed: true)
    telling = false
    if how == "denied" {
      draft = ""
      computer.deliver(text, to: id, epoch: epoch)
    } else if card.ending != nil {
      computer.say(Toast(title: "Your message wasn't sent", text: "The request had been answered already. The message is still in the box.", isError: true))
    }
  }

  /// Sends a message that didn't make it again, as a new one.
  public func sendAgain(_ message: Message) async {
    guard ready else { return computer.say(Toast(title: "Not connected", text: "Send it again once this phone is connected.", isError: true)) }
    guard await remove(message, again: true) else { return }
    computer.deliver(message.text, to: id, epoch: copy.epoch)
  }

  /// Takes back a message that still waits, or clears one that didn't make it.
  public func discard(_ message: Message) async { _ = await remove(message, again: false) }

  private func remove(_ message: Message, again: Bool) async -> Bool {
    defer { show() }
    if computer.forget(message.id) { return true }
    do {
      try await computer.post("unsend", ["id": .text(message.id)], to: id, epoch: copy.epoch)
      return true
    } catch {
      if (error as? LinkError)?.code != "gone" { computer.say("Couldn't do that", error) } else if again {
        computer.say(Toast(title: "Not sent again", text: "Your computer doesn't have it waiting any more: it arrived, or another phone took care of it."))
      }
      return false
    }
  }

  public func stop() async { await computer.stop(self) }

  /// Every phone stops seeing the session; it goes on at the computer.
  public func stopSharing() async {
    do { try await computer.post("off", [:], to: id, epoch: copy.epoch) } catch { computer.say("Couldn't turn it off", error) }
  }
}

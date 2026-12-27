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
  public private(set) var cards: [Card] = []
  /// This phone's copy is up to date on the connection that is open now.
  package internal(set) var synced = false
  package internal(set) var copy: SessionCopy
  /// The latest turn was stopped, here or there: the session waits to be told what to do instead.
  public private(set) var stopped = false

  package unowned let computer: Computer
  @ObservationIgnored private var making: Set<String> = [] // prompts whose cards are being worked out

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
      if let card = cards.first(where: { $0.id == r.id }) { card.heard(r) } else if r.state == "open", making.insert(r.id).inserted { make(r) }
    }
    for card in cards where card.ending == nil && !asks.contains(where: { $0.id == card.id }) { card.end("computer") }
  }

  private func make(_ ask: Record) {
    let tool = tool, title = session?.title ?? "this session"
    Task {
      let request = try? await Reader.shared.request(ask, tool: tool, session: title)
      making.remove(ask.id)
      // It may be over by now, or another session on screen.
      guard computer.conversation === self, copy.records[ask.id]?.state == "open", !cards.contains(where: { $0.id == ask.id }) else { return }
      cards.append(Card(ask, request: request, in: self))
      cards.sort { $0.order < $1.order }
    }
  }

  /// Another session comes on screen.
  func close() {
    synced = false
    cards = []
  }

  func leave(_ card: Card) { cards.removeAll { $0 === card } }

  func answer(_ card: Card, _ choice: Card.Choice) async throws -> String {
    let body: JSON = switch choice {
    case .allow: ["decision": "allow"]
    case .session: ["decision": "session"]
    case .deny: ["decision": "deny"]
    case .leave: ["decision": "leave"]
    case .answers(let all): ["choices": .list(all.map { ["picked": .list($0.picked.sorted().map { JSON($0) }), "other": .text($0.typed)] })]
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

  public func send(_ text: String) {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, ready else { return }
    computer.deliver(text, to: id, epoch: copy.epoch)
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

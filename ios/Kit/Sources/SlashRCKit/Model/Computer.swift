import Foundation
import Observation

/// Something to tell the person in passing.
public struct Toast: Identifiable, Sendable, Equatable {
  public let id = UUID()
  public var title: String
  public var text = ""
  public var isError = false
  /// Where a tap leads.
  public var place: Place?
}

/// What was typed and not sent. `about`: the request that was open when somebody began it, or "".
struct Draft {
  var words: String
  var about: String
}

/// A session on one of the computers.
public struct Place: Hashable, Sendable {
  public let computer: String
  public let session: String
  public init(computer: String, session: String) { (self.computer, self.session) = (computer, session) }
}

/// One computer that this phone is paired with: the connection to it, the sessions it shares, and the one that is on screen.
///
/// The computer decides everything. This shows what it was sent, asks for what it is missing after a cursor, and sends what the
/// person does, once.
@MainActor
@Observable
public final class Computer: Identifiable {
  public enum Way: String, Sendable { case home, cloud }

  public nonisolated let id: String
  public let way: Way
  public private(set) var name: String
  public private(set) var status = Link.Status()
  public private(set) var sessions: [Session] = []
  /// It has said what it shares, at least once.
  public private(set) var loaded = false
  public private(set) var version = ""
  /// This phone, as the computer knows it.
  public private(set) var pairedAs = ""
  public private(set) var pairedOn: Date?
  public private(set) var conversation: Conversation? {
    didSet { if let oldValue, oldValue !== conversation, !kept.contains(where: { $0 === oldValue }) { oldValue.forget() } }
  }
  public private(set) var stopping = false
  /// What was typed and not sent, by session. Only in memory, like everything here but the keys.
  var drafts: [String: Draft] = [:]

  package private(set) var entry: Entry
  package let link: Link
  package private(set) var round = 0 // counts the connections there have been
  package private(set) var outbox: [Message] = [] // this phone's own, which the computer hasn't confirmed
  private(set) var me = "" // this phone's id there
  @ObservationIgnored private var kept: [Conversation] = [] { // copies of the sessions looked at lately
    didSet { for old in oldValue where old !== conversation && !kept.contains(where: { $0 === old }) { old.forget() } }
  }
  @ObservationIgnored private(set) var lastLive = ContinuousClock.now
  @ObservationIgnored private var queue: Task<Void, Never>?
  @ObservationIgnored private var checking = false

  @ObservationIgnored var onToast: (Toast) -> Void = { _ in }
  /// Its name or its pairing changed: whoever keeps the keys wants to know.
  @ObservationIgnored var onChange: () -> Void = {}
  /// What it says, and what that changed in the session on screen, for tests.
  @ObservationIgnored package var onEvent: (String, JSON, SessionCopy.Change?) -> Void = { _, _, _ in }

  package init(id: String, _ entry: Entry) {
    (self.id, self.entry, name) = (id, entry, entry.name)
    switch entry.keys {
    case .home(let keys): (way, link) = (.home, HomeLink(keys))
    case .cloud(let keys): (way, link) = (.cloud, CloudLink(keys))
    }
    link.watching = { [weak self] in self?.conversation?.copy.mark ?? .null }
    link.onEvent = { [weak self] in self?.on($0, $1) }
    link.onStatus = { [weak self] in self?.on($0) }
  }

  public var live: Bool { status.state == .live }

  /// How the connection is, in a word or two.
  public var connection: String {
    switch status.state {
    case .connecting: "Connecting…"
    case .live: "Connected"
    case .retry: "Reconnecting…"
    case .down: "Not connected"
    case .elsewhere: "In use elsewhere"
    case .unpaired, .idle: "Not paired"
    }
  }

  /// What stands in the way, for as long as this phone can't be connected.
  public var trouble: String? {
    switch status.state {
    case .down: "\(status.detail.isEmpty ? "Can't reach your computer." : status.detail)\(way == .cloud && !status.detail.contains("awake") ? " It has to be awake and online." : "")"
    case .elsewhere: status.detail
    case .unpaired: status.detail == "revoked" ? "This phone was unpaired on the computer." : "This phone was unpaired, or its pairing was lost."
    default: nil
    }
  }

  // MARK: What the computer says

  private func on(_ status: Link.Status) {
    if live { lastLive = .now }
    self.status = status
    onEvent("status", ["state": .text(status.state.rawValue), "detail": .text(status.detail)], nil)
    if status.state != .live { conversation?.synced = false }
    if status.state == .unpaired {
      (sessions, loaded) = ([], false)
      close()
      onChange()
    }
    conversation?.showCards()
  }

  private func on(_ event: String, _ d: JSON) {
    var change: SessionCopy.Change?
    switch event {
    case "hello": hello(d)
    case "session":
      guard let s = Session(d) else { break }
      sessions = arranged(sessions.filter { $0.id != s.id } + [s])
    case "gone":
      guard let sid = d["sid"].text else { break }
      sessions.removeAll { $0.id == sid }
      let left = d["left"].list.compactMap { m in m["text"].text.map { Message(id: m["id"].text ?? "", session: sid, epoch: nil, text: $0, state: .queued) } }
      // The name of this program is in small letters at the beginning of a sentence, too.
      closed(sid, d["why"].text.map { "\($0.hasPrefix("slash-rc") ? $0 : $0.prefix(1).uppercased() + $0.dropFirst())." }, left: d["left"].isNull ? nil : left)
    case "sync": change = sync(d)
    case "notice": notice(d)
    default: break
    }
    onEvent(event, d, change)
  }

  private func arranged(_ all: [Session]) -> [Session] { all.sorted { $0.comes(before: $1) } }

  private func hello(_ d: JSON) {
    round += 1
    loaded = true
    version = d["version"].text ?? ""
    let device = d["device"]
    (me, pairedAs) = (device["id"].text ?? "", device["name"].text ?? "")
    pairedOn = device["created"].text.flatMap { try? Date($0, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)) }
    if let now = d["computer"].text, !now.isEmpty, now != name {
      (name, entry.name) = (now, now)
      onChange()
    }
    sessions = arranged(d["sessions"].list.compactMap(Session.init))
    let known = Set(sessions.map(\.id))
    for sid in Set([conversation?.id].compactMap(\.self) + kept.map(\.id) + outbox.map(\.session)) where !known.contains(sid) { closed(sid) }
  }

  /// This phone's own messages that the computer still has beside the conversation.
  private func mine(_ copy: SessionCopy?) -> [Message] {
    copy?.inOrder.filter { $0.kind == .msg && $0.json["by"]["id"].text == me }.map { Message($0, session: copy!.sid) } ?? []
  }

  private func sync(_ d: JSON) -> SessionCopy.Change? {
    guard let conversation, d["sid"].text == conversation.id else { return nil }
    let reset = d["reset"].bool == true, epoch = d["epoch"].text
    let before = reset && conversation.loaded && epoch != conversation.copy.epoch ? mine(conversation.copy) : []
    let change = conversation.copy.apply(d)
    if change.gap {
      Task { await link.watch() }
      return change
    }
    conversation.synced = true
    // The computer started again. It still has what was waiting. Of what it was handing over, only the conversation can tell.
    for m in before where conversation.copy.records[m.id] == nil && !change.put.contains(where: { $0.shows(m) }) {
      _ = forget(m.id)
      outbox.append(Message(id: m.id, session: m.session, epoch: nil, text: m.text, state: m.state == .failed ? .failed : .maybe, at: m.at))
    }
    // Once the computer shows a message of this phone, or has shown it and it went into the conversation, its word counts.
    let known = Set(d["put"].list.compactMap { $0["id"].text } + d["del"].list.compactMap(\.text))
    outbox.removeAll { known.contains($0.id) }
    if reset {
      outbox.removeAll { $0.session == conversation.id && $0.epoch == epoch && $0.state == .accepted }
      // The computer started again since: it can't say any more.
      for i in outbox.indices where outbox[i].session == conversation.id && outbox[i].epoch != epoch && outbox[i].isOpen { outbox[i].state = .maybe }
    }
    checkUnsure()
    conversation.show()
    return change
  }

  private func notice(_ d: JSON) {
    guard let sid = d["sid"].text else { return }
    let s = sessions.first { $0.id == sid }
    let what = switch d["what"].text {
    case "permission": "wants permission"
    case "question": "has a question"
    case "plan": "has a plan ready"
    case "done": "is done"
    case "failed": "stopped on an error"
    default: "needs you"
    }
    onToast(Toast(title: "\((s?.tool ?? Tool()).who) \(what)", text: s?.title ?? "", place: Place(computer: id, session: sid)))
  }

  // MARK: Which session is on screen

  /// Puts a session on screen, or none.
  public func show(_ sid: String?) {
    guard sid != conversation?.id else { return }
    if let old = conversation {
      old.close()
      if sessions.contains(where: { $0.id == old.id }) { kept.append(old) }
    }
    conversation = sid.map { sid in
      defer { kept.removeAll { $0.id == sid } }
      return kept.first { $0.id == sid } ?? Conversation(sid, on: self)
    }
    kept = kept.suffix(4)
    conversation?.reopen()
    Task { await link.watch() }
  }

  /// For tests that begin again with a session.
  package func forgetCopies() { kept = [] }

  /// This phone isn't paired with it any more.
  func close() { (conversation, kept, outbox, drafts) = (nil, [], [], [:]) }

  /// A session isn't shared any more. What this phone had written and nobody took goes back into its message field, should it be
  /// shared again. `left` is the computer's word on that; if this phone wasn't there to hear it, there is only what it last knew.
  private func closed(_ sid: String, _ why: String? = nil, left: [Message]? = nil) {
    let copy = (conversation?.id == sid ? conversation : kept.first { $0.id == sid })?.copy
    if conversation?.id == sid {
      conversation?.close()
      conversation = nil
      onToast(Toast(title: "Session closed", text: why ?? "This session isn't shared any more."))
      Task { await link.watch() }
    }
    let waiting = left ?? mine(copy).filter { $0.state == .queued }
    let lost = waiting + outbox.filter { m in m.session == sid && m.state != .accepted && !waiting.contains { $0.id == m.id } }
    outbox.removeAll { $0.session == sid }
    kept.removeAll { $0.id == sid }
    guard !lost.isEmpty else { return }
    let words = lost.map(\.text).joined(separator: "\n\n"), many = lost.count > 1
    let sure = lost.allSatisfy { m in left?.contains { $0.id == m.id } == true || m.state == .notsent || m.state == .failed }
    giveBack(words, to: sid)
    let start = words.count > 120 ? "\(words.prefix(120))…" : words
    onToast(Toast(title: "\(many ? "\(lost.count) messages" : "Your message") \(sure ? (many ? "weren't" : "wasn't") : "may not have been") delivered", text: "“\(start)”", isError: true))
  }

  /// Words that weren't sent go back where they can be changed, before what has been typed since.
  func giveBack(_ text: String, to sid: String, about: String = "") {
    drafts[sid] = Draft(words: [text, drafts[sid]?.words ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n"), about: about)
  }

  // MARK: What the person does

  func say(_ toast: Toast) { onToast(toast) }
  func say(_ what: String, _ error: any Error) {
    onToast(Toast(title: what, text: (error as? LinkError)?.message ?? "Something went wrong. Try again.", isError: true))
  }

  @discardableResult
  func post(_ what: String, _ body: JSON, to sid: String, epoch: String?) async throws -> JSON {
    try await link.request("POST", "/api/sessions/\(sid)/\(what)", body.with("epoch", JSON(epoch)))
  }

  /// For what mustn't count once this phone has said that it didn't arrive: without an answer it starts a new connection, and the
  /// computer takes nothing any more that was sent on the old one.
  func decisive(_ path: String, _ body: JSON) async throws -> JSON {
    do {
      return try await link.request("POST", path, body)
    } catch let e as LinkError {
      if e.unsure || e.code == "late" { link.retry() }
      throw e
    }
  }

  /// Takes a message out of the outbox, if it is there.
  func forget(_ id: String) -> Bool {
    defer { outbox.removeAll { $0.id == id } }
    return outbox.contains { $0.id == id }
  }

  private func mark(_ id: String, _ state: Message.State, unless not: Message.State? = nil) {
    guard let i = outbox.firstIndex(where: { $0.id == id }), outbox[i].state != not else { return }
    outbox[i].state = state
  }

  /// Sends a message once. If no answer comes back it is shown as unsure, and checked when the connection returns; sending it again
  /// is up to the person. One goes after another, so that they arrive in the order they were written.
  func deliver(_ text: String, to sid: String, epoch: String?) {
    let m = Message(session: sid, epoch: epoch, text: text), before = queue
    outbox.append(m)
    conversation?.show()
    queue = Task {
      await before?.value
      do {
        try await post("send", ["id": .text(m.id), "text": .text(text)], to: sid, epoch: epoch)
        if outbox.first(where: { $0.id == m.id })?.state == .sending { mark(m.id, .accepted) } // the computer's own record of it is on its way
      } catch {
        if (error as? LinkError)?.unsure == true { mark(m.id, .unsure, unless: .maybe) } else if forget(m.id) { // the computer said no
          giveBack(text, to: sid)
          say("Not sent", error)
        } // else it did arrive: the computer shows it
      }
      checkUnsure()
      conversation?.show()
    }
  }

  /// Asks about messages that got no answer, until there is one. The computer won't take one that it says it doesn't have, however
  /// late it arrives.
  private func checkUnsure() {
    let unsure = outbox.filter { $0.state == .unsure && $0.session == conversation?.id }
    guard !checking, let first = unsure.first, conversation?.ready == true else { return }
    checking = true
    Task {
      var again = Duration.zero
      do {
        let taken = try await post("check", ["ids": .list(unsure.map { .text($0.id) })], to: first.session, epoch: first.epoch)["taken"].list.compactMap(\.text)
        for m in unsure { if taken.contains(m.id) { _ = forget(m.id) } else { mark(m.id, .notsent) } }
      } catch {
        if (error as? LinkError)?.code == "epoch" { for m in unsure { mark(m.id, .maybe) } } else { again = .seconds(3) }
      }
      conversation?.show()
      try? await Task.sleep(for: again)
      checking = false
      checkUnsure() // if there is still one, or a new one
    }
  }

  func stop(_ conversation: Conversation) async -> Bool {
    guard !stopping else { return false }
    stopping = true
    defer { stopping = false }
    let who = conversation.tool.who, before = queue
    let sent = Task { try await decisive("/api/sessions/\(conversation.id)/interrupt", ["epoch": JSON(conversation.copy.epoch)]) }
    // What is written from here on goes after it, or it could be stopped as well.
    queue = Task {
      await before?.value
      _ = await sent.result
    }
    do {
      let r = try await sent.value, how = r["how"].text
      guard how != "idle" else {
        onToast(Toast(title: "Nothing to stop", text: "\(who) isn't working right now."))
        return false
      }
      onToast(Toast(title: "Stopping", text: "\(how == "now" ? "\(who) was told to stop." : "\(who) stops before its next step.")\(r["helpers"].bool == true ? " Its subagents go on." : "")"))
      return true
    } catch {
      say("Couldn't stop it", error)
      return false
    }
  }

  // MARK: Phones

  public struct Paired: Identifiable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let lastSeen: Date?
    public let isThis: Bool
  }

  /// Every phone that is paired with this computer the same way.
  public func phones() async -> [Paired] {
    guard live, let r = try? await link.request("GET", "/api/devices") else { return [] }
    return r["devices"].list.compactMap { d in
      guard let id = d["id"].text else { return nil }
      let seen = d["lastSeen"].text.flatMap { try? Date($0, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)) }
      return Paired(id: id, name: d["name"].text ?? "", lastSeen: seen, isThis: id == r["me"].text)
    }
  }

  public func retry() { status.state == .elsewhere ? link.start() : link.retry() }
}

private extension Record {
  /// Whether this is that message, now part of the conversation.
  func shows(_ m: Message) -> Bool {
    kind == .user && via == "phone" && text.trimmingCharacters(in: .whitespacesAndNewlines) == m.text.trimmingCharacters(in: .whitespacesAndNewlines) && !((json["ts"].text ?? "~") < m.at)
  }
}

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

/// What was written and chosen, and not sent.
struct Draft {
  var words = "" { didSet { if words.isEmpty { begunFor = [] } } }
  var pictures: [Picture] = [] { didSet { chosenFor = chosenFor.filter { one in pictures.contains { $0.id == one.key } } } }
  /// What was open when somebody began the words: a request, or "". Some that came back can have been about something else. And the same for
  /// each picture, by its id.
  var begunFor: Set<String> = [], chosenFor: [String: String] = [:]
  var isEmpty: Bool { words.isEmpty && pictures.isEmpty }
  /// What a part of it was meant for, if that isn't what is open now.
  func stray(from now: String) -> String? { begunFor.union(chosenFor.values).subtracting([now]).max() }
  /// They have seen what is open now, and want all of it to go there.
  mutating func settle(for now: String) { (begunFor, chosenFor) = (words.isEmpty ? [] : [now], chosenFor.mapValues { _ in now }) }
  /// This, and below it what has been written since.
  func above(_ since: Draft) -> Draft {
    Draft(words: [words, since.words].filter { !$0.isEmpty }.joined(separator: "\n\n"), pictures: pictures + since.pictures, begunFor: begunFor.union(since.begunFor), chosenFor: chosenFor.merging(since.chosenFor) { $1 })
  }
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
  public enum Way: String, Sendable { case home, cloud, demo }

  public nonisolated let id: String
  public let way: Way
  public private(set) var name: String
  public private(set) var status = Link.Status()
  public private(set) var sessions: [Session] = []
  /// It has said what it shares, at least once.
  public private(set) var loaded = false
  public private(set) var version = ""
  /// Somebody else can be a guest there, and this phone manages who. A computer from before guests never says so.
  public private(set) var takesGuests = false
  /// This phone manages it, and it takes new names, and orders. One from before that never says so.
  public private(set) var takesNames = false
  /// How it may ring: whether this phone is a guest there, by the pairing or by what the computer says itself.
  private(set) var isRungAsGuest: Bool
  /// This phone, as the computer knows it.
  public private(set) var pairedAs = ""
  public private(set) var pairedOn: Date?
  public private(set) var conversation: Conversation? {
    didSet { if let oldValue, oldValue !== conversation, oldValue.computer === self, !kept.contains(where: { $0 === oldValue }) { oldValue.forget() } }
  }
  public private(set) var stopping = false
  /// By session: what guests suggest there, or as a guest what this phone has suggested, and of those what the computer hasn't listed yet.
  var suggested: [String: [Suggestion]] = [:]
  var suggesting: [String: [Suggestion]] = [:]
  var deciding: Set<String> = [] // about which of them a tap is on its way
  /// By session: what phones have ordered there.
  var orders: [String: [Order]] = [:]
  @ObservationIgnored var expected: [String: Set<String>] = [:]
  @ObservationIgnored var heard: Set<String> = [] // the suggestions that somebody here has been told about
  var clearing: Clearing?
  /// Tests: how long to wait for the session that goes on in place of one that was cleared.
  @ObservationIgnored package var clearedWithin = Duration.seconds(15)
  /// Whom it says it has let in, in the last day.
  var letIn: [LetInThere] = []
  /// What was written and not sent, by session. Only in memory, like everything here but the keys.
  var drafts: [String: Draft] = [:]

  /// How it takes pictures: how many together, how large one may be, and how much of it at a time.
  public struct Limits: Sendable, Equatable { public let most: Int; let bytes: Int, piece: Int }
  /// Nil if it doesn't take any.
  public private(set) var limits: Limits?
  @ObservationIgnored var album = Album()
  @ObservationIgnored let gate = Gate() // for the pieces of pictures and files

  package private(set) var entry: Entry
  /// What it says of slash-rc Cloud, at home, or through Cloud to a phone that came in from there.
  package private(set) var cloud: Cloud?
  package let link: Link
  package private(set) var round = 0 // counts the connections there have been
  package private(set) var outbox: [Message] = [] // this phone's own, which the computer hasn't confirmed
  var again: [Message] = [] // to be sent again as soon as the computer has let go of them
  private var me: String // this phone's id there, over this way
  @ObservationIgnored private var kept: [Conversation] = [] { // copies of the sessions looked at lately
    didSet { for old in oldValue where old !== conversation && !kept.contains(where: { $0 === old }) { old.forget() } }
  }
  @ObservationIgnored private(set) var lastLive = ContinuousClock.now
  @ObservationIgnored private(set) var greeted: ContinuousClock.Instant? // when it last said all that it shares, and what waits there
  @ObservationIgnored private var cameOver = ContinuousClock.now // when a session on screen last came over from the other way
  /// It hasn't been connected for a moment, so nobody here can tell what its sessions do. Not at once: an app that is opened again is connected a
  /// moment later, and the list would blink.
  public private(set) var isAway = false
  @ObservationIgnored private var leaving: Task<Void, Never>?
  /// The last of what goes out one after the other, and whether everything up to it got there. Nil when it didn't: whoever writes something then
  /// has seen that.
  @ObservationIgnored private var queue: (id: String, sent: Task<Bool, Never>)?
  /// Messages that the computer hasn't answered yet, and whether its records say that it has them, if they say anything.
  @ObservationIgnored private var underway: [String: (message: Message, isThere: Bool?)] = [:]
  @ObservationIgnored private var checking = false
  /// Messages of closed sessions that are in the box again. The computer can name one of them once more: this phone was away, or it is shared again.
  @ObservationIgnored private var returned: Set<String> = []

  @ObservationIgnored var onToast: (Toast) -> Void = { _ in }
  /// Its name or its pairing changed: whoever keeps the keys wants to know.
  @ObservationIgnored var onChange: () -> Void = {}
  /// It has greeted this phone: there is a new connection.
  @ObservationIgnored var onHello: () -> Void = {}
  /// Something of what is connected to it is different.
  @ObservationIgnored var onConnections: () -> Void = {}
  /// It has said something of Cloud. `isWhole`: with all that holds there now, so nothing older is still on its way.
  @ObservationIgnored var onCloud: (_ word: Cloud?, _ isWhole: Bool) -> Void = { _, _ in }
  /// This phone isn't paired with it any more, and nothing here has been put away yet.
  @ObservationIgnored var onEnd: () -> Void = {}
  /// It isn't connected any more, or shares another session.
  @ObservationIgnored var onWay: () -> Void = {}
  /// The other way that belongs to this one, if there is one.
  @ObservationIgnored var partner: () -> Computer? = { nil }
  /// Something is in the message box of a session again.
  @ObservationIgnored var onBack: (String) -> Void = { _ in }
  /// In whose message box a picture is by now, if it isn't in this one's: the session can have been opened the other way since.
  @ObservationIgnored var whoHas: (Picture, String) -> Computer? = { _, _ in nil }
  /// What it says, and what that changed in the session on screen, for tests.
  @ObservationIgnored package var onEvent: (String, JSON, SessionCopy.Change?) -> Void = { _, _, _ in }

  package init(id: String, _ entry: Entry) {
    (self.id, self.entry, name, cloud, isRungAsGuest) = (id, entry, entry.name, entry.cloud, entry.owner != nil)
    switch entry.keys {
    case .home(let keys): (way, link, me) = (.home, HomeLink(keys), keys.id)
    case .cloud(let keys): (way, link, me) = (.cloud, CloudLink(keys), keys.id)
    case .demo: (way, link, me) = (.demo, DemoLink(owner: entry.owner), "")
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
    case .refused: "Not let in"
    case .unpaired, .idle: "Not paired"
    }
  }

  /// What stands in the way, for as long as this phone can't be connected.
  public var trouble: String? {
    if let owner { return guestTrouble(owner) }
    return switch status.state {
    case .down: "\(status.detail.isEmpty ? "Can't reach your computer." : status.detail)\(way == .cloud && status.code != "limit" && !status.detail.contains("awake") ? " It has to be awake and online." : "")"
    case .elsewhere: status.detail
    case .refused: "\(name.isEmpty ? "Your computer" : name) doesn't let this phone in. It was unpaired there, or another computer has its address on this network."
    case .unpaired: status.detail == "revoked" ? "This phone was unpaired on the computer." : "This phone was unpaired, or its pairing was lost."
    default: nil
    }
  }

  /// Where it is: its address at home, or the relay that leads to it.
  public var address: String {
    switch entry.keys {
    case .home(let k): k.base.host().map { host in k.base.port.map { "\(host):\($0)" } ?? host } ?? ""
    case .cloud(let k): RelayAddress(k.relay)?.host ?? ""
    case .demo: ""
    }
  }
  /// Since when this phone has been paired with it, if that is known.
  public var since: Date? { pairedOn ?? entry.since }

  // MARK: What the computer says

  private func on(_ status: Link.Status) {
    if live { lastLive = .now }
    self.status = status
    if live {
      leaving?.cancel()
      (isAway, leaving) = (false, nil)
    } else if leaving == nil {
      leaving = Task { if await elapsed(.seconds(2)) { isAway = true } }
    }
    onEvent("status", ["state": .text(status.state.rawValue), "detail": .text(status.detail)], nil)
    if status.state != .live { conversation?.synced = false }
    if status.state == .unpaired {
      onEnd()
      (sessions, loaded, entry.ring) = ([], false, nil)
      close()
      onChange()
    }
    conversation?.showCards()
    if !live { onWay() } // once it is, it says what it shares
  }

  private func on(_ event: String, _ d: JSON) {
    var change: SessionCopy.Change?
    switch event {
    case "hello": hello(d)
    case "session":
      guard let s = Session(d, owner: owner) else { break }
      if isGuest, let shared = s.shared, !sessions.contains(where: { $0.id == s.id }) {
        onToast(Toast(title: "@\(shared.owner) shares a session with you", text: s.title, place: Place(computer: id, session: s.id)))
      }
      sessions = arranged(sessions.filter { $0.id != s.id } + [s])
      onWay()
    case "gone":
      guard let sid = d["sid"].text else { break }
      // Late: this phone has heard of that already. A message was just being handed over then, and this is what became of it.
      if d["late"].bool == true { bringBack(Message.left(d, in: sid), to: sid) } else { closed(sid, d) }
    case "sync": change = sync(d)
    case "notice": notice(d)
    case "cloud": onCloud(Cloud(d), false)
    case "connections": onConnections()
    case "manages" where !isGuest: manages(d)
    case "computer": call(d["computer"].text)
    case "suggestions": hearSuggestions(d)
    case "order": hearOrder(d)
    case "letin" where !isGuest: LetInThere(d).map { letIn.append($0) }
    default: break
    }
    onEvent(event, d, change)
  }

  private func arranged(_ all: [Session]) -> [Session] { all.sorted { $0.comes(before: $1) } }

  /// It has a name, and maybe a new one. A guest's phone hears none, and calls it by whose it is.
  private func call(_ said: String?) {
    guard !isGuest, let now = said?.brief, !now.isEmpty, now != entry.name else { return }
    (name, entry.name) = (now, now)
    onChange()
  }

  private func hello(_ d: JSON) {
    round += 1
    (loaded, greeted) = (true, .now)
    version = (d["version"].text ?? "").brief
    isRungAsGuest = isGuest || d["guest"].bool == true
    let device = d["device"]
    (me, pairedAs) = (device["id"].text ?? me, (device["name"].text ?? "").brief)
    pairedOn = Date(stamp: device["created"])
    let p = d["pictures"]
    limits = if let most = p["most"].count(100), most > 0, let bytes = p["bytes"].count(1 << 30), let piece = p["piece"].count(1 << 20), piece >= 1024 { Limits(most: most, bytes: bytes, piece: piece) } else { nil }
    let was = entry
    if !isGuest, let now = d["computer"].text?.brief, !now.isEmpty { (name, entry.name) = (now, now) }
    entry.since = entry.since ?? pairedOn
    if entry != was { onChange() }
    sessions = arranged(d["sessions"].list.compactMap { Session($0, owner: owner) })
    settle(d)
    let known = Set(sessions.map(\.id))
    for sid in Set([conversation?.id].compactMap(\.self) + kept.map(\.id) + (again + outbox).map(\.session)) where !known.contains(sid) { closed(sid) }
    onCloud(Cloud(d["cloud"]), true)
    onHello()
  }

  /// What only a phone that manages the computer gets: with the first word on a connection, or later, once somebody has said that it is their own.
  private func settle(_ d: JSON) {
    takesGuests = d["suggestions"].isList && !isGuest
    takesNames = takesGuests || (d["orders"].isList && !isGuest)
    letIn = isGuest ? [] : d["letin"].list.compactMap(LetInThere.init)
    settleSuggestions(d)
    settleOrders(d)
  }

  /// This phone may manage it from now on, or may not any more. What is connected there is asked anew.
  private func manages(_ d: JSON) {
    settle(d["on"].bool == true ? d : [:])
    onConnections()
  }

  /// Its word on Cloud, whichever way it came.
  func learn(_ word: Cloud?) {
    cloud = word
    guard link.paired, entry.cloud != word?.kept else { return }
    entry.cloud = word?.kept
    onChange()
  }

  /// What it has now to ring this phone with.
  package func keep(_ ring: Bell.Ring?) {
    guard link.paired, entry.ring != ring else { return }
    entry.ring = ring
    onChange()
  }

  /// Whether it is from this phone, which has another id over the way that belongs to this one.
  func isMine(_ r: Record) -> Bool { r.json["by"]["id"].text.map { [me, partner()?.me].contains($0) } ?? false }

  /// This phone's own messages that the computer still has beside the conversation.
  private func mine(_ copy: SessionCopy?) -> [Message] {
    copy?.inOrder.filter { $0.kind == .msg && isMine($0) }.map { Message($0, session: copy!.sid, epoch: copy!.epoch) } ?? []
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
      outbox.append(Message(id: m.id, session: m.session, epoch: nil, text: m.text, pictures: m.pictures, state: m.state == .failed ? .failed : .maybe, at: m.at))
    }
    // Once the computer shows a message of this phone, or has shown it and it went into the conversation, its word counts. One that waits here to
    // be sent again stays when the computer lets go of it: nobody else has its words.
    let shown = Set(d["put"].list.compactMap { $0["id"].text }), gone = Set(d["del"].list.compactMap(\.text))
    outbox.removeAll { shown.contains($0.id) || (gone.contains($0.id) && !$0.canSendAgain) }
    // One that it shows got there, also if its answer never comes. Gone from there again it is in the conversation, or somebody took it back.
    for (id, m) in underway where m.message.session == conversation.id {
      if let r = conversation.copy.records[id] { underway[id]!.isThere = r.state != "failed" } else if gone.contains(id) { underway[id]!.isThere = change.put.contains { $0.says(m.message) } }
    }
    if reset {
      outbox.removeAll { $0.session == conversation.id && $0.epoch == epoch && $0.state == .accepted }
      for i in outbox.indices where outbox[i].session == conversation.id && outbox[i].isOpen && outbox[i].carried == nil {
        if outbox[i].epoch == epoch { outbox[i].isCovered = true } else { outbox[i].state = .maybe } // the computer started again since: it can't say any more
      }
    }
    checkUnsure()
    conversation.show()
    return change
  }

  private func notice(_ d: JSON) {
    guard !isGuest, let sid = d["sid"].text else { return } // at somebody else's nothing calls this person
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
    endClearing(isLeft: true)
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
  func close() {
    (conversation, kept, outbox, again, drafts, album) = (nil, [], [], [], [:], Album())
    clearing?.ends.cancel()
    (suggested, suggesting, orders, expected, clearing, letIn) = ([:], [:], [:], [:], nil, [])
  }

  /// Somebody has seen what it says about who was let in.
  func sees(_ stamps: [String]) {
    entry.seen = stamps
    onChange()
  }

  /// A session isn't shared any more. What this phone had written and the conversation never showed goes back into its message box, should it be
  /// shared again. `word`: the computer's, if this phone was there to hear it.
  private func closed(_ sid: String, _ word: JSON = .null) {
    guard clearing?.sid != sid else { return } // it is known, and stays on the screen for a moment
    let copy = (conversation?.id == sid ? conversation : kept.first { $0.id == sid })?.copy, epoch = sessions.first { $0.id == sid }?.epoch
    let isCleared = conversation?.id == sid && isCleared(sid, word["why"].text)
    sessions.removeAll { $0.id == sid }
    suggested[sid] = nil
    for one in suggesting.removeValue(forKey: sid) ?? [] where one.state != .open { giveBack(one.text, to: sid) }
    if isCleared {
      conversation!.synced = false
      conversation!.waiting.forEach { $0.end("computer") }
    } else if conversation?.id == sid {
      conversation?.close()
      conversation = nil
      // The name of this program is in small letters at the beginning of a sentence, too.
      let why = word["why"].text.map { $0.cut(200) }.map { "\($0.hasPrefix("slash-rc") ? $0 : $0.prefix(1).uppercased() + $0.dropFirst())." }
      onToast(Toast(title: isGuest ? "Not shared any more" : "Session closed", text: isGuest ? "\(entry.owner ?? "") doesn’t share this session with you now." : why ?? "This session isn't shared any more."))
      Task { await link.watch() }
    }
    let left = Message.left(word, in: sid, epoch, there: mine(copy), here: (again + outbox).filter { $0.session == sid })
    outbox.removeAll { $0.session == sid }
    again.removeAll { $0.session == sid }
    kept.removeAll { $0.id == sid }
    if isCleared { clears(sid, left) } else { bringBack(left, to: sid) }
  }

  /// Puts messages into the message box again, each of them once, and says whether the tool can have them. The computer names them both ways.
  func bringBack(_ left: [Message], to sid: String) {
    let theirs = left.filter { $0.author != nil && partner()?.returned.contains($0.id) != true && returned.insert($0.id).inserted }
    for m in theirs { onToast(Toast(title: "What \(m.author!) suggested \(m.isUntaken ? "wasn't" : "may not have been") delivered", text: "“\(m.text.count > 120 ? "\(m.text.prefix(120))…" : m.text)”", isError: true)) }
    let all = left.filter { m in m.author == nil && partner()?.returned.contains(m.id) != true && returned.insert(m.id).inserted }
    guard !all.isEmpty else { return }
    let words = all.map(\.text).filter { !$0.isEmpty }.joined(separator: "\n\n"), many = all.count > 1, sure = all.allSatisfy(\.isUntaken)
    let isAll = giveBack(words, all.flatMap(\.pictures), to: sid)
    let start = words.isEmpty ? [] : ["“\(words.count > 120 ? "\(words.prefix(120))…" : words)”"]
    onToast(Toast(title: "\(many ? "\(all.count) messages" : "Your message") \(sure ? (many ? "weren't" : "wasn't") : "may not have been") delivered", text: (start + (isAll ? [] : ["Choose the pictures again."])).joined(separator: " "), isError: true))
  }

  /// What wasn't sent goes back where it can be changed, before what has been written since. Returns whether that is all of it: a picture goes
  /// back only if this phone still has it.
  @discardableResult
  func giveBack(_ text: String, _ pictures: [Picture] = [], to sid: String, about: String = "") -> Bool {
    let left = pictures.compactMap(copy)
    put(Draft(words: text, pictures: left, begunFor: text.isEmpty ? [] : [about], chosenFor: Dictionary(left.map { ($0.id, about) }) { $1 }), in: sid)
    return left.count == pictures.count
  }

  func put(_ draft: Draft, in sid: String) {
    let all = draft.above(drafts[sid] ?? Draft())
    drafts[sid] = all.isEmpty ? nil : all
    onBack(sid)
  }

  // MARK: The other way

  func shares(_ sid: String) -> Bool { sessions.contains { $0.id == sid } }

  /// Where a session can go on that is open over this way: the one that belongs to it, if that is connected and has it.
  func other(with sid: String) -> Computer? { partner().flatMap { $0.link.lasts && $0.shares(sid) ? $0 : nil } }

  /// This way is gone, and the session on screen goes on over the other one, as it is. The computer has one record of it, so what this phone knows
  /// of that counts there, too. Nothing goes again by itself.
  func goOn(over other: Computer) {
    guard let open = conversation else { return }
    link.abandon() // first of all, so that what still waits here is as good as over before anybody chooses anew
    (open.computer, open.synced) = (other, false)
    (other.conversation, conversation, other.cameOver) = (open, nil, .now)
    other.kept.removeAll { $0.id == open.id }
    other.album.keep(album)
    (other.again, again) = (other.again + again.filter { $0.session == open.id }, again.filter { $0.session != open.id })
    pass(outbox.filter { $0.session == open.id }, to: other)
    if let draft = drafts.removeValue(forKey: open.id) { other.put(draft, in: open.id) }
    open.waiting.forEach { $0.settle() }
    open.show()
    Task { await other.link.watch() }
  }

  /// This phone's own messages go along, and not to the tool: what was on its way may have arrived, and the computer says so to whoever asks.
  private func pass(_ some: [Message], to other: Computer) {
    for var m in some where forget(m.id) {
      if m.state == .sending { (m.state, m.carried) = (m.carried == nil ? .unsure : .notsent, nil) } // the words go after their pictures
      other.rescue(m)
    }
  }

  /// A session is opened the other way. What was written here and hasn't gone goes along: what is in the box, and words that wait for a request to
  /// be denied. Those don't go from here any more. If the two ways belong together, so does what has become of this phone's messages.
  func handOver(_ sid: String, to other: Computer) {
    let held = outbox.filter { $0.session == sid && $0.state == .held }
    if let draft = drafts.removeValue(forKey: sid) { other.put(draft, in: sid) }
    for m in held.reversed() where forget(m.id) { other.giveBack(m.text, m.pictures, to: sid, about: m.about) }
    if other === partner() { pass(outbox.filter { $0.session == sid && $0.state != .accepted && !(live && $0.state == .sending) }, to: other) }
  }

  /// This way isn't there any more, and the other one is. All that was written here and hasn't gone goes along.
  func handOver(to other: Computer) {
    for sid in Set(drafts.keys).union(outbox.map(\.session)) { handOver(sid, to: other) }
    pass(outbox.filter { $0.state != .accepted }, to: other)
    (outbox, other.returned) = ([], other.returned.union(returned))
  }

  /// Whether this phone has been awake and connected ever since then, and over this way. If not, what has waited since doesn't go by itself.
  func isSteady(since then: ContinuousClock.Instant) -> Bool { link.steady(since: then) && cameOver <= then }

  // MARK: What the person does

  func say(_ toast: Toast) { onToast(toast) }
  /// `isAll`: whether all of it is in the box again. If not, somebody has to choose the pictures again.
  func say(_ what: String, _ error: any Error, isAll: Bool = true) {
    let why = (error as? LinkError)?.message ?? "Something went wrong. Try again."
    onToast(Toast(title: what, text: isAll ? why : "\(why.replacing(" Try again.", with: "")) Choose the pictures again.", isError: true))
  }

  @discardableResult
  func post(_ what: String, _ body: JSON, to sid: String, epoch: String?, timeout: Duration = .seconds(15)) async throws -> JSON {
    try await link.request("POST", "/api/sessions/\(sid)/\(what)", body.with("epoch", JSON(epoch)), timeout: timeout)
  }

  /// For what mustn't count once this phone has said that it didn't arrive: without an answer it starts a new connection, and the
  /// computer takes nothing any more that was sent on the old one.
  func decisive(_ method: String, _ path: String, _ body: JSON, timeout: Duration = .seconds(15)) async throws -> JSON {
    do {
      return try await link.request(method, path, body, timeout: timeout)
    } catch let e as LinkError {
      if e.unsure || e.code == "late" { link.retry() }
      throw e
    }
  }

  /// Somebody doesn't want it any more. Nor does what they wrote behind it go then: it was about this one.
  func takeBack(_ id: String) { underway[id] = nil }

  /// It was to be sent again, and no answer says whether the computer has let go of it. If so, it is only here now.
  func rescue(_ m: Message) { outbox.append(m) }

  /// Takes a message out of the outbox, if it is there.
  func forget(_ id: String) -> Bool {
    defer { outbox.removeAll { $0.id == id } }
    return outbox.contains { $0.id == id }
  }

  func mark(_ id: String, _ state: Message.State, unless not: Message.State? = nil) {
    guard let i = outbox.firstIndex(where: { $0.id == id }), outbox[i].state != not else { return }
    (outbox[i].state, outbox[i].carried) = (state, nil)
  }

  /// The computer has it. It stays on the screen until the computer's own record of it is here, unless that is among what was read anew since: then
  /// nothing more is said about it.
  private func arrived(_ id: String) {
    if outbox.contains(where: { $0.id == id && $0.isCovered }) { _ = forget(id) } else { mark(id, .accepted) }
  }

  /// What is written goes after all that is on its way, so that it arrives in that order. `send` is told whether all of that got there, since
  /// "Go ahead" could be about a message that didn't, and returns whether this has, too.
  private func inTurn(_ send: @escaping @MainActor (Bool) async -> Bool) {
    let id = randomId(), before = queue?.sent
    queue = (id, Task {
      let isThere = await send(await before?.value ?? true)
      if !isThere, queue?.id == id { queue = nil }
      return isThere
    })
  }

  /// Shows a message that is to go as soon as something else has been done: see `go`.
  func hold(_ text: String, _ pictures: [Picture], for sid: String, epoch: String?, about: String = "") -> Message {
    var m = Message(session: sid, epoch: epoch, text: text, pictures: pictures, state: .held)
    (m.carried, m.about) = (pictures.isEmpty ? nil : 0, about)
    outbox.append(m)
    conversation?.show()
    return m
  }

  /// Sends a message once. If no answer comes back it is shown as unsure, and checked when the connection returns; sending it again
  /// is up to the person. Its pictures go before it. If it had to wait for them, or for something else, and this phone has lost the connection
  /// since it was `written`, or slept, it doesn't go any more.
  func deliver(_ text: String, _ pictures: [Picture] = [], to sid: String, epoch: String?, written: ContinuousClock.Instant = .now) {
    go(hold(text, pictures, for: sid, epoch: epoch), written: written)
  }

  func go(_ m: Message, written: ContinuousClock.Instant) {
    let (id, sid, epoch, text, pictures) = (m.id, m.session, m.epoch, m.text, m.pictures)
    guard let i = outbox.firstIndex(where: { $0.id == id }) else { return } // somebody has taken it back, or its session is closed
    outbox[i].state = .sending
    underway[id] = (m, nil)
    conversation?.show()
    inTurn { [self] isClear in
      /// Where it is in the outbox, if it may still go.
      @MainActor func place() throws -> Int {
        guard let i = outbox.firstIndex(where: { $0.id == id }) else { throw CancellationError() } // somebody took it back, or its session is closed
        guard isClear, isSteady(since: written) else { throw LinkError.unwanted }
        return i
      }
      var isOut = false, isAnswered = false // nothing of it has gone out before its pictures are there
      do {
        _ = try place()
        try await carry(pictures, to: sid, epoch: epoch) { n in
          let i = try place()
          guard outbox[i].carried != n else { return }
          outbox[i].carried = n
          conversation?.show()
        }
        outbox[try place()].isCovered = false // what was read anew before this can't have it
        isOut = true
        let body: JSON = ["id": .text(id), "text": .text(text)]
        try await post("send", pictures.isEmpty ? body : body.with("pictures", .list(pictures.map { .text($0.id) })), to: sid, epoch: epoch)
        isAnswered = true
        if outbox.first(where: { $0.id == id })?.state == .sending { arrived(id) }
      } catch {
        let e = error as? LinkError
        // A picture that somebody has deleted on the computer goes along again, if this phone has a copy. If the session is what is gone, the word of
        // that comes in a moment, and puts all that is left into the box again as it was written.
        let stays = (e?.code == "missing" && pictures.allSatisfy { copy($0) != nil }) || e?.code == "gone" || (e?.unsure == true && !isOut)
        if stays { mark(id, .notsent) } else if let e, e.unsure {
          mark(id, .unsure, unless: .maybe)
          if e.isStrange { link.retry() }
        } else if forget(id) { // the computer said no
          say("Not sent", error, isAll: giveBack(text, pictures, to: sid))
        } // else it did arrive: the computer shows it
      }
      let last = underway.removeValue(forKey: id)
      checkUnsure()
      conversation?.show()
      return last.map { $0.isThere ?? isAnswered } ?? false
    }
  }

  // MARK: Pictures

  /// Takes pictures to the computer, a piece after the other. It keeps them for the message or the answer that comes after, and one that it
  /// has already, or a part of it, doesn't go twice. `told`: how many it has by now, or nil once it has them all.
  func carry(_ some: [Picture], to sid: String, epoch: String?, _ told: (Int?) throws -> Void) async throws {
    guard let limits, !some.isEmpty else { return }
    for picture in some where picture.whole != nil { album.keep(picture) } // to show it in the conversation
    // On a slow line, what the phone says to prove that it is there has to wait for the piece before it.
    let most = way == .cloud ? min(limits.piece, 40_000) : limits.piece
    for (i, picture) in some.enumerated() {
      guard let own = copy(picture)?.whole else { continue } // one from an earlier message: the computer has it, or will say so
      let of = (own.count + most - 1) / most
      var n = 0, back = 0
      while n < of {
        try told(i)
        var piece: JSON = ["id": .text(picture.id), "type": .text(picture.type), "size": JSON(own.count), "n": JSON(n), "of": JSON(of)]
        piece = piece.with("data", .text(Bytes(own[(n * most)..<min((n + 1) * most, own.count)]).b64u))
        if n == 0, let small = picture.small { piece = piece.with("small", .text(Bytes(small).b64u)) }
        do {
          let r = try await post("picture", piece, to: sid, epoch: epoch, timeout: .seconds(60))
          n = r["ready"].bool == true ? of : max(n + 1, r["have"].count(of) ?? 0)
        } catch let e as LinkError {
          // It has less of it than it had. A computer that says so again and again won't ever have all of it.
          guard e.code == "piece", let have = e.data["have"].count(of), have < n, back < 3 else { throw e }
          (n, back) = (have, back + 1)
        }
      }
    }
    try told(nil)
  }

  /// This phone's copy of a picture, if it has one.
  func copy(_ picture: Picture) -> Picture? { picture.whole == nil ? album[picture.id].flatMap { $0.whole == nil ? nil : $0 } : picture }

  /// Makes a picture ready that somebody has chosen, unless they take it out again meanwhile. One that comes from iCloud can take its time, so
  /// the others don't wait for it.
  func make(_ picture: Picture, from file: @escaping @Sendable () async throws -> Data, for sid: String) {
    @MainActor func owner() -> Computer? { has(picture, in: sid) ? self : whoHas(picture, sid) }
    let most = limits?.bytes ?? 0
    Task {
      do {
        let data: Data
        do { data = try await file() } catch let e as LinkError { throw e } catch { throw LinkError(message: "This phone couldn't get it. One that is only in iCloud needs the internet.") }
        let made = try await Darkroom.shared.make(picture, from: data, most: most)
        if let c = owner() { c.drafts[sid]!.pictures[c.drafts[sid]!.pictures.firstIndex { $0.id == made.id }!] = made }
      } catch {
        guard let c = owner() else { return }
        c.takeOut(picture, of: sid)
        c.say("Couldn't add a picture", error)
      }
    }
  }

  func has(_ picture: Picture, in sid: String) -> Bool { drafts[sid]?.pictures.contains { $0.id == picture.id } == true }

  func takeOut(_ picture: Picture, of sid: String) {
    drafts[sid]?.pictures.removeAll { $0.id == picture.id }
    if drafts[sid]?.isEmpty == true { drafts[sid] = nil }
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
        for m in unsure { taken.contains(m.id) ? arrived(m.id) : mark(m.id, .notsent) }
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
    let who = conversation.tool.who
    let sent = Task { try await decisive("POST", "/api/sessions/\(conversation.id)/interrupt", ["epoch": JSON(conversation.copy.epoch)]) }
    inTurn { (try? await sent.value) != nil && $0 } // or what is written from here on could be stopped as well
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

  /// Somebody has seen these phones, by their ids there.
  func met(_ phones: [String]) {
    entry.met = phones
    onChange()
  }

  public func retry() { status.state == .elsewhere ? link.start() : link.retry() }
}

private extension Record {
  /// Whether a phone said the same with it.
  func says(_ m: Message) -> Bool {
    kind == .user && via == "phone" && text.trimmingCharacters(in: .whitespacesAndNewlines) == m.text.trimmingCharacters(in: .whitespacesAndNewlines) && pictures.map(\.id) == m.pictures.map(\.id)
  }
  /// Whether this is that message, now part of the conversation, and not an earlier one with the same words. Both times are the computer's.
  func shows(_ m: Message) -> Bool { says(m) && !((json["ts"].text ?? "~") < m.at) }
}

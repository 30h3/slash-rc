import Foundation
import Observation

/// What is connected to one computer, and how to end it: the phones and chat apps there, and for one session where it is open. web/connections.js is the same
/// for the web app, with the same words.
///
/// The computer says what there is, and it alone decides what a phone may end. Nothing here happens by itself: what ends or opens something asks first and goes
/// out once, and what came of it is what the computer says next. Of one that isn't connected this has what it said last, and nothing to tap that can't work.
@MainActor
@Observable
public final class Connections {
  /// A line of a list. `does`: what its button says, if it has one, or without `asks` what a tap opens.
  public struct Line: Identifiable {
    public let id: String
    public let name: String, says: String
    public var does: String?
    public var isBusy = false
    var asks: (@MainActor () -> Question)?
  }

  /// What the sheet of a phone or a chat app says.
  public struct Thing {
    public let title: String
    public let facts: [(String, [String])]
    public var sessions: [Line] = []
    public var note: String?
    public var command: String? // that the note ends with
    /// The button that ends it. Without a question it is this phone, and unpairing has one of its own.
    public var ends: (words: String, isBusy: Bool, question: Question?)?
  }

  /// Asked before anything is changed.
  public struct Question: Identifiable {
    public let id = UUID()
    public let title: String, text: String, yes: String
    public var isGrave = true // it ends something
    let key: String // of what is busy meanwhile
    let requests: [(method: String, path: String, body: JSON)]
    var endsSheet = false // the sheet is about what ends here
    var done: (Outcome) -> (String, String)?
    let undone: String // by a restart, if a full disk kept it from being written down
    let failed: String
    var then: (Outcome) -> Question? = { _ in nil }
  }

  /// What the computer has answered. `others`: how many sessions were closed that this phone didn't know.
  struct Outcome {
    var isUnwritten = false, closed: [(title: String, place: String)] = [], others = 0, letIn: [(id: String, name: String)] = []

    mutating func add(_ d: JSON) {
      if d["unwritten"].bool == true { isUnwritten = true }
      closed += d["closed"].list.map { (($0["title"].text ?? "").brief, $0["place"].text ?? "") }
      others += d["others"].count(9999) ?? 0
      letIn += d["letIn"].list.compactMap { p in p["id"].text.map { ($0, (p["name"].text ?? "").brief) } }
    }

    var closedToo: String {
      guard !closed.isEmpty || others > 0 else { return "" }
      let more = closed.isEmpty ? (others == 1 ? "one session" : "\(others) sessions") : "\(others) more"
      return " What it had opened in a chat app is closed there: \((closed.map { "\($0.title.cut(Connected.name)) in \(Connected.app($0.place))" } + (others > 0 ? ["\(more) that this phone doesn't see"] : [])).listed())."
    }
  }

  /// "Manage studio from this phone": a number that somebody types there.
  public struct Own: Sendable, Equatable {
    public fileprivate(set) var number: String?
    fileprivate var at: ContinuousClock.Instant?
    fileprivate var error: String?
  }

  let computer: Computer
  public var machine: Computer.ID { computer.id }
  private unowned let phone: Phone
  private var said: Connected?
  private var told = Date.now
  @ObservationIgnored private var askedAt = ContinuousClock.now
  private var failed: String?
  private var busy: Set<String> = []
  public private(set) var own: Own?
  /// What wants a yes or a no.
  public var question: Question?
  /// What came of the last one, where it was done.
  public private(set) var outcome: Toast?
  /// How many sheets show that. While there is none, a notice says it.
  @ObservationIgnored public var places = 0 { didSet { if places == 0 { outcome = nil } } }
  @ObservationIgnored private var watchers = 0
  @ObservationIgnored private var asking: Task<Void, Never>?
  @ObservationIgnored private var isAgain = false
  @ObservationIgnored package static var patience = Duration.seconds(3) // for the event `manages`

  init(_ computer: Computer, _ phone: Phone) { (self.computer, self.phone) = (computer, phone) }

  /// The way to it that counts now.
  private var way: Computer { phone.front(of: computer) }
  public var isLive: Bool { way.live }
  /// What it is called between other words, and at the beginning of a sentence.
  var at: String { computer.name.isEmpty ? "your computer" : phone.name(of: computer) }
  private var short: String { at.cut(Connected.name) }

  /// Other people who were let in there.
  public var guests: [Guest] { said?.guests ?? [] }
  /// Whoever a computer says was let in still is. Of a phone that another phone has let in there is a sentence of its own.
  func has(_ one: Phone.Arrival) -> Bool {
    guard let said else { return false }
    return one.kind == .guest ? guests.contains { $0.handle == one.name } : said.isAll && said.phones.contains { $0.name == one.name && $0.by == nil && !$0.isMe }
  }

  // MARK: Asking

  /// For as long as something of it stands on the screen: nobody says when a phone comes or goes.
  public func follow() async {
    watchers += 1
    defer { watchers -= 1 }
    repeat { ask() } while await elapsed(.seconds(15))
  }

  /// The computer has greeted this phone, or says that something is different. An app with an account wants to know as well whether a phone has come in that
  /// nobody has seen here yet.
  func hears() { if watchers > 0 || own != nil || phone.account != nil { ask() } }

  public func ask() {
    guard isLive else { return }
    guard asking == nil else { isAgain = true; return }
    asking = Task {
      repeat {
        isAgain = false
        let way = way, round = way.round, began = ContinuousClock.now
        let got: Result<Connected, any Error>
        do { got = .success(try await from(way)) } catch { got = .failure(error) }
        guard way.round == round, way.live else { continue } // that was on a connection that has ended
        switch got {
        case .success(let new):
          let isNew = said?.isAll == false && new.isAll
          (said, told, askedAt, failed) = (new, .now, began, nil)
          if isNew { renew() }
          if new.isAll { phone.meets(new, at: computer) }
        case .failure(let e): failed = Self.reason(e)
        }
        owned()
      } while isAgain && isLive
      asking = nil
    }
  }

  /// This phone manages the computer now. What that lets it do comes by itself, on the connection that is there. An older computer says it only on a new one.
  private func renew() {
    let ways = phone.together(with: computer).map { ($0, $0.round) }
    Task {
      guard await elapsed(Self.patience) else { return }
      for (way, round) in ways where !way.takesNames && way.round == round { way.link.renew() }
    }
  }

  private func from(_ way: Computer) async throws -> Connected {
    do { return Connected(try await way.link.request("GET", "/api/connections")) } catch let e as LinkError where e.code == "route" {
      return Connected(old: try await way.link.request("GET", "/api/devices"), way: way.way.rawValue)
    }
  }

  private static func reason(_ e: any Error) -> String { (e as? LinkError)?.message ?? "Something went wrong. Try again." }

  // MARK: What is known

  /// A phone that may not manage, and any phone of an older computer, isn't told where a session is open: those that this phone sees are all there is then, open
  /// the way that it comes in. Their titles are always the ones of now. Who was there when the computer was last heard of may have left since.
  var known: Connected? {
    guard var known = said else { return nil }
    let now = way.sessions
    if known.isAll {
      for i in known.sessions.indices { if let s = now.first(where: { $0.id == known.sessions[i].sid }) { known.sessions[i].title = s.title } }
    } else { known.sessions = now.map { Connected.Shared(sid: $0.id, title: $0.title, folder: $0.folder, places: [way.way.rawValue]) } }
    if !isLive { for i in known.phones.indices where known.phones[i].isHere { (known.phones[i].isHere, known.phones[i].lastSeen) = (false, told) } }
    return known
  }

  private var isAble: Bool { isLive && said?.isAll == true }
  private var unchangeable: String { "\(at.begun(unless: computer.name)) isn't connected, so nothing can be changed there right now." }

  /// Why it can't say what is connected.
  public var problem: String? { isLive ? failed : nil }

  /// Above the lines.
  public var note: String? {
    guard let known else { return isLive && failed == nil ? "Asking \(at) what is connected…" : nil }
    if !isLive { return "How it was \(told.dayAndTime), when \(at) was connected:" }
    if known.isOld { return "slash-rc on \(at) is older than this app. Update it there to see everything that is connected, and to end it from here." }
    return known.isEmpty ? "Nothing is shared \(known.isAll ? "" : "with this phone ")right now." : nil
  }

  /// Below them.
  public var others: String? {
    switch known?.others ?? 0 {
    case 0: nil
    case 1: "One more session is shared, but not through slash-rc Cloud. This phone doesn't see it."
    case let n: "\(n) more sessions are shared, but not through slash-rc Cloud. This phone doesn't see them."
    }
  }

  /// This phone, as the computer lists it, or as far as it knows itself.
  private func me(_ known: Connected?) -> Connected.Device {
    known?.phones.first(where: \.isMe) ?? Connected.Device(id: "me", name: computer.pairedAs.isEmpty ? phone.name : computer.pairedAs, created: nil, isMe: true)
  }
  private var lastConnected: String { said == nil ? "Not connected" : "Last connected \(told.day)" }

  /// The phones and the chat apps.
  public var lines: [Line] {
    guard let known else { return isLive ? [] : [Line(id: "me", name: me(nil).title, says: lastConnected)] }
    let phones = known.phones.filter(\.isMe) + known.phones.filter { !$0.isMe }
    return phones.map { Line(id: $0.isMe ? "me" : $0.id, name: $0.title, says: known.line(of: $0)) } + known.chats.map { Line(id: "chat-\($0.id)", name: $0.name, says: known.line(of: $0, at: at)) }
  }

  // MARK: A phone or a chat app

  /// Nil if there is no such thing any more.
  public func thing(_ id: String) -> Thing? {
    let known = known, named = [("Computer", [computer.name.isEmpty ? "Computer" : at])]
    if id == "me" {
      let p = me(known), facts = known?.facts(of: p) ?? [("Paired on", computer.since.map { [$0.inFull] } ?? []), ("Connection", [lastConnected])].filter { !$0.1.isEmpty }
      return Thing(title: p.title, facts: named + facts, ends: ("Unpair this phone", false, nil))
    }
    guard let known else { return nil }
    if let p = known.phones.first(where: { $0.id == id }) {
      var thing = Thing(title: p.name, facts: named + known.facts(of: p))
      if isAble {
        if p.isOwn, p.ways.contains("cloud") { thing.note = "It can see, open and end everything that is connected to \(at), as this phone can." }
        thing.ends = ("Remove \(p.name.cut(Connected.name)) from \(short)", busy.contains(p.id), removes(p, known))
      } else if known.isAll { thing.note = unchangeable } else {
        (thing.note, thing.command) = ("To remove it, type this in a terminal on the computer:", "~/.slash-rc/slash-rc unpair \(p.id)")
      }
      return thing
    }
    guard let c = known.chats.first(where: { "chat-\($0.id)" == id }) else { return nil }
    let (some, hidden) = known.reached([c.id])
    var thing = Thing(title: c.name, facts: named + [
      ("Connection", [Connected.state(c.state)]), ("Let in", c.people.isEmpty ? ["Nobody"] : c.people.map { p in p.lastSeen.map { "\(p.name), last here \($0.day)" } ?? p.name }),
    ] + (c.readers.isEmpty ? [] : [("Who can read it", [c.readers])]) + (some.isEmpty ? [("Sessions", [hidden ? "None that this phone sees" : "None right now"])] : []))
    thing.sessions = some.map { s in
      Line(id: s.sid, name: s.title, says: s.isSeen ? s.folder : "Not open on this phone", does: isAble ? "Disconnect" : nil, isBusy: busy.contains("\(s.sid) \(c.id)"), asks: { self.leaves(s, c, known) })
    }
    if !isLive { thing.note = unchangeable } else if c.state == "refused" || c.people.isEmpty { thing.note = "To use it again, type /slash-rc \(c.id) on \(at). It says what to do." }
    if isAble, !c.people.isEmpty { thing.ends = ("Disconnect \(c.name) from \(short)", busy.contains(c.id), closes(c, some, hidden)) }
    return thing
  }

  // MARK: Where one session is open

  /// What to say in place of the lines, or below them.
  public func places(of sid: String) -> (lines: [Line], note: String?) {
    let known = known, able = isAble
    var all: [Line] = []
    if let known, known.isAll, let s = known.sessions.first(where: { $0.sid == sid }) {
      let there = known.phones.filter { $0.ways.contains(where: s.places.contains) }, sorted = there.filter(\.isMe) + there.filter { !$0.isMe }, command = tool(sid).command
      func line(_ key: String, _ name: String, _ says: String, _ does: String?, _ asks: @escaping @MainActor () -> Question) {
        all.append(Line(id: key, name: name, says: says, does: able ? does : nil, isBusy: busy.contains("\(sid) \(key)"), asks: asks))
      }
      line("phones", "Your phones", there.isEmpty ? "Not open there" : Connected.several(sorted.map { $0.isMe ? "This phone" : $0.name }), there.isEmpty ? nil : "Disconnect") { self.leaves(s, nil, known) }
      for c in known.chats {
        let isOn = s.places.contains(c.id), can = c.state != "refused" && !c.people.isEmpty, by = known.phones.first { $0.id == s.opened[c.id] }
        let thread = ["\(c.people.count == 1 ? "A thread" : "Threads") for \(Connected.several(c.people.map(\.name)))", by.map { "opened from \($0.isMe ? "this phone" : $0.name.cut(Connected.name))" }, c.state == "connecting" ? "connecting…" : nil]
        let says = !can ? known.line(of: c, at: at, command: command) : isOn ? thread.compactMap(\.self).joined(separator: ", ") : "Set up on \(at)"
        line(c.id, c.name, says, isOn ? "Disconnect" : can && !s.isOver ? "Connect" : nil) { isOn ? self.leaves(s, c, known) : self.joins(s, c) }
      }
      let rest = Connected.apps.map(\.0).filter { id in !known.chats.contains { $0.id == id } }
      if let first = rest.first, !s.isOver {
        let more = rest.dropFirst().map(\.self).listed("or")
        all.append(Line(id: "rest", name: known.chats.isEmpty ? "Chat apps" : "Other chat apps", says: "Not set up yet. Type \(command) \(first) on \(at)\(more.isEmpty ? "" : ", or \(more) in its place")."))
      }
    }
    let begun = at.begun(unless: computer.name)
    let note = !isLive ? "\(begun) isn't connected, so \(all.isEmpty ? "it can't say where this session is open" : "nothing can be changed there") right now."
      : known?.isOld == true ? "slash-rc on \(at) is older than this app. Update it there to see where this session is open."
      : !all.isEmpty ? nil : failed ?? (known.map { !$0.isAll } == true ? "\(begun) doesn't tell this phone where else this session is open." : "Asking \(at) where it is open…")
    return (all, note)
  }

  private func tool(_ sid: String) -> Tool { way.sessions.first { $0.id == sid }?.tool ?? Tool() }

  // MARK: Ending something, and opening a session in a chat app

  /// A button of a line was tapped.
  public func ask(_ line: Line) { if !line.isBusy, let asks = line.asks { question = asks() } }

  /// Yes. It goes out once, on the connection that is open now.
  public func does(_ q: Question) async {
    guard busy.insert(q.key).inserted else { return }
    outcome = nil
    var got = Outcome()
    do {
      for one in q.requests { got.add(try await phone.manage(computer, one.method, one.path, one.body)) }
      if got.isUnwritten { tells("Your computer couldn't write that down", "\(q.undone) Is the disk full?", isError: true, q) } else if let (title, text) = q.done(got) { tells(title, text, isError: false, q) }
      question = q.then(got)
    } catch {
      let e = error as? LinkError
      tells(q.failed, e?.unsure == true ? "\(Self.reason(error)) Once this phone is connected again, it shows here what is." : Self.reason(error), isError: true, q)
    }
    busy.remove(q.key)
    ask()
  }

  private func tells(_ title: String, _ text: String, isError: Bool, _ q: Question) {
    let toast = Toast(title: title, text: text, isError: isError)
    if places > 0, !q.endsSheet || isError { outcome = toast } else { phone.show(toast) }
  }

  /// Before somebody who was let in to watch is let in no more.
  public func removes(_ g: Guest) -> Question {
    Question(
      title: "Remove \(g.handle) from \(short)?", text: "They’re out at once, on all their phones, and see nothing there any more. To come back they need a new number.", yes: "Remove", key: g.id,
      requests: [("DELETE", "/api/guests/\(g.id)", [:])], endsSheet: true, done: { _ in ("Removed", "\(g.handle) sees nothing on \(self.short) any more.") },
      undone: "\(g.handle) is out, and would be let in again after a restart of slash-rc.", failed: "Couldn’t remove \(g.handle)")
  }
  /// Something there can be changed from this phone, right now.
  public var changes: Bool { isAble }

  private func removes(_ p: Connected.Device, _ known: Connected) -> Question {
    let who = p.name.cut(Connected.name), at = short, opened = known.opened(by: p.id)
    let twin = known.hasTwin(p) ? "This is the one that was paired \(p.created?.day ?? "before"), \(p.last). " : "", closes = opened.isEmpty ? "" : " What it has opened in a chat app closes with it: \(opened.listed())."
    return Question(
      title: "Remove \(who) from \(at)?", text: "\(twin)It won't see or control any session there until it is paired again with a new code.\(closes)", yes: "Remove", key: p.id,
      requests: [("DELETE", "/api/devices/\(p.id)", [:])], endsSheet: true, done: { ("Removed", "\(who) can't see or control anything on \(at) any more.\($0.closedToo)") },
      undone: "\(who) is removed. It would be back after a restart of slash-rc.", failed: "Couldn't remove \(who)", then: { [self] in removesToo(who, $0.letIn, known) })
  }

  /// The phones that one has let in stay when it is removed. Whoever has lost that one wants to be asked about them, as somebody else may have let them in.
  private func removesToo(_ by: String, _ phones: [(id: String, name: String)], _ known: Connected) -> Question? {
    guard let first = phones.first else { return nil }
    let at = short, names = Connected.several(phones.map(\.name)), isOne = phones.count == 1
    let since = phones.map { p in "\(p.name.cut(Connected.name))\(known.phones.first { $0.id == p.id }?.created.map { " \($0.dayAndTime)" } ?? "")" }.listed()
    return Question(
      title: isOne ? "Remove \(names) too?" : "Remove \(phones.count) more phones?",
      text: "\(by) let in \(since). \(isOne ? "It's" : "They're") still in. If you removed \(by) because you've lost it, remove \(isOne ? "it" : "them") as well.", yes: "Remove", key: first.id,
      requests: phones.map { ("DELETE", "/api/devices/\($0.id)", [:]) }, endsSheet: true, done: { ("Removed", "\(names) can't see or control anything on \(at) any more.\($0.closedToo)") },
      undone: "\(names): removed. \(isOne ? "It" : "They") would be back after a restart of slash-rc.", failed: "Couldn't remove \(names)", then: { [self] in removesToo(names, $0.letIn, known) })
  }

  /// `c`: the chat app, or nil for the phones.
  private func leaves(_ s: Connected.Shared, _ c: Connected.Chat?, _ known: Connected) -> Question {
    let what = s.title.cut(Connected.name), tool = tool(s.sid), at = at
    func isOnPhones(_ s: Connected.Shared) -> Bool { s.places.contains { $0 == "home" || $0 == "cloud" } }
    let isLast = known.others == 0 && !known.sessions.contains { $0.sid != s.sid && isOnPhones($0) }
    let stays = (c != nil && isOnPhones(s) ? ["on your phones"] : []) + known.chats.filter { $0.id != c?.id && s.places.contains($0.id) }.map { "in \($0.name)" }
    let back = isLast ? " Nothing else there is open on your phones, so they can't reach \(at) again until you type \(tool.command) cloud there." : " To have it on your phones again, type \(tool.command) cloud there."
    return Question(
      title: "Disconnect \(what) from \(c?.name ?? "your phones")?",
      text: "\(stays.isEmpty ? "It isn't open anywhere else, so this ends sharing it." : "It stays open \(stays.listed()).") \(tool.who) keeps working on \(at).\(c == nil ? back : "")", yes: "Disconnect", key: "\(s.sid) \(c?.id ?? "phones")",
      requests: [("POST", "/api/sessions/\(s.sid)/places", ["place": .text(c?.id ?? "phones"), "on": false])], done: { _ in c.map { ("Disconnected", "\(what) isn't open in \($0.name) any more.") } },
      undone: "It's disconnected. It would be open there again after a restart of slash-rc.", failed: "Couldn't disconnect it")
  }

  private func joins(_ s: Connected.Shared, _ c: Connected.Chat) -> Question {
    let what = s.title.cut(Connected.name)
    return Question(
      title: "Connect \(what) to \(c.name)?",
      text: "\(Connected.several(c.people.map(\.name))) will see its title, the last answer and everything from now on there, and can answer. What is posted stays there, and can be read by \(c.readers). It closes there when you disconnect it, or unpair this phone.",
      yes: "Connect", isGrave: false, key: "\(s.sid) \(c.id)", requests: [("POST", "/api/sessions/\(s.sid)/places", ["place": .text(c.id), "on": true])],
      done: { _ in ("Connected", "\(what) is open in \(c.name) now.") }, undone: "It's connected. It wouldn't be any more after a restart of slash-rc.", failed: "Couldn't connect it")
  }

  /// `hidden`: there may be sessions that this phone doesn't see.
  private func closes(_ c: Connected.Chat, _ some: [Connected.Shared], _ hidden: Bool) -> Question {
    let at = at, what = some.count == 1 ? some[0].title.cut(Connected.name) : "The \(some.count) sessions there"
    let ends = !some.isEmpty ? "\(what) won't be open in \(c.name) any more\(hidden ? ", and neither will any that this phone doesn't see" : "")." : hidden ? "If one is open there that this phone doesn't see, it won't be any more." : ""
    return Question(
      title: "Disconnect \(c.name) from \(short)?", text: "\(ends.isEmpty ? "" : "\(ends) Nothing stops on \(at). ")Nobody can use slash-rc from \(c.name) until somebody types /slash-rc \(c.id) on \(at).", yes: "Disconnect", key: c.id,
      requests: [("POST", "/api/chats/\(c.id)", ["on": false])], done: { _ in ("Disconnected", "Nobody gets to \(at) from \(c.name) any more.") },
      undone: "\(c.name) is disconnected. It would be back after a restart of slash-rc.", failed: "Couldn't disconnect \(c.name)")
  }

  /// What closes when this phone is unpaired there, for the question before that.
  public var closing: String {
    guard let known else { return "" }
    let me = me(known).id, opened = known.opened(by: me), stay = known.phones.filter { $0.by?.id == me }, isOne = stay.count == 1
    return [
      opened.isEmpty ? nil : "What it has opened in a chat app closes with it: \(opened.listed()).",
      stay.isEmpty ? nil : "\(Connected.several(stay.map(\.name))) \(isOne ? "stays" : "stay") in, though this phone let \(isOne ? "it" : "them") in. Remove \(isOne ? "it" : "them") first if \(isOne ? "it" : "they") should go too.",
    ].compactMap(\.self).joined(separator: " ")
  }

  // MARK: "Stop sharing"

  /// A phone that may manage ends a session everywhere, and so does any phone of an older computer. Another one ends only the way that it comes in, and one that
  /// has got away from home by a tap both of them when it comes from there.
  public func stopping(_ session: Session, on c: Computer) -> (button: String, title: String, text: String) {
    let way = c.way == .cloud ? c.entry.from == nil ? "through slash-rc Cloud" : "at home and through slash-rc Cloud" : "at home"
    let after = "\(session.tool.who) keeps working on the computer. Type \(session.tool.command) there to share it again."
    if known?.isAll == true || known?.isOld == true { return ("Stop sharing it everywhere", "Stop sharing this session?", "No phone and no chat app sees it any more. \(after)") }
    return ("Stop sharing it \(way)", "Stop sharing this session \(way)?", "No phone sees it \(way) any more. If it is open in another way too, it stays open there. \(after)")
  }

  // MARK: "Manage … from this phone"

  /// Whether there is more to see there. The computer tells this phone of no more than its own sessions, because nobody has said that the phone is theirs. For one that
  /// comes in at home only a number would change nothing.
  public var isLimited: Bool { isLive && said.map { !$0.isOld && !$0.isAll } == true && (way.way == .cloud || phone.partner(of: computer) != nil) }
  public var manage: String { "Manage \(short) from this phone" }
  public var why: String { "To see and end everything that is connected to \(at), say there that this phone is yours." }
  public var gives: String { "Do this only with a phone of your own: it can then \(Words.canDo(short))." }
  public var typeThere: String { "Type this in a session on \(short):" }

  /// Has the computer make a number for this phone. Whether it was typed is what it says next of what is connected.
  public func number() async {
    let new = Own()
    own = new
    var got = new
    do {
      got.number = try await phone.manage(computer, "POST", "/api/own", [:])["number"].text
      got.at = .now
    } catch { got.error = Self.reason(error) }
    guard own == new else { return }
    own = got
    ask()
  }
  public func forgetNumber() { own = nil }

  /// `isOver`: what the computer was asked after it had made the number doesn't have it any more. It was typed wrong three times, or its time is up.
  public var owning: (number: String?, says: String, isError: Bool, again: String?) {
    let isOver = own?.at.map { askedAt > $0 } == true && said?.waits != true
    if let error = own?.error { return (nil, error, true, "Try again") }
    if isOver { return (nil, "That number isn't good any more.", false, "Get a new number") }
    guard let number = own?.number else { return (nil, "Asking \(short) for a number…", false, nil) }
    return (number, isLive ? "Waiting for \(short)… The number works once, for 10 minutes." : "\(at.begun(unless: computer.name)) isn't connected right now. The number counts all the same once it is typed there.", false, nil)
  }

  private func owned() {
    guard own != nil, said?.isAll == true else { return }
    own = nil
    phone.show(Toast(title: "This phone manages \(short) now", text: "Everything that is connected to it shows here."))
  }
}

private extension String {
  /// A name stays as it is there.
  func begun(unless name: String) -> String { name.isEmpty ? begun : self }
}

extension Phone {
  /// What is connected to a computer.
  public func connections(of c: Computer) -> Connections {
    let c = machines.first { $0 === c || partner(of: $0) === c } ?? c
    if let known = connected[c.id] { return known }
    let new = Connections(c, self)
    connected[c.id] = new
    return new
  }

  /// Changes something there. On the way that this phone has at home the computer takes that only from there, so it goes through Cloud otherwise.
  /// A session goes by the way that it came: over the other one the computer may not show it to this phone.
  func manage(_ c: Computer, _ method: String, _ path: String, _ body: JSON, timeout: Duration = .seconds(15)) async throws -> JSON {
    let way = c.live && path.hasPrefix("/api/sessions/") ? c : front(of: c)
    do { return try await way.decisive(method, path, body, timeout: timeout) } catch let e as LinkError where e.status == 403 && e.code == "network" {
      guard let other = partner(of: way), other.live else { throw e }
      return try await other.decisive(method, path, body, timeout: timeout)
    }
  }

  // MARK: A phone that has come in

  /// One that another phone has let in is said above the lists until somebody has looked, so that none comes in unnoticed. The same one at several computers is
  /// said once.
  public struct Newcomer: Identifiable, Sendable, Equatable {
    public let name: String
    /// "was let in by iPhone at 2:02 PM, on den and studio."
    public let says: String
    let which: [Fresh]
    public var id: String { which.map { "\($0.computer) \($0.id)" }.joined(separator: ",") }
    /// Where the first of them is found.
    public var computer: String { which[0].computer }
    public var phone: String { which[0].id }
  }
  struct Fresh: Sendable, Equatable { let computer, id, name, by: String, at: Date? }

  /// What was there when this phone first asked is nothing new.
  func meets(_ known: Connected, at c: Computer) {
    guard let met = c.entry.met else { return c.met(known.phones.map(\.id)) }
    let me = known.phones.first(where: \.isMe)?.id
    let new = known.phones.filter { p in p.by != nil && p.by?.id != me && !p.isMe && !met.contains(p.id) }.map { Fresh(computer: c.id, id: $0.id, name: $0.name, by: $0.by?.name ?? "", at: $0.created) }
    let all = fresh.filter { $0.computer != c.id } + new
    if all != fresh { fresh = all }
  }

  public var newcomers: [Newcomer] {
    var groups: [[Fresh]] = []
    for one in fresh where computers.contains(where: { $0.id == one.computer }) {
      if let i = groups.firstIndex(where: { $0[0].name == one.name && $0[0].by == one.by }) { groups[i].append(one) } else { groups.append([one]) }
    }
    return groups.map { which in
      let names = which.compactMap { one in computers.first { $0.id == one.computer }.map { name(of: $0).cut(Connected.name) } }.sorted()
      return Newcomer(name: which[0].name.cut(Connected.name), says: "was let in\(which[0].by.isEmpty ? "" : " by \(which[0].by.cut(Connected.name))")\(which[0].at.map { " \($0.dayAndTime)" } ?? ""), on \(names.listed()).", which: which)
    }
  }

  /// Somebody has looked at it, or says that they know.
  public func sees(_ new: Newcomer) {
    for one in new.which { if let c = computers.first(where: { $0.id == one.computer }) { c.met((c.entry.met ?? []) + [one.id]) } }
    fresh.removeAll(where: new.which.contains)
  }
}

// A phone without a screen, for tests in other languages: the app's own model, driven by lines of JSON on standard input.
//
// {"id": 1, "do": "pair", …} is answered with {"id": 1, "ok": …} or {"id": 1, "error": {…}}. What happens meanwhile comes in lines
// without an id. ios/test/phone.mjs is the other end.
import Foundation
import SlashRCKit

/// Several phones can be played at once: "as" in a line says which one it is for.
var phones: [String: Phone] = [:]

/// What each has kept, for the next start, the iOS that it runs on if it is to have notifications, and what it signs in with.
var kept: [String: Store] = [:]
var systems: [String: Played] = [:]
var windows: [String: Window] = [:]

private func line(_ l: Connections.Line) -> JSON { [.text(l.id), .text(l.name), .text(l.says), JSON(l.does)] }

func phone(_ m: JSON) -> Phone {
  let who = m["as"].text ?? ""
  if let known = phones[who] { return known }
  let keys = kept[who] ?? Store(), window = windows[who], new = Phone(name: window?.name ?? "Phone", keys: keys, bell: systems[who]?.bell(), account: window.flatMap { Account($0.service, app: $0.app, $0, ways: [.apple, .github]) })
  kept[who] = keys
  new.hurried = true
  new.onAdded = {
    lastPaired[who] = $0.id
    follow($0, who)
  }
  phones[who] = new
  return new
}

/// The Keychain, and whether it takes anything.
final class Store: KeyStore, @unchecked Sendable {
  private let keys = MemoryKeys()
  var isShut = false
  func entries() -> [String: Data] { keys.entries() }
  func save(_ data: Data, as name: String) throws { if isShut { throw LinkError(message: "This phone is locked.") } else { keys.save(data, as: name) } }
  func remove(_ name: String) { keys.remove(name) }
}

/// What iOS, the person in front of it and Apple do about notifications.
final class Played: Bell.System {
  let service: PushService
  var allows: Bool? // what the person has said to iOS
  var answers = true // what they say once they are asked
  var token: Data? // what Apple gives. Nil: it can't be reached
  var refusal: String?
  var days = 0.0 // that have passed
  var did: [String] = []
  private weak var made: Bell?

  init(_ service: PushService) { self.service = service }

  func bell() -> Bell {
    let bell = Bell(service, self, isDevelopment: false)
    bell.now = { [unowned self] in .now + days * 86400 }
    bell.patience = .seconds(1)
    made = bell
    return bell
  }

  func isAllowed() async -> Bool? { allows }
  func ask() async {
    did.append("ask")
    allows = allows ?? answers
  }
  func register() {
    did.append("register")
    if let refusal { made?.refused(refusal) } else if let token { made?.arrived(token) }
  }
  func unregister() { did.append("unregister") }
  func clear() { did.append("clear") }
}

/// The window for signing in, with somebody in front of it: what it opens is said, and a line says what came of it.
final class Window: Account.System {
  let service: String, app: String, name: String, who: String
  private var waits: CheckedContinuation<String, any Error>?

  init(_ service: String, app: String, name: String, _ who: String) { (self.service, self.app, self.name, self.who) = (service, app, name, who) }

  func open(_ page: URL) async throws -> URL { URL(string: try await opened("page", page.absoluteString))! }
  func askApple(nonce: String) async throws -> String { try await opened("nonce", nonce) }

  private func opened(_ what: String, _ it: String) async throws -> String {
    let opened: JSON = ["as": .text(who), "e": "window"]
    say(opened.with(what, .text(it)))
    return try await withCheckedThrowingContinuation { waits = $0 }
  }
  /// Nil: somebody has closed it.
  func ends(with came: String?) {
    let old = waits
    waits = nil
    if let came { old?.resume(returning: came) } else { old?.resume(throwing: Account.Closed()) }
  }
}

func account(_ m: JSON) throws -> Account {
  guard let account = phone(m).account else { throw LinkError(message: "This phone was built without an account service.", code: "account") }
  return account
}

/// The app isn't there any more, and neither is what it had open.
func quit(_ who: String) {
  phones.removeValue(forKey: who)?.computers.forEach { $0.link.stop() }
  windows[who]?.ends(with: nil)
}

func bell(_ m: JSON) throws -> Bell {
  guard let bell = phone(m).bell else { throw LinkError(message: "This phone has no notifications.", code: "bell") }
  return bell
}

var said = Bytes()

/// What is said in one go comes out in one go.
func say(_ line: JSON) {
  if said.isEmpty { Task { flush() } }
  said += line.bytes + [10]
}

func flush() {
  FileHandle.standardOutput.write(Data(said))
  said = []
}

/// The one it paired with last, unless the line names another.
var lastPaired: [String: String] = [:]
func computer(_ m: JSON) throws -> Computer {
  let on = m["on"].text ?? lastPaired[m["as"].text ?? ""]
  guard let c = phone(m).computers.first(where: { $0.id == on }) else { throw LinkError(message: "This phone isn't paired.", code: "unpaired") }
  return c
}

func conversation(_ m: JSON) throws -> Conversation {
  guard let c = phone(m).conversation else { throw LinkError(message: "No session is on screen.", code: "screen") }
  return c
}

func follow(_ c: Computer, _ who: String) {
  let about: JSON = ["as": .text(who), "on": .text(c.id)]
  say(about.with("e", "added").with("entry", c.entry.json))
  c.onEvent = { event, data, change in
    say(about.with("e", .text(event)).with("data", data).with("change", change.map(described) ?? .null))
  }
}

func described(_ change: SessionCopy.Change) -> JSON {
  ["reset": .bool(change.reset), "put": .list(change.put.map(\.json)), "del": .list(change.del.map { .text($0) }), "gap": .bool(change.gap)]
}

/// What tests wait for and nothing announces.
func facts(_ c: Computer) -> JSON {
  ["tries": JSON(c.link.tries), "paired": .bool(c.link.paired), "stream": .text((c.link as? HomeLink)?.stream ?? "")]
}

func shown(_ e: Exact) -> JSON { .text(e.parts.map { $0.kind == .text || $0.label.isEmpty ? $0.text : "[\($0.label)]" }.joined()) }

func list(_ texts: [String]) -> JSON { .list(texts.map { .text($0) }) }

func ids(_ pictures: [Picture]) -> JSON { .list(pictures.map { .text($0.id) }) }

func shown(_ s: Shown) -> JSON {
  func file(_ f: SentFile) -> JSON {
    ["id": .text(f.id), "name": .text(f.name), "kind": .text("\(f.kind)"), "about": .text(f.about), "gone": .text(f.gone), "extent": f.extent.map { [JSON($0.width), JSON($0.height)] } ?? .null]
  }
  return [
    "caption": .text(s.caption), "scenes": .list(s.scenes.map(file)), "files": .list(s.files.map(file)), "more": .text(s.more),
    "page": s.page.map { ["title": .text($0.title), "url": .text($0.url.absoluteString), "about": .text($0.about)] } ?? .null,
  ]
}

/// What is on the screen.
func screen(_ c: Conversation) -> JSON {
  func message(_ m: Message) -> JSON { ["id": .text(m.id), "kind": "message", "text": .text(m.text), "pictures": ids(m.pictures), "state": .text(m.state.rawValue), "words": .text(m.words(c.tool)), "back": .bool(m.canTakeBack), "author": JSON(m.author)] }
  func record(_ r: Record) -> JSON { ["id": .text(r.id), "kind": .text(r.kind?.rawValue ?? ""), "text": .text(r.text), "author": JSON(r.author), "pictures": ids(r.pictures), "thought": .bool(r.isThought), "name": .text(r.name), "does": .text(r.does), "state": .text(r.state), "sign": .text("\(r.sign)"), "says": r.kind == .tool ? .text(Line([r], isOpen: false).spoken) : .null, "shown": r.kind == .shown ? shown(r.shown) : .null] }
  func line(_ item: Conversation.Item) -> JSON {
    switch item {
    case .said(let r): record(r)
    case .steps(let calls): ["id": .text(item.id), "kind": "steps", "calls": .list(calls.map(record))]
    case .message(let m): message(m)
    case .order(let o): ["kind": "order", "text": .text(o.words)]
    case .suggestion(let x): ["kind": "suggestion", "text": .text(x.text), "state": .text(x.words(c.session?.shared?.owner ?? ""))]
    case .asked(let r): ["kind": "asked", "text": .text(c.words(for: r))]
    }
  }
  let items = c.items.map(line)
  let cards = c.cards.map { card -> JSON in
    card.settleNow()
    return [
      "id": .text(card.id), "kind": .text(card.kind.rawValue), "title": shown(card.title), "gist": card.request.map { shown($0.gist) } ?? .null, "current": .bool(card === c.current), "open": .bool(card.canChoose), "sending": .bool(card.sending),
      "whole": .bool(card.isWhole), "rule": .bool(card.hasRule), "hasStop": .bool(card.hasStop), "warnings": .list(card.warnings.map(shown)), "status": .text(card.status()), "problem": JSON(card.problem), "ending": JSON(card.ending?.words),
      "blocks": .list(card.request?.blocks.map { shown($0.text) } ?? []), "questions": .list(card.questions.map { shown($0.text) }), "page": JSON(card.page),
      "answers": .list(card.answers.map { ["picked": .list($0.picked.sorted().map { JSON($0) }), "words": .text($0.words), "pictures": ids($0.pictures)] }),
    ]
  }
  return [
    "session": .text(c.id), "on": .text(c.computer.id), "one": JSON(abs(ObjectIdentifier(c).hashValue) >> 12), "ready": .bool(c.ready), "stopped": .bool(c.stopped), "items": .list(items), "latest": .text(c.latest), "cards": .list(cards),
    "draft": .text(c.draft), "pictures": .list(c.pictures.map { ["id": .text($0.id), "ready": .bool($0.whole != nil)] }), "takesPictures": .bool(c.takesPictures), "hint": .text(c.hint), "note": JSON(c.note), "sends": .text(c.sends), "canSend": .bool(c.canSend), "stops": .bool(c.stops), "deaf": .bool(c.isDeaf), "live": c.live.map { .text($0.words(at: .now)) } ?? .null,
    "top": .text(c.top.words), "talk": .list(c.talk.map { item in let l = line(item); return [l["kind"], .text(l["text"].text ?? "")] }), "guest": .bool(c.isGuest), "clearing": .bool(c.isClearing), "suggestions": .list(c.suggestions.map(suggested)), "orders": .list(c.orders.map(ordered)), "watched": .list(c.watched.map { .text($0.json["ask"].text ?? "") }),
    "doubt": c.doubt.map { d in .list([.text(d.title)] + (d.now.map { [shown($0.title), shown($0.gist)] } ?? []) + [.text(d.line), .text(d.button)]) } ?? .null,
  ]
}

func suggested(_ s: Suggestion) -> JSON { ["id": .text(s.id), "text": .text(s.text), "marked": JSON(s.marked), "user": .text(s.user), "state": .text(s.state.rawValue), "command": JSON(s.command)] }
func ordered(_ o: Order) -> JSON {
  ["id": .text(o.id), "do": .text(o.what.rawValue), "name": .text(o.name), "state": .text(o.state.rawValue), "mine": .bool(o.isMine), "became": .text(o.became), "text": .text(o.text), "error": .text(o.error), "other": .bool(o.isOther), "ran": .text(o.ran), "to": JSON(o.to)]
}
func went(_ reply: Reply) -> JSON {
  switch reply {
  case .done: "done"
  case .asks(let words): ["asks": .text(words)]
  case .failed(let words): ["failed": .text(words)]
  }
}
/// A session in the list, with what people have to do with it.
func listed(_ s: Session) -> JSON {
  [
    "id": .text(s.id), "title": .text(s.title), "given": JSON(s.given), "called": JSON(s.called), "orders": JSON(s.orders?.rawValue), "state": .text(s.state.rawValue), "waits": JSON(s.waits?.kind.rawValue),
    "watchers": .list(s.watchers.map { [.text($0.handle), $0.isAll ? "all" : "from now on", $0.isHere ? "here" : "away"] }),
    "shared": s.shared.map { ["owner": .text($0.owner), "computer": .text($0.computer), "all": .bool($0.isAll), "since": .bool($0.since != nil), "suggests": .bool($0.suggests)] } ?? .null,
  ]
}
func suggestion(_ m: JSON) throws -> Suggestion {
  guard let one = try conversation(m).suggestions.first(where: { $0.text == m["text"].text }) else { throw LinkError(message: "There is no such suggestion.", code: "suggestion") }
  return one
}
func place(_ m: JSON) throws -> Place { Place(computer: try computer(m).id, session: m["session"].text ?? "atlas") }

func choice(_ m: JSON) -> Card.Choice {
  switch m["choice"].text {
  case "allow": .allow
  case "session": .session
  case "deny": .deny
  case "leave": .leave
  default: .answer
  }
}

func act(_ m: JSON) async throws -> JSON {
  switch m["do"].text {
  // As the person would.
  case "pair":
    let phone = phone(m)
    phone.name = m["name"].text ?? "Phone"
    phone.relay = m["relay"].text
    let (computer, known) = try await phone.use(m["code"].text ?? "") { number, computer in say(["as": m["as"], "e": "number", "number": JSON(number), "computer": .text(computer)]) }
    return ["on": .text(computer.id), "known": .bool(known)]
  // As the app does, however often it is told to.
  case "scan":
    let phone = phone(m)
    (phone.name, phone.relay) = (m["name"].text ?? "Phone", m["relay"].text)
    for _ in 0..<(m["times"].int ?? 1) {
      phone.pair(m["code"].text ?? "")
      try await Task.sleep(for: .milliseconds(1))
    }
  case "pairing":
    return switch phone(m).pairing {
    case nil: .null
    case .asks(let words): ["asks": .text(words)]
    case .talking, .again: "talking"
    case .number(let digits, _): ["number": .text(digits)]
    case .failed(let why, let again, _): ["failed": .text(why), "again": .bool(again)]
    }
  case "open":
    let c = try computer(m)
    if m["fresh"].bool == true {
      c.show(nil)
      c.forgetCopies()
    }
    phone(m).place = m["session"].text.map { Place(computer: c.id, session: $0) }
  case "screen": return try screen(conversation(m))
  case "type": try conversation(m).draft = m["text"].text ?? ""
  // `text`: typed now, about what is open. Without it, what is in the box goes.
  case "send":
    let c = try conversation(m)
    c.open?.settleNow() // nobody has to wait here for buttons that have just moved
    if let text = m["text"].text {
      c.draft = ""
      c.draft = text
    }
    await c.send(allTheSame: m["sure"].bool == true ? c.doubt : nil)
  // Pictures, from files on this computer. "choosing": somebody goes to choose some, and what they had seen by then comes back, to be given
  // with them.
  case "choosing": return .text(try conversation(m).subject)
  case "attach": try conversation(m).add(m["files"].list.compactMap(\.text).map { file in { try Data(contentsOf: URL(filePath: file)) } }, about: m["about"].text)
  case "take out":
    let c = try conversation(m)
    c.pictures.filter { $0.id == m["picture"].text }.forEach(c.takeOut)
  case "look":
    let c = try conversation(m)
    let all = c.pictures + c.items.flatMap { item -> [Picture] in
      switch item {
      case .said(let r): r.pictures + r.shown.scenes.map(\.picture)
      case .message(let m): m.pictures
      case .steps(let calls): calls.flatMap(\.pictures)
      default: []
      }
    }
    guard let picture = all.first(where: { $0.id == m["picture"].text }) else { throw LinkError(message: "There is no such picture.", code: "picture") }
    let size: Picture.Size = m["whole"].bool == true ? .whole : m["middle"].bool == true ? .middle : .small
    let seen = try await c.look(at: picture, size, isAsked: m["unasked"].bool != true), shown = await seen.image()
    return ["small": JSON(seen.small?.count ?? 0), "middle": JSON(seen.middle?.count ?? 0), "whole": JSON(seen.whole?.base64EncodedString()), "shown": shown.map { [JSON($0.width), JSON($0.height)] } ?? .null]
  // A file that the tool has sent: where it lies by then, and how far it was in between. "stop": after so many milliseconds somebody has had enough.
  case "fetch":
    let c = try conversation(m), files = c.items.flatMap { item -> [SentFile] in if case .said(let r) = item { r.shown.files + r.shown.scenes } else { [] } }
    guard let file = files.first(where: { $0.id == m["file"].text }) else { throw LinkError(message: "There is no such file.", code: "file") }
    var told: [JSON] = []
    let task = Task { try await c.fetch(file) { told.append(JSON($0)) } }
    if let ms = m["stop"].int { Task { try? await Task.sleep(for: .milliseconds(ms)); task.cancel() } }
    return ["path": .text(try await task.value.path(percentEncoded: false)), "told": .list(told)]
  case "cancel": try conversation(m).cancel()
  case "again", "discard":
    let c = try conversation(m)
    for case .message(let message) in c.items where message.id == m["message"].text { await m["do"].text == "again" ? c.sendAgain(message) : c.discard(message) }
  case "choose":
    guard let card = try conversation(m).cards.first(where: { $0.id == m["card"].text }) else { throw LinkError(message: "There is no such card.", code: "card") }
    for (page, a) in m["answers"].list.enumerated() {
      card.turn(to: page)
      a["picked"].list.compactMap(\.int).forEach(card.pick)
      if let words = a["other"].text { card.write(words) }
    }
    card.settleNow()
    if m["choice"] == "stop" { return await { await card.stop(); return true }() }
    return JSON(await card.choose(choice(m)))
  case "pick": try conversation(m).cards.first { $0.id == m["card"].text }?.pick(m["option"].int ?? 0)
  case "rewrite": try conversation(m).cards.first { $0.id == m["card"].text }?.rewrite()
  case "turn":
    let c = try conversation(m)
    for card in c.cards where card.id == m["card"].text { if let page = m["page"].int { card.turn(to: page) } else { c.turn(to: card) } }
  case "stop": try await conversation(m).stop()
  case "earlier": try await conversation(m).loadEarlier()
  case "output":
    let c = try conversation(m)
    guard let call = c.copy.records[m["call"].text ?? ""] else { return .null }
    return JSON(await c.output(of: call))
  case "stopSharing": try await conversation(m).stopSharing()
  // What is connected to a computer, what a sheet says of one of these, and where a session is open. "tap": a line there, and yes to what that asks.
  case "connections":
    let c = phone(m).connections(of: try computer(m))
    if m["ask"].bool == true { c.ask() }
    let own = c.owning
    return [
      "lines": .list(c.lines.map { [.text($0.id), .text($0.name), .text($0.says)] }), "note": JSON(c.note), "others": JSON(c.others), "problem": JSON(c.problem), "limited": .bool(c.isLimited), "closing": .text(c.closing),
      "own": c.own == nil ? .null : ["number": JSON(own.number), "says": .text(own.says), "again": JSON(own.again)],
    ]
  case "thing":
    guard let thing = phone(m).connections(of: try computer(m)).thing(m["thing"].text ?? "") else { return .null }
    return [
      "title": .text(thing.title), "facts": .list(thing.facts.map { [.text($0.0), list($0.1)] }), "sessions": .list(thing.sessions.map(line)), "note": JSON(thing.note), "command": JSON(thing.command),
      "ends": thing.ends.map { .text($0.words) } ?? .null,
    ]
  case "places":
    let (lines, note) = phone(m).connections(of: try computer(m)).places(of: m["sid"].text ?? "")
    return ["lines": .list(lines.map(line)), "note": JSON(note)]
  case "stopping":
    let c = try conversation(m)
    guard let session = c.session else { return .null }
    let says = phone(m).connections(of: c.computer).stopping(session, on: c.computer)
    return ["button": .text(says.button), "title": .text(says.title), "text": .text(says.text)]
  case "tap a line":
    let c = phone(m).connections(of: try computer(m)), lines = m["thing"].text.map { c.thing($0)?.sessions ?? [] } ?? c.places(of: m["sid"].text ?? "").lines
    if let line = lines.first(where: { $0.id == m["line"].text }) { c.ask(line) } else if m["line"].isNull { c.question = c.thing(m["thing"].text ?? "")?.ends?.question }
    return c.question.map { ["title": .text($0.title), "text": .text($0.text), "yes": .text($0.yes)] } ?? .null
  case "say yes":
    let c = phone(m).connections(of: try computer(m))
    guard let question = c.question else { throw LinkError(message: "Nothing was asked.", code: "asked") }
    c.places += m["sheet"].bool == true ? 1 : 0
    await c.does(question)
    let said = c.outcome
    c.places = 0
    return said.map { [.text($0.title), .text($0.text)] } ?? .null
  case "own number": await phone(m).connections(of: try computer(m)).number()
  case "newcomers":
    let all = phone(m).newcomers
    if m["seen"].bool == true { all.forEach(phone(m).sees) }
    return .list(all.map { [.text($0.name), .text($0.says)] })
  case "unpair": try await phone(m).unpair(computer(m))
  case "visible": phone(m).setVisible(m["visible"].bool != false)
  case "toasts": return .list(phone(m).toasts.map { [.text($0.title), .text($0.text)] })
  case "computers":
    let phone = phone(m)
    return .list(phone.computers.map { c in
      [
        "on": .text(c.id), "name": .text(c.name), "way": .text(c.way.rawValue), "from": JSON(c.entry.from), "state": .text(c.status.state.rawValue), "trouble": JSON(phone.trouble(of: c)), "resting": .bool(phone.isResting(c)), "round": JSON(c.round), "manages": .bool(c.takesNames),
        "address": .text(c.address), "sessions": .list(c.sessions.map { ["id": .text($0.id), "state": .text($0.words), "waits": $0.waits.map { shown($0.text) } ?? .null] }),
      ]
    })

  // "Use it away from home": how that stands, the tap, and the end of it. "out": this phone isn't on any Wi-Fi now. "lock": it can't keep any keys.
  case "away": return try phone(m).away(of: computer(m)).map { ["state": .text($0.state.rawValue), "words": .text($0.words), "problem": JSON($0.problem), "ready": .bool($0.isReady), "home": .bool($0.isHome)] } ?? .null
  case "use away": try await phone(m).useAway(computer(m), with: m["with"].text.flatMap(Account.Way.init) ?? .github, pass: m["pass"].text)
  case "stop away": try await phone(m).stopAway(computer(m))
  case "settings":
    phone(m).showsRefusals = m["open"].bool == true
    phone(m).account?.places = m["open"].bool == true ? 1 : 0
  case "out": phone(m).moved(isOut: m["out"].bool == true)
  case "lock":
    _ = phone(m)
    kept[m["as"].text ?? ""]?.isShut = m["lock"].bool == true

  // The slash-rc account. "service": the app was built with that one, and is on a phone of that name. "came": what the window that it opened came to, an address or Apple's code, or
  // nothing if somebody closed it. "joins": what the tap would do about the account.
  case "service":
    let who = m["as"].text ?? ""
    quit(who)
    windows[who] = Window(m["at"].text ?? "", app: m["app"].text ?? "https://app.example.invalid", name: m["name"].text ?? "Phone", who)
    phone(m).relay = m["relay"].text
    return .bool(phone(m).account != nil)
  case "came": windows[m["as"].text ?? ""]?.ends(with: m["with"].text)
  case "account":
    let a = try account(m)
    return [
      "person": JSON(a.person?.words), "doing": a.doing.map { .text("\($0)") } ?? .null, "problem": JSON(a.problem), "gone": JSON(a.gone?.words), "page": .text(a.page.absoluteString),
      "kept": .bool(kept[m["as"].text ?? ""]?.entries()["account"] != nil),
    ]
  // Their user name, and the people that they are connected with. "about": what somebody does about one of them.
  case "user name":
    let a = try account(m)
    if m["look"].bool == true { await a.look() }
    return ["handle": JSON(a.person?.handle), "offers": .bool(a.offersName), "waits": JSON(a.waitsForName), "problem": JSON(a.nameProblem)]
  case "pick a name": return .bool(try await account(m).pick(m["name"].text ?? ""))
  case "later": try account(m).later()
  case "people":
    let all = try account(m).people
    if m["look"].bool == true { await all.look() }
    func list(_ some: [People.Someone]) -> JSON { .list(some.map { .text($0.title) }) }
    return [
      "connected": list(all.connected), "asks": list(all.asks), "more": JSON(all.more), "asked": list(all.asked), "blocked": list(all.blocked), "known": .bool(all.isKnown), "trouble": JSON(all.trouble), "problem": JSON(all.problem),
      "ids": all.connected.reduce([:]) { $0.with($1.name ?? "", .text($1.id)) }, "days": .list((all.connected + all.asks + all.asked + all.blocked).map { JSON($0.since?.formatted(.iso8601.year().month().day())) }),
    ]
  case "ask them": return try await account(m).people.ask(m["name"].text ?? "").map { .text("\($0)") } ?? .null
  case "about them":
    let all = try account(m).people
    guard let deed = People.Deed(rawValue: m["what"].text ?? ""), let one = (deed == .unblock ? all.blocked : all.connected + all.asks + all.asked).first(where: { $0.title == m["who"].text }) else { throw LinkError(message: "There is nobody like that.", code: "nobody") }
    return .bool(await all.does(deed, one))

  case "report": // the mail that opens, and blocking them as the sheet does, by the name alone
    let name = m["who"].text ?? "", account = try account(m), one = Report(of: name, from: account.person?.handle)
    if m["block"].bool == true { await account.people.does(.block, account.people.named(name)) }
    return ["mail": .text(one.mail.absoluteString), "blocked": .bool(account.people.isBlocked(name))]

  // Being a guest, and having some.
  case "own and shared":
    let phone = phone(m)
    return [
      "own": .list(phone.rows.map { listed($0.session) }), "shared": .list(phone.sharedRows.map { listed($0.session) }), "machines": list(phone.machines.map(\.name)), "headings": list(phone.headings.map(\.name)),
      "visited": .list(phone.visited.map { [.text($0.name), JSON($0.owner), .text($0.connection), JSON($0.trouble)] }), "only": .bool(phone.isOnlyGuest), "takes": .list(phone.machines.map { [.bool($0.takesNames), .bool($0.takesGuests)] }),
    ]
  case "wait at": phone(m).wantNumber(at: m["name"].text ?? "")
  case "let a guest in":
    let p = phone(m)
    guard let one = try account(m).people.connected.first(where: { $0.name == m["name"].text }), let end = LetIn(from: p, guest: one) else { throw LinkError(message: "There is nobody like that.", code: "nobody") }
    await end.letIn(m["number"].text ?? "")
    guard case .done(let done) = end.state else { return ["problem": JSON(end.problem)] }
    return ["phone": .text(done.phone), "on": list(done.isOn), "notOn": list(done.isNotOn), "away": list(done.away), "refused": .list(done.refused.map { [.text($0.computer), .text($0.why)] })]
  case "candidates":
    return .list(phone(m).candidates(for: try place(m)).map { [.text($0.handle), $0.isIn ? "in" : "not in", $0.watches.map { $0.isAll ? "all" : "from now on" } ?? .null] })
  case "guests": return .list(phone(m).connections(of: try computer(m)).guests.map { ["id": .text($0.id), "handle": .text($0.handle), "sessions": list($0.sessions), "more": JSON($0.more), "here": .bool($0.isHere)] })
  case "share": return went(await phone(m).share(try place(m), with: m["guest"].text ?? "", everything: m["all"].bool == true))
  case "unshare": return went(await phone(m).unshare(try place(m), with: m["guest"].text ?? ""))
  case "remove guest": return went(await phone(m).remove(guest: m["guest"].text ?? "", from: try computer(m)))
  case "rename": return went(await phone(m).rename(try place(m), to: m["name"].text ?? ""))
  case "rename computer": return went(await phone(m).rename(try computer(m), to: m["name"].text ?? ""))
  case "arrivals":
    let p = phone(m), all = p.arrivals
    if m["seen"].bool == true { all.forEach(p.sees) }
    return list(all.map { a in let w = a.words(at: p.computers.first { $0.id == a.computer }?.name ?? ""); return w.first + w.rest })
  case "accept": return went(await (try conversation(m)).accept(try suggestion(m), from: Suggestion.From(rawValue: m["from"].text ?? "") ?? .them, knows: m["knows"].bool == true))
  case "dismiss": return went(await (try conversation(m)).dismiss(try suggestion(m)))
  case "take back": return went(await (try conversation(m)).takeBack(try suggestion(m)))
  case "menu":
    let c = try conversation(m), reply = await c.loadMenu()
    guard reply == .done, let menu = c.menu else { return went(reply) }
    return ["model": .text(menu.model), "models": list(menu.models), "note": JSON(menu.note), "commands": .list(menu.commands(for: m["typed"].text ?? "").map { [.text($0.name), .text($0.from.rawValue), JSON($0.warning)] })]
  case "run":
    let c = try conversation(m)
    guard let command = c.menu?.commands.first(where: { $0.name == m["name"].text }) else { throw LinkError(message: "There is no such command.", code: "command") }
    return went(await c.run(command, knows: m["knows"].bool == true))
  case "use": return went(await (try conversation(m)).use(model: m["name"].text ?? ""))
  case "within": try computer(m).clearedWithin = .milliseconds(m["ms"].int ?? 0)

  // A computer that is in no account: yes and no.
  case "add it": phone(m).add(with: m["with"].text.flatMap(Account.Way.init) ?? .github)
  case "stop pairing": phone(m).stopPairing()
  case "sign in": try await account(m).signIn(with: m["with"].text.flatMap(Account.Way.init) ?? .github)
  case "sign out": try await account(m).signOut()
  case "delete account": try await account(m).delete()
  // The account's door. "at the door": what this phone shows there. "let in another": the number of another phone is typed here, and what came of it. "ahead": its
  // clock goes on by so many milliseconds, as if it had slept.
  case "wait at the door": phone(m).waitAtDoor(isTapped: m["tapped"].bool == true)
  case "want a number": await phone(m).wantNumber(with: m["with"].text.flatMap(Account.Way.init))
  case "before a number":
    return switch phone(m).before {
    case .asking: "asking"
    case .noComputer: "no computer"
    case .failed(let why): .text(why)
    case nil: .null
    }
  case "stop waiting": phone(m).stopWaiting()
  case "at the door":
    guard let door = phone(m).door else { return .null }
    let more: JSON = ["tried": JSON(door.tried), "trouble": JSON(door.trouble)]
    return switch door.state {
    case .opening: more.with("is", "opening")
    case .number(let number): more.with("is", "number").with("number", .text(number))
    case .entering(let from): more.with("is", "entering").with("from", .text(from))
    case .isIn(let i): more.with("is", "in").with("from", .text(i.from)).with("computers", list(i.computers)).with("missing", list(i.missing)).with("lost", JSON(i.lost)).with("cut", .bool(i.isCutShort)).with("says", .text(i.words.first + i.words.rest))
    case .over(let why): more.with("is", "over").with("why", .text(why))
    }
  case "let in another":
    guard let guest = LetIn(from: phone(m)) else { throw LinkError(message: "This phone was built without an account service.", code: "account") }
    await guest.letIn(m["number"].text ?? "")
    guard case .done(let went) = guest.state else { return ["problem": JSON(guest.problem)] }
    return [
      "phone": .text(went.phone), "on": list(went.isOn), "notOn": list(went.isNotOn), "away": list(went.away), "refused": .list(went.refused.map { [.text($0.computer), .text($0.why)] }),
    ]
  case "who lets in":
    let guest = LetIn(from: phone(m))
    await guest?.look()
    return guest?.reach.map { ["yes": list($0.yes), "no": list($0.no), "away": list($0.away)] } ?? .null
  case "ahead": try account(m).ahead += m["ms"].int ?? 0
  case "keeps": // under that name, and what is to be there instead
    let keys = kept[m["as"].text ?? ""], entry = m["entry"].text ?? ""
    if m["instead"].isObject { try keys?.save(Data(m["instead"].bytes), as: entry) }
    return keys?.entries()[entry].flatMap { try? JSON(Bytes($0)) } ?? .null
  case "joins": return try phone(m).away(of: computer(m)).map { ["account": JSON($0.account), "signsIn": .bool($0.signsIn), "full": .bool($0.isFull), "upToComputer": .bool($0.isUpToComputer)] } ?? .null

  // Notifications. "ios": what happens outside of the app, and what it asked for there since the last time. The first one builds the app with a
  // service. "start": the app is opened anew, with what it had kept.
  case "ios":
    let who = m["as"].text ?? ""
    if let service = PushService(host: m["host"].text ?? "", key: m["key"].text ?? "") {
      systems[who] = Played(service)
      quit(who)
    }
    guard let system = systems[who] else { throw LinkError(message: "No app was built with a service.", code: "bell") }
    if let allows = m["allows"].bool { system.allows = allows } else if m["allows"].text == "not asked" { system.allows = nil }
    if let answers = m["answers"].bool { system.answers = answers }
    if let token = m["token"].text { system.token = token.isEmpty ? nil : Bytes(b64u: token).map { Data($0) } }
    if let refusal = m["refusal"].text { system.refusal = refusal.isEmpty ? nil : refusal }
    if let days = m["days"].number { system.days = days }
    defer { system.did = [] }
    return .list(system.did.map { .text($0) })
  case "start":
    quit(m["as"].text ?? "")
    phone(m).relay = m["relay"].text
    phone(m).start()
  case "bell": return ["state": .text("\(try bell(m).state)"), "words": .text(try bell(m).words), "lines": .list(try bell(m).lines.map { .text($0) }), "busy": .bool(try bell(m).isBusy)]
  case "turn on": try await bell(m).turnOn()
  case "turn off": try bell(m).turnOff()
  case "test": try await bell(m).test()
  case "rings": try computer(m).keep(Bell.Ring(mark: Bytes(b64u: m["mark"].text ?? "") ?? [], key: "a computer's"))
  case "tap": phone(m).answer(m["mark"].text ?? "", from: .now - (m["ago"].number ?? 0), about: Bell.News(m["says"].text ?? "")) // `ago`: for how many seconds it had been there
  case "shows": return .bool(try bell(m).shows(m["mark"].text ?? "", about: Bell.News(m["says"].text ?? "")))

  // The list, as the app shows it: every session with the computer that opens it, and the computers that have a heading.
  case "list":
    let phone = phone(m)
    return [
      "rows": .list(phone.rows.map { ["on": .text($0.computer.id), "session": .text($0.session.id), "state": .text($0.words), "calls": .bool($0.isWaiting)] }),
      "headings": .list(phone.headings.map { ["on": .text($0.id), "mark": JSON(phone.mark(of: $0)), "spare": .bool(phone.isSpare($0))] }), "otherWay": JSON(phone.otherWay?.rawValue),
      "machines": .list(phone.machines.map { .text(phone.front(of: $0).id) }), "offer": JSON(phone.offer?.id),
    ]

  // Below the screen: the connection itself.
  case "isCode": return .bool(Phone.isCode(m["code"].text ?? ""))
  case "add":
    guard let entry = Entry(m["entry"]) else { throw LinkError(message: "Those aren't keys.", code: "keys") }
    phone(m).add(randomId(), entry)
  case "connect": try computer(m).link.start()
  case "drop": try computer(m).link.stop()
  case "retry": try computer(m).retry()
  case "try now": try phone(m).retry(computer(m))
  case "watch": try await computer(m).link.watch()
  case "forget": try await computer(m).link.unpair()
  case "request": return try await computer(m).link.request(m["method"].text ?? "GET", m["path"].text ?? "", m["body"])
  case "move": (try computer(m).link as? HomeLink)?.keys.base = URL(string: m["base"].text ?? "")!
  case "given": (try computer(m).link as? HomeLink)?.given = m["stream"].text ?? ""

  // The web app's words, as this app runs them. `arguments` is JSON in a string, to be passed on as it is.
  case "words":
    return try await Reader.shared.call(m["call"].text ?? "", m["arguments"].text ?? "[]")
  case "outcome":
    return .text(Words.outcome(m["how"].text ?? "", by: m["by"].text, app: m["app"].text))
  case "went on":
    return .text(Words.wentOn(m["who"].text ?? "", after: m["after"].int))
  case "steps": return Words.steps(m["calls"].list.compactMap { Record($0.with("id", "step").with("kind", "tool")) }, isOpen: m["open"].bool == true)
  case "thought": return Words.thought(m["begins"].text ?? "", isOpen: m["open"].bool == true)
  case "at work":
    let now = Date.now
    return Words.atWork(Live(isTurn: m["turn"].bool == true, isRunning: m["running"].bool == true, subagents: m["helpers"].int ?? 0, began: m["ms"].number.map { now - $0 / 1000 }), m["who"].text ?? "", at: now)
  case "why at the door": return .text(Words.atDoor(m["end"].text ?? "", m["code"].text ?? "", account: m["account"].text, m["about"]).message)
  case "lasted": return .text(Words.lasted(m["ms"].number ?? 0))
  case "verdict": return .bool(Words.isVerdict(m["text"].text ?? ""))
  case "plan": return await Reader.shared.plan(m["text"].text ?? "")
  // A copy of a session, made of everything that came so far.
  case "copy":
    var copy = SessionCopy(sid: "s"), change: SessionCopy.Change?
    for step in m["steps"].list {
      if step["prepend"].isObject { copy.prepend(step["prepend"]) } else { change = copy.apply(step["apply"]) }
    }
    return ["change": change.map(described) ?? .null, "mark": copy.mark, "older": .text(copy.older.rawValue), "first": copy.first.map { JSON($0) } ?? .null, "records": .list(copy.inOrder.map(\.json))]
  default: return try await atDoor(m)
  }
  return true
}

func answer(_ line: Bytes) async {
  guard let m = try? JSON(line) else { return say(["error": ["message": "That line isn't JSON."]]) }
  do {
    say(["id": m["id"], "ok": try await act(m)])
  } catch {
    let e = error as? LinkError ?? LinkError(message: "\(error)", code: "program")
    say(["id": m["id"], "error": ["message": .text(e.message), "code": .text(e.code), "status": JSON(e.status), "unsure": .bool(e.unsure), "data": e.data]])
  }
}

Task {
  var last: [String: JSON] = [:]
  while (try? await Task.sleep(for: .milliseconds(5))) != nil {
    for (who, phone) in phones {
      for c in phone.computers where last[c.id] != facts(c) {
        last[c.id] = facts(c)
        say(["as": .text(who), "on": .text(c.id), "e": "facts", "data": facts(c)])
      }
    }
  }
}
await withTaskGroup(of: Void.self) { group in
  var line = Bytes() // `lines` would also end one at U+2028, which JSON may have in a text
  do {
    for try await byte in FileHandle.standardInput.bytes {
      if byte != 10 { line.append(byte); continue }
      group.addTask { [line] in await answer(line) }
      line = []
    }
  } catch {}
}
flush()

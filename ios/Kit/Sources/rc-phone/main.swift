// A phone without a screen, for tests in other languages: the app's own model, driven by lines of JSON on standard input.
//
// {"id": 1, "do": "pair", …} is answered with {"id": 1, "ok": …} or {"id": 1, "error": {…}}. What happens meanwhile comes in lines
// without an id. ios/test/phone.mjs is the other end.
import Foundation
import SlashRCKit

/// Several phones can be played at once: "as" in a line says which one it is for.
var phones: [String: Phone] = [:]

func phone(_ m: JSON) -> Phone {
  let who = m["as"].text ?? ""
  if let known = phones[who] { return known }
  let new = Phone(name: "Phone", keys: MemoryKeys())
  new.hurried = true
  new.onAdded = { follow($0, who) }
  phones[who] = new
  return new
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
func computer(_ m: JSON) throws -> Computer {
  let all = phone(m).computers
  guard let c = m["on"].text.map({ id in all.first { $0.id == id } }) ?? all.last else { throw LinkError(message: "This phone isn't paired.", code: "unpaired") }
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
  ["tries": JSON(c.link.tries), "paired": .bool(c.link.paired), "forgotten": .bool(c.link.forgotten), "stream": .text((c.link as? HomeLink)?.stream ?? "")]
}

func shown(_ e: Exact) -> JSON { .text(e.parts.map { $0.kind == .text ? $0.text : "[\($0.label)]" }.joined()) }

/// What is on the screen.
func screen(_ c: Conversation) -> JSON {
  func message(_ m: Message) -> JSON { ["id": .text(m.id), "kind": "message", "text": .text(m.text), "state": .text(m.state.rawValue), "words": .text(m.words(c.tool))] }
  func record(_ r: Record) -> JSON { ["id": .text(r.id), "kind": .text(r.kind?.rawValue ?? ""), "text": .text(r.text), "name": .text(r.name), "state": .text(r.state)] }
  let items = c.items.map { item -> JSON in
    switch item {
    case .said(let r): record(r)
    case .steps(let calls): ["id": .text(item.id), "kind": "steps", "calls": .list(calls.map(record))]
    case .message(let m): message(m)
    }
  }
  let cards = c.cards.map { card -> JSON in
    [
      "id": .text(card.id), "kind": .text(card.kind.rawValue), "title": .text(card.title), "open": .bool(card.open), "sending": .bool(card.sending), "canAllow": .bool(card.canAllow),
      "canAllowSession": .bool(card.canAllowSession), "problem": JSON(card.problem), "ending": JSON(card.ending?.words), "hidden": JSON(card.request?.hidden ?? 0), "odd": JSON(card.request?.odd ?? 0),
      "blocks": .list(card.request?.blocks.map { shown($0.text) } ?? []), "questions": .list(card.request?.questions.map { shown($0.text) } ?? []),
    ]
  }
  return ["session": .text(c.id), "ready": .bool(c.ready), "stopped": .bool(c.stopped), "items": .list(items), "cards": .list(cards), "draft": .text(c.computer.drafts[c.id] ?? "")]
}

func choice(_ m: JSON) -> Card.Choice {
  switch m["choice"].text {
  case "allow": .allow
  case "session": .session
  case "deny": .deny
  case "leave": .leave
  default:
    .answers(m["answers"].list.map { a in
      var answer = Card.Answer()
      answer.picked = Set(a["picked"].list.compactMap(\.int))
      answer.other = a["other"].text ?? ""
      return answer
    })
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
  case "open":
    let c = try computer(m)
    if m["fresh"].bool == true {
      c.show(nil)
      c.forgetCopies()
    }
    phone(m).place = m["session"].text.map { Place(computer: c.id, session: $0) }
  case "screen": return try screen(conversation(m))
  case "send": try conversation(m).send(m["text"].text ?? "")
  case "again", "discard":
    let c = try conversation(m)
    for case .message(let message) in c.items where message.id == m["message"].text { await m["do"].text == "again" ? c.sendAgain(message) : c.discard(message) }
  case "choose":
    guard let card = try conversation(m).cards.first(where: { $0.id == m["card"].text }) else { throw LinkError(message: "There is no such card.", code: "card") }
    await card.choose(choice(m))
  case "stop": try await conversation(m).stop()
  case "earlier": try await conversation(m).loadEarlier()
  case "output":
    let c = try conversation(m)
    guard let call = c.copy.records[m["call"].text ?? ""] else { return .null }
    return JSON(await c.output(of: call))
  case "stopSharing": try await conversation(m).stopSharing()
  case "phones": return .list(try await computer(m).phones().map { ["name": .text($0.name), "this": .bool($0.isThis)] })
  case "unpair": try await phone(m).unpair(computer(m))
  case "visible": phone(m).setVisible(m["visible"].bool != false)
  case "toasts": return .list(phone(m).toasts.map { [.text($0.title), .text($0.text)] })
  case "computers": return .list(phone(m).computers.map { ["on": .text($0.id), "name": .text($0.name), "state": .text($0.status.state.rawValue), "sessions": .list($0.sessions.map { [.text($0.id), .text($0.state.rawValue)] })] })

  // Below the screen: the connection itself.
  case "isCode": return .bool(Phone.isCode(m["code"].text ?? ""))
  case "add":
    guard let entry = Entry(m["entry"]) else { throw LinkError(message: "Those aren't keys.", code: "keys") }
    phone(m).add(randomId(), entry)
  case "connect": try computer(m).link.start()
  case "drop": try computer(m).link.stop()
  case "retry": try computer(m).retry()
  case "watch": try await computer(m).link.watch()
  case "forget": try await computer(m).link.unpair()
  case "request": return try await computer(m).link.request(m["method"].text ?? "GET", m["path"].text ?? "", m["body"])
  case "move": (try computer(m).link as? HomeLink)?.keys.base = URL(string: m["base"].text ?? "")!
  case "given": (try computer(m).link as? HomeLink)?.given = m["stream"].text ?? ""

  // The web app's words, as this app runs them. `arguments` is JSON in a string, to be passed on as it is.
  case "words":
    return try await Reader.shared.call(m["call"].text ?? "", m["arguments"].text ?? "[]")
  case "outcome":
    return .text(Outcome.words(m["how"].text ?? "", by: m["by"].text, app: m["app"].text))
  // A copy of a session, made of everything that came so far.
  case "copy":
    var copy = SessionCopy(sid: "s"), change: SessionCopy.Change?
    for step in m["steps"].list {
      if step["prepend"].isObject { copy.prepend(step["prepend"]) } else { change = copy.apply(step["apply"]) }
    }
    return ["change": change.map(described) ?? .null, "mark": copy.mark, "older": .text(copy.older.rawValue), "first": copy.first.map { JSON($0) } ?? .null, "records": .list(copy.inOrder.map(\.json))]
  default: throw LinkError(message: "No such line.", code: "line")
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

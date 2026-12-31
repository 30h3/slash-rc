// The two ends at the door with nothing around them, for the web app's own tests. ios/test/door.mjs is the other end: it has the service, the clock, the
// dice, and what is kept.
import Foundation
import SlashRCKit

private var doors: [String: Door] = [:]
private var devices: [String: DoorDevice] = [:]
private var gives: [String: (_ codes: [String], _ missing: [String]) -> Void] = [:]
private var letting: [String: Task<Void, Never>] = [:]

/// What is asked for there, by its number, until it comes.
private var waits: [Int: CheckedContinuation<JSON, any Error>] = [:]
private var last = 0

/// Something that there is at once. Nothing else goes on here until it comes, on a line of its own.
private func now(_ who: String, _ what: String, _ more: JSON = [:]) -> JSON {
  say(more.with("as", .text(who)).with("e", "now").with("what", .text(what)))
  flush()
  var line = Bytes(), byte: UInt8 = 0
  while read(3, &byte, 1) == 1, byte != 10 { line.append(byte) }
  return (try? JSON(line)) ?? .null
}

/// Something that takes its time, and that can be called off.
private func later(_ who: String, _ what: String, _ more: JSON = [:]) async throws -> JSON {
  last += 1
  let n = last
  say(more.with("as", .text(who)).with("e", "later").with("what", .text(what)).with("n", JSON(n)))
  return try await withTaskCancellationHandler {
    try await withCheckedThrowingContinuation { waits[n] = $0 }
  } onCancel: {
    Task { @MainActor in
      guard let wait = waits.removeValue(forKey: n) else { return }
      say(["as": .text(who), "e": "enough", "n": JSON(n)])
      wait.resume(throwing: CancellationError())
    }
  }
}

private func outside(_ who: String, _ m: JSON) -> DoorOutside {
  DoorOutside(
    host: m["host"].text ?? "", account: m["account"].text,
    ask: { path, said in try await later(who, "ask", ["path": .text(path), "said": said]) },
    kept: { now(who, "load") }, keep: { now(who, "save", ["it": $0]).bool == true },
    now: { now(who, "clock").int ?? 0 }, sleep: { ms in _ = try? await later(who, "sleep", ["ms": JSON(ms)]) }, random: { Bytes(b64u: now(who, "random", ["count": JSON($0)]).text ?? "") ?? [] })
}

private func guest(_ m: JSON) -> DoorGuest? { DoorGuest(of: m["guest"]["of"].text ?? "", as: m["guest"]["as"].text ?? "") }

private func about(_ error: any Error) -> JSON {
  let e = error as? LinkError ?? LinkError(message: "", code: "left")
  return ["message": .text(e.message), "code": .text(e.code), "data": e.data]
}

func atDoor(_ m: JSON) async throws -> JSON {
  let who = m["as"].text ?? "", event: JSON = ["as": .text(who)]
  switch m["do"].text {
  // This phone wants in. "stand": it waits there with a number, or with another one.
  case "door":
    let door = Door(outside(who, m), name: m["name"].text ?? "", guest: guest(m)) { _ in ("", true) }
    var shown: String?
    door.onState = { state in
      let number: String? = if case .number(let n) = state { n } else { nil }
      if number != shown { say(event.with("e", "number").with("number", JSON(number))) }
      shown = number
    }
    door.onIn = { from, codes in say(event.with("e", "in").with("from", .text(from)).with("codes", .list(codes.map { .text($0) }))) }
    door.onEnd = { went in
      switch went {
      case .success(let got): say(event.with("e", "end").with("ok", ["from": .text(got.from), "codes": .list(got.codes.map { .text($0) }), "missing": .list(got.missing.map { .text($0) }), "whole": .bool(got.isWhole)]))
      case .failure(let error): say(event.with("e", "end").with("error", about(error)))
      }
    }
    door.onTried = { n, asleep in say(event.with("e", "tried").with("n", JSON(n)).with("asleep", .bool(asleep))) }
    doors[who] = door
  // Whether these can be the two at a guest's door.
  case "two": return .bool(guest(m) != nil)
  case "stand": doors[who]?.stand(isTapped: m["tapped"].bool == true)
  case "leave the door": doors[who]?.leave()
  case "wake": doors[who]?.wake()

  // This one is in, and lets in another. "more": a code that somebody has made for it, or who couldn't. "given": nothing more comes.
  case "device": devices[who] = DoorDevice(outside(who, m), from: m["from"].text ?? "", guest: guest(m))
  case "let in":
    let typed = m["number"].text ?? ""
    letting[who] = Task {
      do {
        let went = try await devices[who]!.letIn(typed) { name, person, more in
          gives[who] = more
          _ = try await later(who, "give", ["name": .text(name), "person": JSON(person)])
        }
        say(event.with("e", "end").with("ok", ["name": .text(went.name), "got": JSON(went.got)]))
      } catch { say(event.with("e", "end").with("error", about(error))) }
    }
  case "stop letting in": letting[who]?.cancel()
  case "more": gives[who]?(m["codes"].list.compactMap(\.text), m["missing"].list.compactMap(\.text))

  case "answer":
    let wait = waits.removeValue(forKey: m["n"].int ?? 0), e = m["error"]
    if e.isNull { wait?.resume(returning: m["ok"]) } else { wait?.resume(throwing: LinkError(message: e["message"].text ?? "", code: e["code"].text ?? "")) }
  default: throw LinkError(message: "No such line.", code: "line")
  }
  // The answer to this line says that nothing goes on here any more, so that time can go by there.
  for _ in 0..<40 { await Task.yield() }
  return true
}

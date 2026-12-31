import Foundation

/// The words that the web app and the chat apps use too, and its marks for short texts.
@MainActor
public enum Words {
  private static let words = Script("words", more: "{ state: (s) => STATES[s] || s, isVerdict: (text) => VERDICT.test(text) }")
  private static let plain = Script("plain")
  private static let names = Script("names", more: "{ called: (a, b) => `${FIRST[a]} ${SECOND[b]}` }")

  private static let guest = Script("guest")

  private static func call(_ script: Script, _ function: String, _ arguments: JSON) -> JSON {
    (try? script.call(function, String(decoding: arguments.bytes, as: UTF8.self))) ?? .null
  }

  /// What a phone of one's own can do on these computers.
  public static func canDo(_ at: String) -> String { call(words, "canDo", [.text(at)]).text ?? "" }

  /// What a session is doing.
  public static func state(_ state: Session.State) -> String { call(words, "state", [.text(state.rawValue)]).text ?? "" }

  /// What became of a prompt. `by`: the phone it was done on or, with `app`, who did it in that chat app.
  package static func outcome(_ how: String, by: String? = nil, app: String? = nil) -> String {
    call(words, "outcome", [.text(how), JSON(by), JSON(app)]).text ?? how
  }

  /// The same about a step that asked, or "" if nobody was asked.
  static func decided(_ step: Record) -> String { call(words, "decided", [["decided": step.json["decided"]]]).text ?? "" }

  /// What a line says that stands for steps which follow each other, and one that stands for a thought.
  package static func steps(_ calls: [Record], isOpen: Bool) -> JSON {
    call(words, "steps", [.list(calls.map { r in
      ["state": r.json["state"], "decided": r.json["decided"], "does": .text(r.does.apart), "name": .text(r.name.inPlace), "summary": .text(r.summary.inPlace)]
    }), .bool(isOpen)])
  }
  package static func thought(_ begins: String, isOpen: Bool) -> JSON { call(words, "thought", [.text(begins), .bool(isOpen)]) }

  /// What a session is at, for its last line.
  package static func atWork(_ live: Live, _ who: String = "", at now: Date = .now) -> JSON {
    let time = live.began.map { JSON.number(max(0, now.timeIntervalSince($0) * 1000)) } ?? .null
    return call(words, "atWork", [["turn": .bool(live.isTurn), "ms": time, "running": .bool(live.isRunning), "helpers": JSON(live.subagents)], .text(who)])
  }
  /// How long something went on: "12s", "4m 05s" or "1h 12m".
  package static func lasted(_ ms: Double) -> String { call(words, "lasted", [.number(ms)]).text ?? "" }

  /// What a file is, and how much of it there is: "PDF · 1.2 MB". `gone`: why it can't be had, or "".
  static func aboutFile(_ name: String, type: String, size: Int?, gone: String?) -> (about: String, gone: String) {
    let file: JSON = ["name": .text(name), "type": .text(type), "gone": JSON(gone)], said = call(words, "aboutFile", [size.map { file.with("size", JSON($0)) } ?? file])
    return (said["about"].text ?? "", said["gone"].text ?? "")
  }
  /// What a page is: "Artifact, updated".
  static func aboutPage(_ page: JSON) -> String { (call(words, "aboutPage", [page]).text ?? "").brief }
  /// Files that aren't in the record.
  static func andMore(_ n: Int) -> String { call(words, "andMore", [JSON(n)]).text ?? "" }
  /// "693 kB"
  public static func bytes(_ n: Int) -> String { call(words, "bytes", [JSON(n)]).text ?? "" }
  /// How far something is that is on its way here: "0.4 of 1.2 MB".
  public static func soFar(_ n: Int, of size: Int) -> String { call(words, "soFar", [JSON(n), JSON(size)]).text ?? "" }
  /// … while there is no connection. It goes on from there.
  public static let waits = "Waiting for your computer…"

  /// Pictures on their way to the computer. `n`: how many of them are there.
  static func onTheWay(_ n: Int, of many: Int) -> String { call(words, "onTheWay", [JSON(n), JSON(many)]).text ?? "" }

  /// What a tool did that stopped waiting for an answer. `after`: how many seconds it had waited, if that is certain.
  package static func wentOn(_ who: String, after: Int?) -> String { call(words, "wentOn", [.text(who), after.map { JSON($0) } ?? .null]).text ?? "" }

  /// "Yes", "ok" or "no": an answer to a request, where words are never one.
  package static func isVerdict(_ text: String) -> Bool { call(words, "isVerdict", [.text(text)]).bool == true }

  /// Why a phone isn't let in at the door, and what to do. `end`: the "phone" itself, or the "device" that its number was typed on.
  package static func atDoor(_ end: String, _ code: String, account: String?, _ about: JSON) -> LinkError {
    LinkError(message: call(words, "atDoor", [.text(end), .text(code), account.map { about.with("account", .text($0)) } ?? about]).text ?? "", code: code, data: about)
  }

  /// The same at a guest's door.
  static func atGuestDoor(_ end: String, _ code: String, _ guest: DoorGuest, account: String?, _ about: JSON) -> LinkError {
    let known = account.map { about.with("account", .text($0)) } ?? about
    return LinkError(message: call(Self.guest, "atGuestDoor", [.text(end), .text(code), known, ["of": .text(guest.of), "as": .text(guest.who)]]).text ?? "", code: code, data: about)
  }

  /// The user name in what somebody typed: "ada" for " @Ada ", or "" if it can't be one.
  public static func handle(_ typed: String) -> String { call(guest, "handleOf", [.text(typed)]).text ?? "" }

  /// What a computer is called in somebody's account, by how its key begins there: "amber falcon". It shows the same two words itself.
  package static func computer(_ key: String) -> String {
    guard let b = Bytes(b64u: key), b.count > 1 else { return "" }
    return call(names, "called", [JSON(Int(b[0])), JSON(Int(b[1]))]).text ?? ""
  }

  /// What it takes where a phone isn't on the home network. The app says it in the same words wherever somebody could count on more.
  public static let elsewhere = "Away from home it takes slash-rc Cloud or your own VPN."

  static func inspect(_ text: String) -> Exact { Exact(call(plain, "inspect", [.text(text)])) }

  /// Whether a reply nests lists or quotes so deeply that it isn't worth reading as Markdown.
  static func isDeep(_ text: String) -> Bool { call(plain, "isDeep", [.text(text)]).bool ?? true }
}

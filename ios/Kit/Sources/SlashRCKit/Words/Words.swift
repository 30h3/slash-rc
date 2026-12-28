/// The words that the web app and the chat apps use too, and its marks for short texts.
@MainActor
public enum Words {
  private static let words = Script("words", more: "{ state: (s) => STATES[s] || s, isVerdict: (text) => VERDICT.test(text) }")
  private static let plain = Script("plain")

  private static func call(_ script: Script, _ function: String, _ arguments: JSON) -> JSON {
    (try? script.call(function, String(decoding: arguments.bytes, as: UTF8.self))) ?? .null
  }

  /// What a session is doing.
  public static func state(_ state: Session.State) -> String { call(words, "state", [.text(state.rawValue)]).text ?? "" }

  /// What became of a prompt. `by`: the phone it was done on or, with `app`, who did it in that chat app.
  package static func outcome(_ how: String, by: String? = nil, app: String? = nil) -> String {
    call(words, "outcome", [.text(how), JSON(by), JSON(app)]).text ?? how
  }

  /// Pictures on their way to the computer. `n`: how many of them are there.
  static func onTheWay(_ n: Int, of many: Int) -> String { call(words, "onTheWay", [JSON(n), JSON(many)]).text ?? "" }

  /// What a tool did that stopped waiting for an answer. `after`: how many seconds it had waited, if that is certain.
  package static func wentOn(_ who: String, after: Int?) -> String { call(words, "wentOn", [.text(who), after.map { JSON($0) } ?? .null]).text ?? "" }

  /// "Yes", "ok" or "no": an answer to a request, where words are never one.
  package static func isVerdict(_ text: String) -> Bool { call(words, "isVerdict", [.text(text)]).bool == true }

  static func inspect(_ text: String) -> Exact { Exact(call(plain, "inspect", [.text(text)])) }

  /// Whether a reply nests lists or quotes so deeply that it isn't worth reading as Markdown.
  static func isDeep(_ text: String) -> Bool { call(plain, "isDeep", [.text(text)]).bool ?? true }
}

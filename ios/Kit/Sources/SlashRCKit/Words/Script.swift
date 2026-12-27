import Foundation
import JavaScriptCore

/// One of the web app's own files, run here. What a card says and marks is a matter of security, so it has one source, and this
/// app doesn't keep a second one in step with it.
final class Script {
  struct Failure: Error { let what: String }

  private let context = JSContext()!
  private let run: JSValue

  /// `more`: functions of this app's own, as members of an object, that may use what the file exports.
  init(_ name: String, more: String = "{}") {
    let url = Bundle.module.url(forResource: name, withExtension: "js")!
    let source = try! String(contentsOf: url, encoding: .utf8)
    let exports = source.matches(of: /(?m)^export (?:const|function) (\w+)/).map { String($0.1) }.joined(separator: ", ")
    let plain = source.replacing(#/(?m)^export /#, with: "") // there are no modules here
    run = context.evaluateScript("""
      const api = (() => {
      \(plain)
      return { \(exports), ...\(more) };
      })();
      (name, args) => JSON.stringify(api[name](...JSON.parse(args)));
      """)
    precondition(context.exception == nil, "\(name).js doesn't run: \(context.exception!)")
  }

  /// `arguments`: a list, as JSON text. It goes in as it is, so that nothing is lost on the way.
  func call(_ function: String, _ arguments: String) throws -> JSON {
    let out = run.call(withArguments: [function, arguments])
    defer { context.exception = nil }
    if let e = context.exception { throw Failure(what: e.toString()) }
    guard let out, out.isString, let text = out.toString() else { return .null }
    return try JSON(Bytes(text.utf8))
  }
}

/// What became of a prompt, in words.
@MainActor
package enum Outcome {
  private static let script = Script("words")

  package static func words(_ how: String, by: String? = nil, app: String? = nil) -> String {
    let arguments: JSON = [.text(how), JSON(by), JSON(app)]
    return (try? script.call("outcome", String(decoding: arguments.bytes, as: UTF8.self)))?.text ?? how
  }
}

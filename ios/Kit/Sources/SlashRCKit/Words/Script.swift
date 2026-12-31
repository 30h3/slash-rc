import Foundation
import JavaScriptCore

/// One of the web app's own files, run here. What a card says and marks is a matter of security, so it has one source, and this
/// app doesn't keep a second one in step with it.
final class Script {
  struct Failure: Error { let what: String }

  private let context = JSContext()!
  private let run: JSValue

  /// `more`: functions of this app's own, as members of an object, that may use whatever the file has.
  init(_ name: String, more: String = "{}") {
    run = context.evaluateScript("""
      const api = \(Self.file(name, more));
      (name, args) => JSON.stringify(api[name](...JSON.parse(args)));
      """)
    precondition(context.exception == nil, "\(name).js doesn't run: \(context.exception!)")
  }

  /// A file as an object of what it exports, with the files in it that it takes something from: there are no modules here.
  private static func file(_ name: String, _ more: String = "{}") -> String {
    var text = try! String(contentsOf: Bundle.module.url(forResource: name, withExtension: "js")!, encoding: .utf8)
    for line in text.matches(of: /(?m)^import (\{ [^}]+ \}) from "\.\/(?:vendor\/)?(\w+)\.js";$/).reversed() {
      text.replaceSubrange(line.range, with: "const \(line.1) = \(file(String(line.2)));")
    }
    // What it only passes on from another file:  export { handleOf } from "./words.js";
    var passed: [String] = []
    for line in text.matches(of: /(?m)^export \{ ([^}]+) \} from "\.\/(\w+)\.js";.*$/).reversed() {
      passed += line.1.split(separator: ", ").map(String.init)
      text.replaceSubrange(line.range, with: "const { \(line.1) } = \(file(String(line.2)));")
    }
    var exports = passed + text.matches(of: /(?m)^export (?:const|function) (\w+)/).map { String($0.1) }
    text = text.replacing(#/(?m)^export (?=const|function)/#, with: "")
    // A library names them all in one place:  export{A as Hooks,w as Lexer};
    if let all = text.firstMatch(of: /(?m);export\{([^}]+)\};$/) {
      exports += all.1.split(separator: ",").map { $0.split(separator: " as ").reversed().joined(separator: ": ") }
      text.replaceSubrange(all.range, with: ";")
    }
    return "(() => {\n\(text)\nreturn { \(exports.joined(separator: ", ")), ...\(more) };\n})()"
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

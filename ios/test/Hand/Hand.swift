import XCTest

/// A hand and an eye for ios/test/hand.mjs: it asks an address on this Mac what to do, does that in the app, and says what came of it.
final class Hand: XCTestCase {
  @MainActor private let app = XCUIApplication()

  @MainActor
  func testWork() async throws {
    var said: [String: Any] = [:]
    while true {
      var request = URLRequest(url: URL(string: ProcessInfo.processInfo.environment["HAND"] ?? "")!, timeoutInterval: 3600)
      request.httpMethod = "POST"
      request.httpBody = try JSONSerialization.data(withJSONObject: said)
      let (data, _) = try await URLSession.shared.data(for: request)
      guard let order = try JSONSerialization.jsonObject(with: data) as? [String: Any], let what = order["do"] as? String, what != "end" else { return }
      do { said = ["ok": try work(what, order)] } catch { said = ["error": "\(error)"] }
    }
  }

  private struct Problem: Error, CustomStringConvertible { let description: String }

  @MainActor
  private func work(_ what: String, _ order: [String: Any]) throws -> Any {
    switch what {
    case "launch": app.launch()
    case "activate": app.activate()
    case "leave": XCUIDevice.shared.press(.home)
    case "turn": XCUIDevice.shared.orientation = order["to"] as? String == "side" ? .landscapeLeft : .portrait
    case "tap": try element(order).tap()
    case "write":
      let field = try element(order)
      if field.value(forKey: "hasKeyboardFocus") as? Bool != true { field.tap() }
      field.typeText(order["text"] as? String ?? "")
    case "clear":
      let field = try element(order)
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: (field.value as? String ?? "").count))
    case "key": app.typeKey(XCUIKeyboardKey(rawValue: order["key"] as? String ?? ""), modifierFlags: order["shift"] as? Bool == true ? .shift : [])
    case "hold": try element(order).press(forDuration: order["for"] as? Double ?? 1)
    case "swipe":
      let from = order["from"] as? [Double] ?? [], to = order["to"] as? [Double] ?? []
      app.coordinate(withNormalizedOffset: CGVector(dx: from[0], dy: from[1])).press(forDuration: 0.03, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: to[0], dy: to[1])), withVelocity: .fast, thenHoldForDuration: 0)
    case "screen": return look(try app.snapshot())
    case "audit":
      var found: [String] = []
      try app.performAccessibilityAudit(for: .all) { issue in
        found.append("\(issue.compactDescription): \(issue.element?.label ?? "?") \(issue.element.map { "\($0.frame.integral)" } ?? "")")
        return true
      }
      return found
    default: throw Problem(description: "no such order: \(what)")
    }
    return true
  }

  /// By its name, or its beginning or a part of it.
  @MainActor
  private func element(_ order: [String: Any]) throws -> XCUIElement {
    let name = order["name"] as? String ?? "", how = order["part"] as? Bool == true ? "CONTAINS" : "=="
    let kind: XCUIElement.ElementType = ["button": .button, "text": .staticText, "field": .textView, "line": .textField, "secret": .secureTextField][order["kind"] as? String ?? "button"] ?? .any
    let found = app.descendants(matching: kind).matching(NSPredicate(format: "label \(how) %@", name)).element(boundBy: order["at"] as? Int ?? 0)
    guard found.waitForExistence(timeout: order["wait"] as? Double ?? 5) else { throw Problem(description: "there is no \(order["kind"] ?? "button") “\(name)”") }
    return found
  }

  /// Everything on the screen, from the top down.
  @MainActor
  private func look(_ e: XCUIElementSnapshot) -> [[String: Any]] {
    let f = e.frame, kind = [.button: "button", .staticText: "text", .textView: "field", .textField: "line", .secureTextField: "secret", .image: "image", .alert: "alert", .scrollView: "scroll", .keyboard: "keyboard"][e.elementType] ?? "\(e.elementType.rawValue)"
    let one: [String: Any] = ["kind": kind, "name": e.label, "value": e.value.map { "\($0)" } ?? "", "on": e.isEnabled, "picked": e.isSelected, "at": [f.minX, f.minY, f.width, f.height].map { $0.isFinite ? Double($0) : 0 }]
    return [one] + e.children.flatMap(look)
  }
}

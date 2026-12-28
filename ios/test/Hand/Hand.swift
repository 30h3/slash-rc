import UIKit
import XCTest

/// How long the hand waits for an app to come to rest. When an alert and the keyboard change places, it loses count of what moves, and
/// from then on it would wait a whole minute before each tap.
@_silgen_name("_XCTSetApplicationStateTimeout") private func rests(within seconds: Double)

/// A hand and an eye for ios/test/hand.mjs: it asks an address on this Mac what to do, does that in the app, and says what came of it.
final class Hand: XCTestCase {
  @MainActor private var app = XCUIApplication()
  nonisolated(unsafe) private var wrong: String?

  /// What goes wrong with an order is the answer to it. Otherwise it would be the end of the hand.
  override func record(_ issue: XCTIssue) { wrong = String(issue.compactDescription.prefix { $0 != "\n" }) }

  @MainActor
  func testWork() async throws {
    var said: [String: Any] = [:]
    while true {
      var request = URLRequest(url: URL(string: ProcessInfo.processInfo.environment["HAND"] ?? "")!, timeoutInterval: 3600)
      request.httpMethod = "POST"
      request.httpBody = try JSONSerialization.data(withJSONObject: said)
      let (data, _) = try await URLSession.shared.data(for: request)
      guard let order = try JSONSerialization.jsonObject(with: data) as? [String: Any], let what = order["do"] as? String, what != "end" else { return }
      wrong = nil
      do { said = ["ok": try work(what, order)] } catch { said = ["error": "\(error)"] }
      if let wrong { said = ["error": wrong] }
    }
  }

  private struct Problem: Error, CustomStringConvertible { let description: String }

  @MainActor
  private func work(_ what: String, _ order: [String: Any]) throws -> Any {
    switch what {
    case "launch", "activate":
      rests(within: 60)
      what == "launch" ? app.launch() : app.activate()
      rests(within: 4)
    case "app": app = (order["id"] as? String).map { XCUIApplication(bundleIdentifier: $0) } ?? XCUIApplication() // another one from here on
    case "front": return app.state == .runningForeground // the screen of one that is behind can be read, too
    case "leave": XCUIDevice.shared.press(.home)
    case "lock": XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton")) // there is no public way
    case "copy": // as somebody does in another app
      var one: [String: Any] = ["public.png": Data(base64Encoded: order["picture"] as? String ?? "") ?? Data()]
      one["public.utf8-plain-text"] = order["words"]
      UIPasteboard.general.items = [one]
    case "turn": XCUIDevice.shared.orientation = order["to"] as? String == "side" ? .landscapeLeft : .portrait
    case "tap": if let times = order["times"] as? Int { try element(order).tap(withNumberOfTaps: times, numberOfTouches: 1) } else { try element(order).tap() }
    case "point": // on the screen, from its top left
      let at = order["at"] as? [Double] ?? []
      app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: at[0] - app.frame.minX, dy: at[1] - app.frame.minY)).tap()
    case "write":
      let field = try element(order)
      if field.value(forKey: "hasKeyboardFocus") as? Bool != true { field.tap() }
      field.typeText(order["text"] as? String ?? "")
    case "clear":
      let field = try element(order)
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: (field.value as? String ?? "").count))
    case "key": app.typeKey(XCUIKeyboardKey(rawValue: order["key"] as? String ?? ""), modifierFlags: order["shift"] as? Bool == true ? .shift : [])
    case "hold": try element(order).press(forDuration: order["for"] as? Double ?? 1)
    case "pinch": // `scale` above 1: apart
      let scale = order["scale"] as? Double ?? 2
      try element(order).pinch(withScale: scale, velocity: scale > 1 ? 2 : -2)
    case "swipe":
      // `slow`: without a push at the end, so that it goes no further than the finger.
      let from = order["from"] as? [Double] ?? [], to = order["to"] as? [Double] ?? [], slow = order["slow"] as? Bool == true
      app.coordinate(withNormalizedOffset: CGVector(dx: from[0], dy: from[1])).press(forDuration: 0.03, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: to[0], dy: to[1])), withVelocity: slow ? .slow : .fast, thenHoldForDuration: slow ? 0.15 : 0)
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
    let kind: XCUIElement.ElementType = ["button": .button, "text": .staticText, "field": .textView, "line": .textField, "secret": .secureTextField, "image": .image][order["kind"] as? String ?? "button"] ?? .any
    let found = app.descendants(matching: kind).matching(NSPredicate(format: "label \(how) %@", name)).element(boundBy: order["at"] as? Int ?? 0)
    guard found.waitForExistence(timeout: order["wait"] as? Double ?? 5) else { throw Problem(description: "there is no \(order["kind"] ?? "button") “\(name)”") }
    return found
  }

  /// Everything on the screen, from the top down. `in`: from where to where it can show, inside of what it scrolls in.
  @MainActor
  private func look(_ e: XCUIElementSnapshot, in window: (Double, Double) = (0, 1e4)) -> [[String: Any]] {
    let f = e.frame, inside = e.elementType == .scrollView ? (max(window.0, f.minY), min(window.1, f.maxY)) : window
    let kind = [.button: "button", .staticText: "text", .textView: "field", .textField: "line", .secureTextField: "secret", .image: "image", .alert: "alert", .scrollView: "scroll", .keyboard: "keyboard"][e.elementType] ?? "\(e.elementType.rawValue)"
    let one: [String: Any] = ["kind": kind, "name": e.label, "value": e.value.map { "\($0)" } ?? "", "on": e.isEnabled, "picked": e.isSelected, "at": [f.minX, f.minY, f.width, f.height].map { $0.isFinite ? Double($0) : 0 }, "in": [window.0, window.1]]
    return [one] + e.children.flatMap { look($0, in: inside) }
  }
}

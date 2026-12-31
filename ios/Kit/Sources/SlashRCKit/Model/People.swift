import Foundation
import Observation

/// The people that somebody who is signed in here has to do with, by their user names: whom they share sessions with once both have said yes. docs/accounts.md
/// has the service's side, and accounts/src/pages.mjs the same page for a browser, with these words.
///
/// It is read when somebody looks, and never by itself. What they tap goes out once: if no answer comes, the list is read anew, and says what is.
@MainActor
@Observable
public final class People {
  public struct Someone: Identifiable, Sendable, Equatable {
    /// Of a connection, the same for both for as long as it lasts, and what a computer knows a guest by. Of a request, the name.
    public let id: String
    /// Nil once their account is deleted.
    public let name: String?
    public let since: Date?
    /// "Since today", "Since December 30": the service gives days and no times.
    public var connected: String { since.map { "Since \($0.day.replacing(#/^on /#, with: ""))" } ?? "Connected" }
    public var title: String { name.map { "@\($0)" } ?? "Deleted account" }
  }

  /// What somebody can do about a person, beside asking them.
  public enum Deed: String, Sendable { case cancel, accept, decline, end, block, unblock }
  public enum Asked: Sendable { case asked, connected }

  /// They are connected with these, and whoever asked first of those who ask is at the top.
  public private(set) var connected: [Someone] = []
  public private(set) var asks: [Someone] = []
  /// How many more ask than there are in the list. If somebody who is waited for isn't there: to ask them by their name connects the two at once.
  public private(set) var more = 0
  public private(set) var asked: [Someone] = []
  /// By the names that they had then.
  public private(set) var blocked: [Someone] = []
  /// The service has said who there is.
  public private(set) var isKnown = false
  /// Why it can't say that right now.
  public private(set) var trouble: String?
  /// What was wrong with the last thing that somebody did here, for the place where they did it, until they do something else.
  public private(set) var problem: String?
  /// Whom something is just being done about, by `id`, or "" for a name that was typed.
  public private(set) var busy: Set<String> = []

  /// What blocking somebody does.
  public static let blocking = "That ends what you two share now, and they can’t ask you again. They aren’t told."

  /// Whoever has that name, among those that this knows. If nobody has, the name is what the service goes by.
  public func named(_ name: String) -> Someone { (connected + asks + asked).first { $0.name == name } ?? Someone(id: name, name: name, since: nil) }
  public func isBlocked(_ name: String) -> Bool { blocked.contains { $0.name == name } }

  @ObservationIgnored unowned let account: Account
  init(_ account: Account) { self.account = account }

  /// Somebody else is signed in, or nobody.
  func forget() { (connected, asks, more, asked, blocked, isKnown, trouble, problem, busy) = ([], [], 0, [], [], false, nil, nil, []) }

  /// Reads who there is.
  public func look() async {
    do {
      let said = try await account.asMe("GET", "people")
      // Its days begin elsewhere, so there it can be tomorrow already.
      func all(_ list: String) -> [Someone] {
        said[list].list.compactMap { one in
          let name = one["name"].text.flatMap { Words.handle($0) == $0 ? $0 : nil }
          return (one["id"].text ?? name).map { Someone(id: $0, name: name, since: Date(day: one["since"]).map { min($0, .now) }) }
        }
      }
      (connected, asks, more, asked, blocked) = (all("people"), all("asks"), said["more"].count(9999) ?? 0, all("asked"), all("blocked"))
      (isKnown, trouble) = (true, nil)
      account.learn(said)
    } catch is Account.Closed {} catch { trouble = (error as? LinkError)?.message }
  }

  /// Asks somebody by the whole name. Nil if that didn't work: `problem` says why. Whether anybody has that name nobody hears.
  public func ask(_ typed: String) async -> Asked? {
    let name = Words.handle(typed)
    guard !name.isEmpty else {
      problem = Self.why("bad")
      return nil
    }
    return await go("ask", "", ["name": .text(name)]).map { $0["is"].text == "connected" ? .connected : .asked }
  }

  /// Returns whether it is done. Whoever isn't connected any more is no guest at the computers either: those that are connected to this phone hear it at once,
  /// and the others when they ask the service.
  @discardableResult
  public func does(_ deed: Deed, _ someone: Someone) async -> Bool {
    guard await go(deed.rawValue, someone.id, deed == .unblock && someone.id != someone.name ? ["id": .text(someone.id)] : ["name": JSON(someone.name)]) != nil else { return false }
    if deed == .end || deed == .block, someone.id != someone.name { await account.phone?.letGo(of: someone.id) }
    return true
  }

  private func go(_ what: String, _ about: String, _ body: JSON) async -> JSON? {
    guard busy.insert(about).inserted else { return nil }
    defer { busy.remove(about) }
    problem = nil
    var said: JSON?
    do { said = try await account.asMe("POST", "people/\(what)", body) } catch is Account.Closed { return nil } catch {
      let e = error as? LinkError
      problem = Self.why(e?.code ?? "", e?.data["of"].text) ?? e?.message
    }
    await look()
    return said
  }

  private static func why(_ code: String, _ of: String? = nil) -> String? {
    switch code {
    case "bad": "It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another."
    case "self": "That’s you."
    case "handle": "Pick a user name of your own first."
    case "person": "They don’t ask to connect any more."
    case "many" where of == "asked": "20 of your requests are open. Take one back first."
    case "many" where of == "people": "You’re connected with 50 people, and there is no room for more."
    case "many": "They’re connected with 50 people, and there is no room for more."
    default: nil
    }
  }
}

extension String {
  /// A user name that some computer or service says. What can't be one isn't shown: it could be a sentence, or look like somebody else's.
  var asUser: String { wholeMatch(of: /[a-z0-9]+(?:-[a-z0-9]+)*/) != nil && (3...20).contains(utf8.count) ? self : "somebody" }
}

extension Date {
  /// A day as the account service has it, "2026-12-30", here: its noon, so that it is that day wherever this phone is.
  init?(day: JSON) {
    guard let parts = day.text?.wholeMatch(of: /(\d{4})-(\d\d)-(\d\d)/), let date = Calendar.current.date(from: DateComponents(year: Int(parts.1), month: Int(parts.2), day: Int(parts.3), hour: 12)) else { return nil }
    self = date
  }
}

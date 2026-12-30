import CryptoKit
import Foundation
import Observation

/// The slash-rc account that somebody has signed in to on this iPhone: one for the app, for all their computers. slash-rc Cloud takes one, and at home
/// nothing does. docs/accounts.md has the service's side.
///
/// Nothing goes there before somebody taps what needs it, and nothing goes there again by itself, except at the door (Door/): for as long as a number is on the
/// screen, or one that was typed is being tried.
@MainActor
@Observable
public final class Account {
  /// Who vouches for somebody.
  public enum Way: String, Sendable {
    case apple, github
    public var name: String { self == .apple ? "Apple" : "GitHub" }
  }

  public struct Person: Sendable, Equatable {
    public let name: String
    public let by: Way?
    /// "octocat (GitHub)"
    public var words: String { by.map { "\(name) (\($0.name))" } ?? name }
  }

  /// What only iOS can do. Both throw `Closed` once somebody closes what is shown to them.
  @MainActor
  public protocol System: AnyObject {
    /// Opens a page in the window that iOS has for signing in, until that is sent to `back`. Gives the whole address that it was sent to.
    func open(_ page: URL) async throws -> URL
    /// Apple's own sheet. Gives a code that only our service can use.
    func askApple(nonce: String) async throws -> String
  }
  public struct Closed: Error { public init() {} }

  /// Where the service calls this app back: `APPS` in accounts/wrangler.jsonc. For now that has the app's own scheme. An https address that belongs to
  /// the app takes this line, and the right to it in the app's entitlements.
  public static let back = URL(string: "ai.slash-rc.app://in")!

  /// The service that this app was built with. A sign-in goes nowhere else.
  public let origin: String
  /// Where the web app lives that goes with it. The codes of the computers in this account begin with that address.
  let app: String
  /// The ways to sign in there.
  public let ways: [Way]
  public private(set) var person: Person?
  public enum Doing: Sendable { case signingIn, signingOut, deleting }
  public private(set) var doing: Doing?
  /// What went wrong the last time.
  public private(set) var problem: String?
  /// Whose account has just been deleted.
  public private(set) var gone: Person?
  /// How many places on the screen show these. Once there is none, that is old news.
  @ObservationIgnored public var places = 0 { didSet { if places == 0 { (problem, gone) = (nil, nil) } } }

  @ObservationIgnored weak var phone: Phone?
  private let system: any System
  @ObservationIgnored private var token = "" // the sign-in
  @ObservationIgnored private var attempt: Task<Void, any Error>?
  @ObservationIgnored private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    return URLSession(configuration: config)
  }()

  /// `origin`, `app`: https://, or http:// to this same computer for tests. Nil if the app was built without them, or with something else in their place.
  public init?(_ origin: String, app: String, _ system: any System, ways: [Way] = [.github]) {
    guard [origin, app].allSatisfy({ $0.wholeMatch(of: /https:\/\/[a-z0-9\-]+(?:\.[a-z0-9\-]+)+(?::[0-9]+)?|http:\/\/127\.0\.0\.1:[0-9]+/) != nil }) else { return nil }
    (self.origin, self.app, self.system, self.ways) = (origin, app, system, ways)
  }

  /// Where somebody sees their computers, and can remove one.
  public var page: URL { URL(string: origin)! }

  // MARK: Kept with the pairings

  package static let entry = "account"

  /// The app has started, and this is what it had kept.
  func start(_ entry: JSON) {
    guard entry["at"].text == origin, let token = entry["token"].text, Bytes(key: token) != nil, let name = entry["name"].text else { return }
    (self.token, person) = (token, Person(name: name, by: entry["by"].text.flatMap(Way.init)))
  }

  private func forget() {
    (token, person) = ("", nil)
    phone?.remove(Self.entry)
  }

  // MARK: Signing in

  /// From the settings.
  public func signIn(with way: Way) async {
    do { try await enter(way) } catch { if !(error is Closed) { sorry("Couldn't sign you in", error) } }
  }

  /// Has somebody sign in. Of two taps at once, the second waits for the first.
  func enter(_ way: Way) async throws {
    if let attempt { return try await attempt.value }
    let new = Task { try await begin(way) }
    (attempt, doing, problem, gone) = (new, .signingIn, nil, nil)
    defer { (attempt, doing) = (nil, nil) }
    try await new.value
  }

  /// The code that comes back is worth nothing without this try's secret, which is only here until then.
  private func begin(_ way: Way) async throws {
    let secret = Bytes.random(32).b64u, challenge = Self.challenge(for: secret), code: String
    switch way {
    case .github: code = try Self.code(in: await system.open(URL(string: "\(origin)/in/github?app=ios&challenge=\(challenge)")!), from: way)
    case .apple: code = try await system.askApple(nonce: challenge)
    }
    var asks: JSON = ["code": .text(code), "verifier": .text(secret)]
    if !token.isEmpty { asks = asks.with("signin", .text(token)) } // one that was here before ends with it
    let said = try await ask("POST", way == .apple ? "signin/apple" : "signin", asks)
    guard let new = said["token"].text, Bytes(key: new) != nil, let name = said["name"].text?.brief, !name.isEmpty else { throw Self.no("later") }
    let person = Person(name: name, by: said["by"].text.flatMap(Way.init))
    guard phone?.save(["v": 1, "at": .text(origin), "token": .text(new), "name": .text(name), "by": JSON(person.by?.rawValue)], as: Self.entry) == true else {
      _ = try? await ask("POST", "signout", as: new)
      throw LinkError(message: "This iPhone couldn't keep your sign-in. Unlock it, then try again.", code: "keys")
    }
    (token, self.person) = (new, person)
  }

  static func challenge(for secret: String) -> String { Bytes(SHA256.hash(data: Data(secret.utf8))).b64u }

  /// The code in the address that this app was called back at, or why there is none.
  static func code(in came: URL, from way: Way) throws -> String {
    guard var parts = URLComponents(url: came, resolvingAgainstBaseURL: false) else { throw no("code") }
    let said = parts.queryItems ?? []
    func only(_ name: String) -> String? {
      let all = said.filter { $0.name == name }
      return all.count == 1 ? all[0].value : nil
    }
    parts.query = nil
    guard parts.url == back else { throw no("code") }
    if let code = only("code"), Bytes(key: code) != nil { return code }
    let why = only("error") ?? "code"
    throw why == "declined" ? Closed() : no(why, way) // at the other site they said no, which is as good as closing the window
  }

  // MARK: What it is for

  /// What puts one computer into this account, once and within ten minutes.
  func claim(with way: Way) async throws -> String {
    guard let claim = try await claims(way)["claim"].text, Bytes(key: claim) != nil else { throw Self.no("later") }
    return claim
  }

  /// Puts the computer into this account that shows this code and is in none. It asks for that every few seconds. Can be said again.
  func add(_ code: PairCode, with way: Way) async throws {
    _ = try await claims(way, ["hash": .text(Self.challenge(for: code.claim)), "key": JSON(code.computer)])
  }

  /// Whoever isn't signed in does that first, and so does whoever has been signed out from elsewhere: the way they did before, or they would be in another
  /// account.
  private func claims(_ way: Way, _ body: JSON = .null) async throws -> JSON {
    let way = person?.by ?? way
    for _ in 0..<2 {
      if token.isEmpty { try await enter(way) }
      let now = token
      do { return try await ask("POST", "claims", as: now, body) } catch let e as LinkError where e.code == "signin" { if token == now { forget() } }
    }
    throw Self.no("signin")
  }

  /// How many computers are in this account.
  func computers() async throws -> Int {
    let now = token
    do { return try await ask("GET", "me", as: now)["computers"].count(9999) ?? 0 } catch let e as LinkError where e.code == "signin" {
      if token == now { forget() }
      throw e
    }
  }

  // MARK: At its door

  /// What either end there has of this account and of this iPhone. `entry`: under which name it keeps what has to outlast the app.
  func outside(_ entry: String) -> DoorOutside {
    let service = URL(string: origin)!, port = service.port.map { $0 == (service.scheme == "https" ? 443 : 80) ? "" : ":\($0)" } ?? ""
    return DoorOutside(
      host: service.host()! + port, account: person?.name, ask: { [weak self] in try await self?.atDoor($0, $1) ?? .null },
      kept: { [weak phone] in phone?.kept(entry) ?? .null }, keep: { [weak phone] in phone?.keep($0, as: entry) == true },
      now: { [weak self] in self?.now ?? 0 }, sleep: { try? await Task.sleep(for: .milliseconds($0)) }, random: { .random($0) })
  }

  private func atDoor(_ path: String, _ said: JSON) async throws -> JSON {
    let now = token
    guard !now.isEmpty else { throw Self.no("signin") }
    do { return try await ask("POST", path, as: now, said, patience: .seconds(12 + (said["wait"].int ?? 0)), most: 1 << 18) } catch let e as LinkError where e.code == "signin" {
      if token == now { forget() }
      throw e
    }
  }

  /// By a clock that goes on while the iPhone sleeps, and that nobody sets meanwhile. In milliseconds since 1970. `ahead`: tests.
  @ObservationIgnored package var ahead = 0
  private static let began = (at: Int(Date.now.timeIntervalSince1970 * 1000), clock: ContinuousClock.now)
  private var now: Int { Self.began.at + Int((ContinuousClock.now - Self.began.clock) / .milliseconds(1)) + ahead }

  // MARK: The end of it

  /// Here at once, and there if it can be reached. No pairing ends with it.
  public func signOut() async {
    guard doing == nil, !token.isEmpty else { return }
    let old = token
    (doing, problem) = (.signingOut, nil)
    phone?.stopWaiting()
    defer { if doing == .signingOut { doing = nil } } // somebody can be signing in again by then
    forget()
    do { _ = try await ask("POST", "signout", as: old) } catch let e as LinkError where e.code == "signin" { /* it knew */ } catch where doing == .signingOut {
      sorry("Signed out here only", LinkError(message: "You're signed out on this iPhone. The account service couldn't be reached, so your account's page still lists it. “Sign out everywhere else” there changes that."))
    } catch {}
  }

  /// All of the account, for good. This iPhone stays signed in until the service has said that it's gone.
  public func delete() async {
    guard doing == nil, let person else { return }
    (doing, problem) = (.deleting, nil)
    defer { doing = nil }
    do {
      _ = try await ask("DELETE", "me", as: token)
      phone?.stopWaiting()
      gone = person
      forget()
    } catch {
      var e = error as? LinkError ?? Self.no("later")
      if e.code == "signin" { // from elsewhere. Or it has done this already, and that answer was lost
        forget()
        e.message = "You had been signed out already. If your account is still there, sign in once more and delete it then."
      } else { e.message = "Your account may still be there. \(e.message)" }
      sorry("Couldn't delete your account", e)
    }
  }

  // MARK: The service

  /// One request. Nothing of it is in a log or in an error.
  private func ask(_ method: String, _ path: String, as token: String = "", _ body: JSON = .null, patience: Duration = .seconds(15), most: Int = Incoming.refusal) async throws -> JSON {
    var request = URLRequest(url: URL(string: "\(origin)/v1/\(path)")!)
    request.httpMethod = method
    request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    if !token.isEmpty { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    if !body.isNull {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = Data(body.bytes)
    }
    let session = session, asked = request
    guard let (status, data) = try? await within(patience, { try await Incoming.whole(asked, in: session, most: most) }) else { throw Self.no("network") }
    let said = (try? JSON(Bytes(data))) ?? .null
    guard (200..<300).contains(status) else { throw Self.no(status == 429 ? "often" : said["error"]["code"].text ?? "") }
    return said
  }

  /// Why it didn't work, and what to do: what the service answers, or calls the app back with. The web app says the same (web/account.js).
  private static func no(_ code: String, _ way: Way = .github) -> LinkError {
    let words = switch code {
    case "network": "Couldn't reach the account service. Check this iPhone's internet connection, or try again in a minute."
    case "signin": "You're signed out. Sign in again."
    case "code": "That sign-in was used already, or took too long. Sign in again."
    case "late": "That took too long. Sign in again."
    case "away": "\(way.name) didn't answer. Try again in a few minutes."
    case "often": "Too many requests came from your network or your account. Wait a minute, then try again."
    case "taken": "Somebody else is adding this computer to their account. Type /slash-rc cloud leave on it, then /slash-rc cloud for a new code."
    case "many": "Your account has as many computers as it takes. Remove one on your account's page, and this one comes in by itself."
    case "elsewhere": "This iPhone waits with another number by now. Start again with a new one."
    default: "Something is wrong at the account service. Try again in a few minutes."
    }
    return LinkError(message: words, code: code)
  }

  /// Where it was tapped, or wherever somebody is by then.
  private func sorry(_ title: String, _ error: any Error) {
    let words = (error as? LinkError)?.message ?? "Something went wrong. Try again."
    if places > 0 { problem = words } else { phone?.show(Toast(title: title, text: words, isError: true)) }
  }
}

import Foundation

/// What went wrong with a request or a connection, in words for the person.
public struct LinkError: Error, Sendable {
  public package(set) var message: String
  public package(set) var code = ""
  package var status = 0
  /// What was asked for may have been done. Only the computer's own refusal, sealed and with a code, says that it wasn't: one without a code is a
  /// fault there, which can come after the deed, and one in the clear can be from anybody on the way. Nothing here repeats a request: that is
  /// the person's decision.
  public package(set) var unsure = false
  package var data: JSON = .null
  /// How long to wait at least before the next try.
  package var wait: Duration = .zero

  package init(message: String, code: String = "", status: Int = 0, unsure: Bool = false, data: JSON = .null, wait: Duration = .zero) {
    (self.message, self.code, self.status, self.unsure, self.data, self.wait) = (message, code, status, unsure, data, wait)
  }

  /// It had to wait, and this phone has lost the connection since, or slept. So it doesn't go by itself.
  static let unwanted = LinkError(message: "Not sent.", code: "unwanted", unsure: true)
  /// Whatever was waiting for an answer may or may not have been carried out: only the computer can say.
  static let lost = LinkError(message: "The connection was lost before an answer came.", code: "network", unsure: true)
  /// It came in the clear, so from whoever is at that address. The next connection finds out what is so.
  var isStrange: Bool { status > 0 && data == .null }

  /// The whole session is closed, and not only what was asked for gone. An older computer doesn't say which.
  var isClosed: Bool { code == "gone" && data["closed"].bool == true }

  /// What the computer has sealed: its answer, or its own refusal.
  static func check(_ said: JSON, _ status: Int) throws -> JSON {
    if (200..<300).contains(status) { return said }
    let code = said["code"].text ?? ""
    throw LinkError(message: said["error"].text?.cut(500) ?? "The computer answered \(status).", code: code, status: status, unsure: code.isEmpty, data: said)
  }
}

/// What the two links share: one connection held open for as long as the app wants it, and requests that say plainly when it
/// isn't known whether they arrived. `HomeLink` talks to the computer over the home network, `CloudLink` through a relay. It keeps
/// the rules of web/link-base.js, and docs/sync.md says what they are for.
@MainActor
public class Link {
  /// `refused`: whoever is at the computer's address doesn't know this phone. That can be another computer, so nothing has ended.
  public enum State: String, Sendable { case idle, connecting, live, retry, down, elsewhere, refused, unpaired }

  public struct Status: Equatable, Sendable {
    public package(set) var state = State.idle
    public package(set) var detail = ""
    var code = ""
    /// This app may not use the local network, and only the person can change that.
    public var isBlocked: Bool { code == "blocked" }
  }

  static let quiet = Duration.seconds(50) // the computer speaks at least every 20 to 25 s; silence past this means the connection is dead
  static let hereEvery = Duration.seconds(25) // how often an open, visible app says so
  static let longest = Duration.seconds(20) // between tries, before the random part
  static let setup = Duration.seconds(15) // for the computer to greet this phone. A relay holds a call that comes too early for up to 12 of them
  static let slept = Duration.seconds(20) // nothing runs while a phone sleeps, so this long without a tick was a sleep
  static let api = 1

  package private(set) var status = Status()
  /// What the computer says: a name and what goes with it.
  var onEvent: (String, JSON) -> Void = { _, _ in }
  var onStatus: (Status) -> Void = { _ in }
  /// The session on screen and how much of it this phone has.
  var watching: () -> JSON = { .null }
  /// A number from 0 up to 1. Tests take the waiting out with it.
  var random: () -> Double = { .random(in: 0..<1) }

  private(set) var shown = true
  package private(set) var paired = true
  private var wanted = false
  private var running = false
  package private(set) var tries = 0
  private var hurry = false
  private var attempt: Task<Void, any Error>?
  private var wake: (() -> Void)?
  private var ticker: Task<Void, Never>?
  private(set) var lastHeard = ContinuousClock.now
  private var lastTick = ContinuousClock.now
  private var since = ContinuousClock.now // when this connection began, or this phone last woke up on it
  private var lastHere = ContinuousClock.now
  private var asked: JSON = .null
  private var said = true // whether the app is open, as this connection began with it
  private var watches = 0 // how often it has said which session is on screen

  package var live: Bool { status.state == .live }
  /// It is, and this phone isn't just giving that connection up.
  var lasts: Bool { live && !hurry }

  // What the two kinds do their own way.

  /// Makes a connection and returns, or throws, when it is over. Its task is cancelled to end it.
  func connect() async throws { fatalError("each kind of link has its own") }
  /// Fails whatever was waiting on the connection.
  func disconnected() {}
  /// The session on screen goes on over the other way. This connection is gone, and nobody waits any more for what was asked about a session here.
  func abandon() {}
  package func request(_ method: String, _ path: String, _ body: JSON = [:], timeout: Duration = .seconds(15)) async throws -> JSON { fatalError("each kind of link has its own") }

  private func set(_ state: State, _ detail: String = "", _ code: String = "") {
    let new = Status(state: state, detail: detail, code: code)
    guard status != new else { return }
    status = new
    onStatus(status)
  }

  // MARK: Staying connected

  package func start() {
    guard paired else { return }
    wanted = true
    lastTick = .now
    if ticker == nil {
      ticker = Task { [weak self] in while await elapsed(.seconds(5)) { self?.tick() } }
    }
    guard !running else { return }
    running = true
    tries = 0
    set(.connecting)
    Task { await run() }
  }

  package func stop() {
    wanted = false
    ticker?.cancel()
    ticker = nil
    attempt?.cancel()
    wake?()
  }

  /// Keeps one connection open. Each new try waits longer, up to a cap, by a random amount so that many phones don't come back
  /// in step.
  private func run() async {
    while wanted, paired {
      if tries == 0 { set(.connecting) }
      let attempt = Task { try await connect() }
      self.attempt = attempt
      let setup = Task {
        try await Task.sleep(for: Self.setup)
        if !live { attempt.cancel() }
      }
      var error: (any Error)?
      do { try await attempt.value } catch let e { error = e }
      setup.cancel()
      disconnected()
      guard wanted, paired else { break }
      let known = error as? LinkError
      if known?.code == "elsewhere" {
        wanted = false
        set(.elsewhere, known?.message ?? "")
        break
      }
      tries += 1
      // A computer that is asked too often by a phone that it doesn't know says only that, after a while.
      let isRefused = known?.code == "unpaired" || (known?.code == "throttled" && status.state == .refused)
      // What a limit says is said at once: the next try is up to a minute away.
      set(isRefused ? .refused : tries > 3 || ["blocked", "limit"].contains(known?.code) ? .down : .retry, known?.message ?? "", known?.code ?? "")
      if !hurry { await pause(isRefused ? Self.longest : max(min(Self.longest, .milliseconds(500 << min(tries, 8))) * (0.5 + random() / 2), known?.wait ?? .zero)) }
      hurry = false
    }
    running = false
    if !wanted, status.state != .elsewhere, status.state != .unpaired { set(.idle) }
  }

  private func pause(_ time: Duration) async {
    let sleep = Task { _ = try? await Task.sleep(for: time) }
    wake = { sleep.cancel() }
    await sleep.value
    wake = nil
  }

  /// What a new connection asks to follow. By the time the computer answers, another session may be on screen.
  func follow() -> JSON {
    (asked, said) = (watching(), shown)
    return asked
  }

  /// The connection is up: the computer has greeted this phone.
  func connected() {
    tries = 0
    (lastHeard, lastHere, since) = (.now, .now, .now)
    set(.live)
    if asked["sid"] != watching()["sid"] { Task { await watch() } }
    if said != shown { Task { await here() } }
  }

  func heard() {
    lastHeard = .now
  }

  /// Try again now: the network came back, the app was opened, or the connection has gone quiet.
  package func retry() {
    guard wanted else { return }
    if status.state == .refused { tries = 0 } // whoever has asked for it sees that it tries
    if let wake { return wake() }
    hurry = true
    attempt?.cancel()
  }

  private func tick() {
    let now = ContinuousClock.now, slept = now - lastTick > Self.slept
    lastTick = now
    if slept { since = now }
    guard wanted, live else { return }
    if now - lastHeard > Self.quiet || (slept && now - lastHeard > Self.hereEvery) { return retry() }
    if shown, now - lastHere > Self.hereEvery { Task { await here() } }
  }

  /// Whether this phone has been awake, on this connection, ever since then. If not, whoever wrote something then may not be looking any more,
  /// and what has waited since doesn't go by itself.
  func steady(since then: ContinuousClock.Instant) -> Bool { live && since <= then && .now - max(lastTick, then) <= Self.slept }

  /// The app came to the front, or left it.
  package func setVisible(_ shown: Bool) {
    self.shown = shown
    guard wanted else { return }
    guard live else {
      if shown { wake?() }
      return
    }
    if shown, .now - lastHeard > Self.hereEvery { return retry() }
    Task { await here() }
  }

  /// The phone is on another network, or has one again, or somebody wants to know right now how things stand: tries again at once, or finds out
  /// whether the connection still carries.
  func prove() {
    guard wanted else { return }
    if let wake { wake() } else if live { Task { await here() } }
  }

  /// The computer has to say anew how things stand there: what it tells by itself can still be on its way, as after this phone was asleep. A
  /// connection that is just being made will do.
  func renew() { if live || wake != nil { retry() } }

  /// Nothing answered a request. If nothing else came in since either, the connection is dead. If something did, it's only slow,
  /// and starting over would make it slower still.
  func unanswered(_ error: any Error, since asked: ContinuousClock.Instant) {
    guard let e = error as? LinkError else { return }
    if e.code == "stream" || (e.unsure && lastHeard <= asked) { retry() }
  }

  /// Says that the app is open, and proves that the connection still carries.
  private func here() async {
    let asked = ContinuousClock.now
    lastHere = asked
    do {
      _ = try await request("POST", "/api/here", ["visible": .bool(shown)], timeout: .seconds(8))
      heard()
    } catch { unanswered(error, since: asked) }
  }

  /// The session on screen changed: say so, and get what this phone doesn't have of it. Numbered, because requests can overtake
  /// each other.
  package func watch() async {
    guard live else { return } // connected() does it
    let asked = ContinuousClock.now
    watches += 1
    do { _ = try await request("POST", "/api/watch", watching().with("n", JSON(watches))) } catch { unanswered(error, since: asked) }
  }

  // MARK: The end of a pairing

  /// This phone isn't paired any more, and its keys are good for nothing: the computer has said so under them (`why`), or it was done here.
  func lost(_ why: String = "") {
    paired = false
    stop()
    set(.unpaired, why)
  }

  package func unpair() async throws {
    defer { lost() }
    _ = try await request("DELETE", "/api/devices/me")
  }
}

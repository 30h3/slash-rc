import Foundation

/// What went wrong with a request or a connection, in words for the person.
public struct LinkError: Error, Sendable {
  public package(set) var message: String
  public package(set) var code = ""
  package var status = 0
  /// The request may have reached the computer. Nothing here repeats a request: that is the person's decision.
  public package(set) var unsure = false
  package var data: JSON = .null
  /// How long to wait at least before the next try.
  package var wait: Duration = .zero

  package init(message: String, code: String = "", status: Int = 0, unsure: Bool = false, data: JSON = .null, wait: Duration = .zero) {
    (self.message, self.code, self.status, self.unsure, self.data, self.wait) = (message, code, status, unsure, data, wait)
  }
}

/// What the two links share: one connection held open for as long as the app wants it, and requests that say plainly when it
/// isn't known whether they arrived. `HomeLink` talks to the computer over the home network, `CloudLink` through a relay. It keeps
/// the rules of web/link-base.js, and docs/sync.md says what they are for.
@MainActor
public class Link {
  public enum State: String, Sendable { case idle, connecting, live, retry, down, elsewhere, unpaired }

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
  static let setup = Duration.seconds(12) // for the computer to greet this phone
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
  package private(set) var forgotten = false // its keys are good for nothing any more
  private var wanted = false
  private var running = false
  package private(set) var tries = 0
  private var hurry = false
  private var attempt: Task<Void, any Error>?
  private var wake: (() -> Void)?
  private var ticker: Task<Void, Never>?
  private var lastHeard = ContinuousClock.now
  private var lastTick = ContinuousClock.now
  private var lastHere = ContinuousClock.now
  private var asked: JSON = .null
  private var watches = 0 // how often it has said which session is on screen

  package var live: Bool { status.state == .live }

  // What the two kinds do their own way.

  /// Makes a connection and returns, or throws, when it is over. Its task is cancelled to end it.
  func connect() async throws { fatalError("each kind of link has its own") }
  /// Fails whatever was waiting on the connection.
  func disconnected() {}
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
      ticker = Task { [weak self] in
        while (try? await Task.sleep(for: .seconds(5))) != nil { self?.tick() }
      }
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
      set(tries > 3 || known?.code == "blocked" ? .down : .retry, known?.message ?? "", known?.code ?? "")
      if !hurry { await pause(max(min(Self.longest, .milliseconds(500 << min(tries, 8))) * (0.5 + random() / 2), known?.wait ?? .zero)) }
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
    asked = watching()
    return asked
  }

  /// The connection is up: the computer has greeted this phone.
  func connected() {
    tries = 0
    lastHeard = .now
    lastHere = .now
    set(.live)
    if asked["sid"] != watching()["sid"] { Task { await watch() } }
  }

  func heard() {
    lastHeard = .now
  }

  /// Try again now: the network came back, the app was opened, or the connection has gone quiet.
  package func retry() {
    guard wanted else { return }
    if let wake { return wake() }
    hurry = true
    attempt?.cancel()
  }

  private func tick() {
    let now = ContinuousClock.now, slept = now - lastTick > .seconds(20) // nothing runs while a phone sleeps
    lastTick = now
    guard wanted, live else { return }
    if now - lastHeard > Self.quiet || (slept && now - lastHeard > Self.hereEvery) { return retry() }
    if shown, now - lastHere > Self.hereEvery { Task { await here() } }
  }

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

  /// The phone is on another network, or has one again.
  func networkChanged() {
    guard wanted else { return }
    if let wake { wake() } else if live { Task { await here() } }
  }

  /// Nothing answered a request. If nothing else came in since either, the connection is dead. If something did, it's only slow,
  /// and starting over would make it slower still.
  private func unanswered(_ error: any Error, since asked: ContinuousClock.Instant) {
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

  /// This phone isn't paired any more: `why` is what the computer said, or empty when it was done here. `proven`: the computer said
  /// so under the key that only the two have. Somebody else at its address could have said it otherwise, so then the key is kept
  /// until the person decides.
  func lost(_ why: String = "", proven: Bool = true) {
    paired = false
    forgotten = proven
    stop()
    set(.unpaired, why)
  }

  package func unpair() async throws {
    defer { lost() }
    _ = try await request("DELETE", "/api/devices/me")
  }
}

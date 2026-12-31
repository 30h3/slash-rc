import CryptoKit
import Foundation
import Observation

/// Notifications while the app is closed: that a session needs somebody, and nothing about it (docs/push.md). There is one switch for all
/// computers. Each gets an address of its own for this phone, which this makes, renews and takes back whenever that computer is connected.
@MainActor
@Observable
public final class Bell {
  /// What only iOS can do and say.
  @MainActor
  public protocol System: AnyObject {
    /// Whether the person lets this app notify them. Nil: nobody has asked them yet.
    func isAllowed() async -> Bool?
    /// Asks them, unless they have answered that before.
    func ask() async
    /// Has Apple give this phone an address. It comes to `arrived`, or `refused` hears why not, or neither while the phone is offline.
    func register()
    /// This phone shows nothing that comes for this app from now on, whoever has an address.
    func unregister()
    /// Takes away what has been shown.
    func clear()
  }

  public enum State: Sendable { case off, on, denied }

  /// What one is about. The service writes one of three sentences, and beside it only which computer it is from. push/src/push.mjs has the sentences.
  public enum News: Sendable {
    case attention, shared, suggested

    public init(_ sentence: String) {
      self = switch sentence {
      case "Someone shared a session with you.": .shared
      case "Someone suggested something for a session.": .suggested
      default: .attention
      }
    }
  }

  /// What this phone has left with a computer, for one way to it.
  package struct Ring: Sendable, Equatable {
    package let mark: Bytes // comes back with a notification, and means something to this phone only
    package let key: String // what that computer signs with. It is the same both ways, so it says which pairings lead to one computer
    package var made = "" // what the address was made of, as a hash. Empty: it isn't sure whether there is one
    package var since = Date.distantPast

    package init(mark: Bytes, key: String, made: String = "", since: Date = .distantPast) { (self.mark, self.key, self.made, self.since) = (mark, key, made, since) }
  }

  private static let week: TimeInterval = 7 * 86400 // until an address is renewed. The service takes it for 45 days

  public let service: PushService
  private let system: any System
  private let isDevelopment: Bool
  @ObservationIgnored weak var phone: Phone?
  /// For tests: what day it is, and how long to wait for Apple.
  @ObservationIgnored package var now: () -> Date = { .now }
  @ObservationIgnored package var patience = Duration.seconds(15)

  private var wanted = false
  private var kept = false // the same as it is written down, which is what the next start goes by
  private var isAllowed: Bool?
  private var isKnown = false // whether it is, that is: iOS has said so
  @ObservationIgnored private var secret: Bytes = [] // the phone's names at its computers come from it, and it never leaves this phone
  private var token: Bytes? // the phone's address at Apple. iOS may have another one at the next start, so it is kept nowhere
  @ObservationIgnored private var refusal: String?
  /// It is being turned on, or a test is being sent.
  public private(set) var isBusy = false
  private var noes: [String: String] = [:] // computers that took no address when they were asked, and the code of their answer
  @ObservationIgnored private var telling: [String: Bool] = [:] // computers that are being told, and whether to look at them again after that
  @ObservationIgnored private var tests: [String: ContinuousClock.Instant] = [:] // by mark
  @ObservationIgnored private var round = 0 // counts how often they have ended: nothing more comes of a test from before that

  /// `isDevelopment`: this app is from Xcode, and Apple has an address of its own for those.
  public init(_ service: PushService, _ system: any System, isDevelopment: Bool) { (self.service, self.system, self.isDevelopment) = (service, system, isDevelopment) }

  public var state: State { isAllowed == false ? .denied : wanted && isAllowed == true ? .on : .off }

  /// What that means.
  public var words: String {
    switch state {
    case .off where kept && !wanted: "Off for now. This iPhone couldn't keep that, so they are on again when the app starts."
    case .on where !kept: "On for now. This iPhone couldn't keep that, so they are off again when the app starts."
    case .off: "Off. This iPhone can tell you when a session needs you, when somebody suggests something, or shares a session with you, while this app is closed. Your work is never in it, and no name."
    case .on: "On. While this app is closed, this iPhone tells you when a session needs you, when somebody suggests something, or shares a session with you, and nothing else about it. Open the app once a month, so that it stays on."
    case .denied: "Blocked. Allow notifications for slash-rc in this iPhone's Settings, then come back."
    }
  }
  /// How they get here.
  public var route: String { "They come by way of \(service.host == "push.slash-rc.ai" ? "a server of slash-rc's" : service.host) and Apple. Neither learns what it is about." }

  // MARK: The switch

  package static let entry = "bell" // in the key store, beside the pairings
  private func save() { if phone?.save(["v": 1, "on": .bool(wanted), "secret": .text(secret.b64u)], as: Self.entry) == true { kept = wanted } }

  /// The app has started, and this is what it had kept.
  func start(_ entry: JSON) {
    (wanted, secret) = (entry["on"].bool == true, Bytes(key: entry["secret"].text) ?? [])
    kept = wanted
    look()
  }

  /// Reads what iOS says, at the start and whenever the app comes to the front: the person may have been in its settings.
  func look() {
    system.clear()
    if kept != wanted { save() } // there may be room by now
    Task {
      let says = await system.isAllowed(), was = isKnown ? state : nil
      (isAllowed, isKnown) = (says, true)
      if state == .on {
        if token == nil, !isBusy { system.register() }
      } else if was == .on || (was == nil && !isBusy) { end() } // at a start, too: the app can have been closed right after it had told iOS to begin
    }
  }

  public func turnOn() async {
    guard !isBusy else { return }
    isBusy = true
    defer { isBusy = false }
    await system.ask()
    (isAllowed, isKnown) = (await system.isAllowed(), true)
    if isAllowed == true {
      do { try await register() } catch {
        turnOff() // all of it: a computer may still have an address, and they can have been on until somebody reset this iPhone's settings
        return sorry("Couldn't change notifications", error)
      }
    }
    if secret.isEmpty { secret = .random(32) }
    wanted = true // if they aren't allowed, they are on as soon as somebody allows them
    save()
    if state == .on { phone?.computers.forEach(tell) }
  }

  public func turnOff() {
    wanted = false
    save()
    end()
  }

  /// This phone goes quiet first, whether a computer is connected or not. Then those that are get to know, each of the two ways to one for itself.
  private func end() {
    (token, isBusy) = (nil, false)
    round += 1
    system.unregister()
    phone?.computers.forEach(tell)
  }

  /// Has Apple give this phone an address, and waits for the one that comes then, which may be the same as before.
  private func register() async throws {
    (token, refusal) = (nil, nil)
    system.register()
    let from = ContinuousClock.now
    while token == nil, refusal == nil, .now - from < patience { try await Task.sleep(for: .milliseconds(50)) }
    guard token == nil else { return }
    throw LinkError(message: refusal.map { "Apple gave this iPhone no address for them. iOS says: \($0)" } ?? "This iPhone couldn't reach Apple. Try again when it is online.", code: "apple")
  }

  public func arrived(_ new: Data) {
    guard isBusy || state == .on, (16...100).contains(new.count) else { return }
    token = Bytes(new)
    if state == .on { phone?.computers.forEach(tell) }
  }

  public func refused(_ why: String) { refusal = why }

  // MARK: The computers

  /// Brings what a computer has in line with what is wanted here. One thing after the other: what changes meanwhile comes after that.
  func tell(_ c: Computer) {
    guard isKnown, c.live else { return }
    guard telling[c.id] == nil else { return telling[c.id] = true }
    telling[c.id] = false
    Task {
      repeat {
        telling[c.id] = false
        let isOn = state == .on
        do {
          try await (isOn ? leave(c) : take(c))
          noes[c.id] = nil
        } catch { noes[c.id] = isOn ? (error as? LinkError)?.code ?? "" : nil } // whatever it was, the next connection tries again
      } while telling[c.id] == true && c.live
      telling[c.id] = nil
    }
  }

  /// Leaves an address there, unless it has a good one.
  private func leave(_ c: Computer) async throws {
    guard token != nil else { return } // once it is here, this comes again
    let said = try await c.link.request("GET", "/api/push"), key = said["key"].text ?? "", had = c.entry.ring
    guard let token, let made = made(for: key, asGuest: c.isRungAsGuest) else { return } // no token any more: they were turned off meanwhile
    let computer = Bytes(b64u: key) ?? []
    if said["on"].bool == true, let had, had.key == key, isGood(had, at: c, for: Self.week) { return }
    var ring = Ring(mark: had?.mark ?? .random(8), key: key)
    let address = try service.address(for: computer, asGuest: c.isRungAsGuest, token: token, mark: ring.mark, isDevelopment: isDevelopment, at: now())
    c.keep(ring) // before it goes: if only the answer is lost, that computer rings with this mark
    do {
      _ = try await c.link.request("POST", "/api/push", ["endpoint": .text(address), "phone": .text(name(at: computer))])
    } catch let e as LinkError where !e.unsure {
      c.keep(said["on"].bool == true ? had : nil) // what it had there, or nothing
      throw e
    }
    (ring.made, ring.since) = (made, now())
    c.keep(ring)
  }

  /// Takes it back. The computer lets go of whatever it has for this phone then, the other way's address, too.
  private func take(_ c: Computer) async throws {
    guard let key = c.entry.ring?.key, let computer = Bytes(b64u: key) else { return }
    _ = try await c.link.request("DELETE", "/api/push", ["phone": .text(name(at: computer))])
    c.keep(nil)
    if state == .on { phone?.computers.filter { $0 !== c && $0.entry.ring?.key == key }.forEach(tell) } // again: so that one may have to be left anew
  }

  /// What a computer knows this phone by: the same at home and through Cloud, and another name at each computer, so that two of them can't tell
  /// that they know the same phone.
  private func name(at computer: Bytes) -> String { Bytes(HMAC<SHA256>.authenticationCode(for: computer, using: SymmetricKey(data: secret)).prefix(16)).b64u }

  /// What an address for a computer is made of now, but for its day. Where this phone is a guest, one of the first kind, from an app of before there were two,
  /// is never what it would be made of now, so that computer gets another one as soon as it is connected.
  private func made(for key: String, asGuest: Bool) -> String? {
    token.map { Bytes(SHA256.hash(data: Data("\(service.host) \(service.line) \(key) \($0.b64u) \(isDevelopment)\(asGuest ? " guest" : "")".utf8))).b64u }
  }

  /// Whether a computer can ring with what it has. Before this start has a token, it is taken for the one of the last.
  private func isGood(_ ring: Ring, at c: Computer, for time: TimeInterval) -> Bool {
    !ring.made.isEmpty && ring.made == (made(for: ring.key, asGuest: c.isRungAsGuest) ?? ring.made) && abs(ring.since.timeIntervalSince(now())) < time
  }

  /// The computers that are connected and have an address, each once.
  private var near: [Computer] {
    var keys: Set<String> = []
    return phone?.computers.filter { c in c.live && c.entry.ring.map { keys.insert($0.key).inserted } == true } ?? []
  }

  /// What stands in the way with some of the computers, a line for each.
  public var lines: [String] { stuck.map(\.line) }

  /// The computers that can't ring this phone as things are, but for those that are just being asked.
  private var stuck: [(name: String, isLive: Bool, line: String)] {
    guard state == .on, let phone else { return [] }
    return phone.computers.compactMap { c in
      let ways = phone.ways(to: c), name = phone.name(of: c), isLive = ways.contains(where: \.live)
      guard c.link.paired, phone.computers.first(where: { way in ways.contains { $0 === way } }) === c else { return nil } // two ways, one line
      if ways.contains(where: { way in way.entry.ring.map { isGood($0, at: way, for: 45 * 86400) } == true }) { return nil }
      switch ways.compactMap({ noes[$0.id] }).first {
      case "service": return (name, isLive, "\(name) needs a newer slash-rc for this.")
      case "room": return (name, isLive, "\(name) couldn't write this down. Its disk may be full.")
      case _? where isLive: return (name, isLive, "\(name) didn't take it. The app tries again with the next connection.")
      default: return isLive ? nil : (name, isLive, "\(name) gets to know once it's connected.")
      }
    }
  }

  // MARK: A test

  /// Has every computer that is connected send one. If they are turned off meanwhile, nothing more comes of it.
  public func test() async {
    guard !isBusy, let phone else { return }
    isBusy = true
    let now = round
    var isSent = false, failed: [(name: String, error: any Error)] = []
    do {
      if token == nil { try await register() } else { phone.computers.forEach(tell) } // whoever took no address before can have one now
      while !telling.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
      for (c, one) in near.map({ c in (c, Task { try await ring(c, now) }) }) {
        do {
          try await one.value
          isSent = true
        } catch { failed.append((phone.name(of: c), error)) }
      }
    } catch { failed = [("", error)] }
    guard round == now else { return }
    isBusy = false
    if token != nil { failed += stuck.filter(\.isLive).map { ($0.name, LinkError(message: $0.line)) } }
    if isSent { phone.show(Toast(title: "Sent", text: "It should show on this iPhone in a few seconds.")) }
    for one in failed { sorry(isSent || failed.count > 1 ? "\(one.name) couldn't send it" : "Couldn't send it", one.error) }
    if !isSent, failed.isEmpty { sorry("Couldn't send it", LinkError(message: "None of the computers that could is connected right now.")) }
  }

  private func ring(_ c: Computer, _ now: Int) async throws {
    func send() async throws {
      guard round == now else { throw CancellationError() }
      if let mark = c.entry.ring?.mark.b64u { tests[mark] = .now }
      _ = try await c.link.request("POST", "/api/push", ["test": true], timeout: .seconds(25))
    }
    do { try await send() } catch let e as LinkError where e.code == "gone" && round == now {
      // That address has ended, and the computer has forgotten it. This phone may have a new one at Apple, and with that all are told.
      try await register()
      while telling[c.id] != nil { try await Task.sleep(for: .milliseconds(50)) }
      try await send()
    }
  }

  private func sorry(_ what: String, _ error: any Error) {
    phone?.show(Toast(title: what, text: (error as? LinkError)?.message ?? "Something went wrong. Try again.", isError: true))
  }

  // MARK: One has come

  /// Whether to show one that comes while somebody has the app open. A computer doesn't ring a phone that is looking, so it is from one that isn't
  /// connected right now, or it is a test. From one that this phone doesn't know any more it leads nowhere. Where this phone is a guest nothing needs it.
  public func shows(_ mark: String, about news: News = .attention) -> Bool {
    let ways = phone?.ways(from: mark) ?? []
    if ways.contains(where: \.isGuest), news != .shared { return false }
    return !ways.isEmpty && (!ways.contains(where: \.live) || tests[mark].map { .now - $0 < .seconds(60) } == true)
  }
}

extension Bell.Ring {
  var json: JSON { ["mark": .text(mark.b64u), "key": .text(key), "made": .text(made), "since": JSON(Int(since.timeIntervalSince1970 * 1000))] }

  init?(_ d: JSON) {
    guard let mark = d["mark"].text.flatMap(Bytes.init(b64u:)), mark.count == 8, let key = d["key"].text else { return nil }
    self.init(mark: mark, key: key, made: d["made"].text ?? "", since: d["since"].time ?? .distantPast)
  }
}

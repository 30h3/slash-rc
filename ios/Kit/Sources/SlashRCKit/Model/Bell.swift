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

  /// What this phone has left with a computer, for one way to it.
  package struct Ring: Sendable, Equatable {
    package let mark: Bytes // comes back with a notification, and means something to this phone only
    package let key: String // what that computer signs with. It is the same both ways, so it says which pairings lead to one computer
    package var made = "" // what the address was made of, as a hash. Empty: it isn't sure whether there is one
    package var since = Date.distantPast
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
  private var isAllowed: Bool?
  private var isKnown = false // whether it is, that is: iOS has said so
  @ObservationIgnored private var secret: Bytes = [] // the phone's names at its computers come from it, and it never leaves this phone
  private var token: Bytes? // the phone's address at Apple. iOS may have another one at the next start, so it is kept nowhere
  @ObservationIgnored private var refusal: String?
  /// It is being turned on, or a test is being sent.
  public private(set) var isBusy = false
  private var noes: [String: String] = [:] // computers that said no, and why: "service", their slash-rc is too old for this one, or "room", a full disk
  @ObservationIgnored private var telling: [String: Bool] = [:] // computers that are being told, and whether to look at them again after that
  @ObservationIgnored private var tests: [String: ContinuousClock.Instant] = [:] // by mark

  /// `isDevelopment`: this app is from Xcode, and Apple has an address of its own for those.
  public init(_ service: PushService, _ system: any System, isDevelopment: Bool) { (self.service, self.system, self.isDevelopment) = (service, system, isDevelopment) }

  public var state: State { isAllowed == false ? .denied : wanted && isAllowed == true ? .on : .off }

  /// What that means, in the words of the web app (`NOTIFY` in web/app.js).
  public var words: String {
    switch state {
    case .off: "Off. When a session needs you and this app is closed, this iPhone can show “A session needs your attention.” Your work is never in it."
    case .on: "On. When a session needs you and this app is closed, this iPhone shows “A session needs your attention.” and nothing else. Open the app once a month, so that it stays on."
    case .denied: "Blocked. Allow notifications for slash-rc in this iPhone's Settings, then come back."
    }
  }
  /// How they get here.
  public var route: String { "They come by way of \(service.host == "push.slash-rc.ai" ? "a server of slash-rc's" : service.host) and Apple. Neither learns what it is about." }

  // MARK: The switch

  package static let entry = "bell" // in the key store, beside the pairings
  private func save() { phone?.save(["v": 1, "on": .bool(wanted), "secret": .text(secret.b64u)], as: Self.entry) }

  /// The app has started, and this is what it had kept.
  func start(_ kept: JSON) {
    (wanted, secret) = (kept["on"].bool == true, Bytes(key: kept["secret"].text) ?? [])
    look()
  }

  /// Reads what iOS says, at the start and whenever the app comes to the front: the person may have been in its settings.
  func look() {
    system.clear()
    Task {
      let was = isKnown ? state : nil
      (isAllowed, isKnown) = (await system.isAllowed(), true)
      guard !isBusy else { return }
      if state == .on {
        if token == nil { system.register() }
      } else if wanted, was != state { end() }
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

  /// This phone goes quiet first, whether a computer is connected or not. Then those that are get to know.
  private func end() {
    token = nil
    system.unregister()
    near.forEach(tell)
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
        do {
          try await (state == .on ? leave(c) : take(c))
          noes[c.id] = nil
        } catch { // whatever it was, the next connection tries again
          if let code = (error as? LinkError)?.code, ["service", "room"].contains(code) { noes[c.id] = code }
        }
      } while telling[c.id] == true && c.live
      telling[c.id] = nil
    }
  }

  /// Leaves an address there, unless it has a good one.
  private func leave(_ c: Computer) async throws {
    guard token != nil else { return } // once it is here, this comes again
    let said = try await c.link.request("GET", "/api/push"), key = said["key"].text ?? "", had = c.entry.ring
    guard let token, let computer = Bytes(b64u: key), let made = made(for: key) else { return } // no token any more: they were turned off meanwhile
    if said["on"].bool == true, let had, had.key == key, isGood(had, for: Self.week) { return }
    var ring = Ring(mark: had?.mark ?? .random(8), key: key)
    let address = try service.address(for: computer, token: token, mark: ring.mark, isDevelopment: isDevelopment, at: now())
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

  /// Takes it back, for both ways there are to that computer.
  private func take(_ c: Computer) async throws {
    guard let key = c.entry.ring?.key, let computer = Bytes(b64u: key) else { return }
    _ = try await c.link.request("DELETE", "/api/push", ["phone": .text(name(at: computer))])
    for way in phone?.computers ?? [] where way.entry.ring?.key == key {
      way.keep(nil)
      if way !== c { tell(way) } // they may be on again by now
    }
  }

  /// What a computer knows this phone by: the same at home and through Cloud, and another name at each computer, so that two of them can't tell
  /// that they know the same phone.
  private func name(at computer: Bytes) -> String { Bytes(HMAC<SHA256>.authenticationCode(for: computer, using: SymmetricKey(data: secret)).prefix(16)).b64u }

  /// What an address for a computer is made of now, but for its day.
  private func made(for key: String) -> String? {
    token.map { Bytes(SHA256.hash(data: Data("\(service.host) \(service.line) \(key) \($0.b64u) \(isDevelopment)".utf8))).b64u }
  }

  /// Whether a computer can ring with what it has. Before this start has a token, it is taken for the one of the last.
  private func isGood(_ ring: Ring, for time: TimeInterval) -> Bool {
    !ring.made.isEmpty && ring.made == (made(for: ring.key) ?? ring.made) && abs(ring.since.timeIntervalSince(now())) < time
  }

  /// The computers that are connected and have an address, each once.
  private var near: [Computer] {
    var keys: Set<String> = []
    return phone?.computers.filter { c in c.live && c.entry.ring.map { keys.insert($0.key).inserted } == true } ?? []
  }

  /// What stands in the way with some of the computers, a line for each.
  public var lines: [String] {
    guard state == .on, let phone else { return [] }
    return phone.computers.compactMap { c in
      let ways = phone.ways(to: c)
      guard c.link.paired, phone.computers.first(where: { way in ways.contains { $0 === way } }) === c else { return nil } // two ways, one line
      if ways.contains(where: { $0.entry.ring.map { isGood($0, for: 45 * 86400) } == true }) { return nil } // it can ring
      if let no = ways.compactMap({ noes[$0.id] }).first { return "\(phone.name(of: c)) \(no == "service" ? "needs a newer slash-rc for this." : "couldn't write this down. Its disk may be full.")" }
      return ways.contains(where: \.live) ? nil : "\(phone.name(of: c)) gets to know once it's connected."
    }
  }

  // MARK: A test

  /// Has every computer that is connected send one.
  public func test() async {
    guard !isBusy else { return }
    isBusy = true
    defer { isBusy = false }
    do {
      if token == nil { try await register() }
      while !telling.isEmpty { try await Task.sleep(for: .milliseconds(50)) } // somebody may have turned it on just now
    } catch { return sorry("Couldn't send it", error) }
    var isSent = false
    let all = near.map { c in (c, Task { try await ring(c) }) }
    for (c, one) in all {
      do {
        try await one.value
        isSent = true
      } catch { sorry(all.count > 1 ? "\(c.name) couldn't send it" : "Couldn't send it", error) }
    }
    if isSent { phone?.show(Toast(title: "Sent", text: "It should show on this iPhone in a few seconds.")) }
    if all.isEmpty { sorry("Couldn't send it", LinkError(message: "None of the computers that could is connected right now.")) }
  }

  private func ring(_ c: Computer) async throws {
    func send() async throws {
      if let mark = c.entry.ring?.mark.b64u { tests[mark] = .now }
      _ = try await c.link.request("POST", "/api/push", ["test": true], timeout: .seconds(25))
    }
    do { try await send() } catch let e as LinkError where e.code == "gone" {
      // That address has ended, and the computer has forgotten it. This phone may have a new one at Apple.
      try await register()
      try await leave(c)
      try await send()
    }
  }

  private func sorry(_ what: String, _ error: any Error) {
    phone?.show(Toast(title: what, text: (error as? LinkError)?.message ?? "Something went wrong. Try again.", isError: true))
  }

  // MARK: One has come

  /// Whether to show one that comes while somebody has the app open. A computer doesn't ring a phone that is looking, so it is from one that isn't
  /// connected right now, or it is a test. From one that this phone doesn't know any more it leads nowhere.
  public func shows(_ mark: String) -> Bool {
    let ways = phone?.ways(from: mark) ?? []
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

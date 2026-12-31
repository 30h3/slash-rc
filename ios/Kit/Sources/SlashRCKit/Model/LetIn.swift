import Foundation
import Observation

/// Letting in another phone from this one. It shows a number, somebody types that here, and each computer that this phone manages makes a code for it, which goes
/// to it sealed. Door/ has how that is safe, and docs/sync.md what a computer lets a phone do ("What is connected").
@MainActor
@Observable
public final class LetIn {
  public enum State: Sendable, Equatable {
    /// Nobody has typed a number yet, or `problem` says what was wrong with the last one.
    case asking
    /// It is typed, and whoever shows it hasn't answered yet.
    case looking
    /// The computers make codes for the phone that is called like that.
    case giving(to: String)
    case done(Went)
  }

  public struct Went: Sendable, Equatable {
    /// What the other phone is called.
    public let phone: String
    /// The computers that it has come to, by their names, and those that it has a code for and hasn't come to.
    public let isOn: [String], isNotOn: [String]
    /// The computers that aren't connected to this phone, so they know nothing of the other one.
    public let away: [String]
    /// Those that didn't let it in, and why.
    public let refused: [Refusal]
  }
  public struct Refusal: Sendable, Equatable { public let computer: String, why: String }

  /// The computers that this phone could let another one in on, those that it may not, and those that aren't connected.
  public struct Reach: Sendable, Equatable { public var yes: [String] = [], no: [String] = [], away: [String] = [] }

  public private(set) var state = State.asking
  public private(set) var problem: String?
  /// Why nobody can be reached right now. It goes on by itself then.
  public private(set) var trouble: String?
  /// Nil until they have been asked.
  public private(set) var reach: Reach?

  /// Whom somebody lets in as a guest, on their word that this person's phone shows the number. Nil: it is another phone of their own.
  public let guest: People.Someone?
  private let phone: Phone
  @ObservationIgnored private var end: DoorDevice?

  /// Nil if this app was built without an account service.
  public init?(from phone: Phone, guest: People.Someone? = nil) {
    guard phone.account != nil else { return nil }
    (self.phone, self.guest) = (phone, guest)
  }

  /// The app is back on the screen.
  func wake() { end?.wake() }

  // MARK: Where

  private struct Host {
    let computer: Computer
    var phones: Set<String> = [] // that are paired with it, by their ids there
    var isIn = false // the guest has been let in there before
  }

  /// Asks each computer that is connected whether this phone manages it.
  public func look() async { _ = await hosts() }

  private func hosts() async -> [Host] {
    let asked = phone.machines.map { c in (c, phone.front(of: c).live ? Task { try await phone.connected(to: c) } : nil) }
    var hosts: [Host] = [], reach = Reach()
    for (c, answer) in asked {
      switch await answer?.result {
      case .success(let all) where all["all"].bool == true && (guest == nil || phone.front(of: c).takesGuests):
        hosts.append(Host(computer: c, phones: Set(all["phones"].list.compactMap { $0["id"].text }), isIn: all["guests"].list.contains { $0["id"].text == guest?.id }))
        reach.yes.append(c.name)
      case .failure(let e as LinkError) where e.unsure || e.code == "offline": reach.away.append(c.name)
      case nil: reach.away.append(c.name)
      default: reach.no.append(c.name)
      }
    }
    reach.no.removeAll { reach.yes.contains($0) } // the same computer twice, paired one by one
    self.reach = reach
    return hosts
  }

  // MARK: The number

  /// Somebody has typed the number that the other phone shows. That goes on also if they look at something else meanwhile.
  public func letIn(_ number: String) async {
    switch state { case .asking, .done: break; default: return }
    guard let account = phone.account else { return }
    (state, problem, trouble) = (.looking, nil, nil)
    let hosts = await hosts()
    guard !hosts.isEmpty else { return sorry("None of your computers that this phone may let \(guest == nil ? "another one" : "a guest") in on is connected right now.") }
    let door = guest.flatMap { DoorGuest(of: account.person?.handle ?? "", as: $0.name ?? "") }
    guard guest == nil || door != nil else { return sorry("Both of you need a user name for that.") }
    // Whoever isn't the person themselves hears no names: not of this phone, and not of a computer that doesn't let them in.
    let end = DoorDevice(account.outside("tried"), from: door.map { "@\($0.of)" } ?? phone.name, guest: door)
    (self.end, phone.letsIn) = (end, self)
    end.onTrouble = { [weak self] in self?.trouble = $0?.message }
    defer { (self.end, trouble) = (nil, nil) }
    var given: Set<String> = [], refused: [String: Refusal] = [:], name = "", failure: (any Error)?
    do {
      _ = try await end.letIn(number) { [self] theirs, person, more in
        if let guest, person != guest.id { throw LinkError(message: "\(guest.title) isn't connected with you the way that this phone knows. Look at the list of people again.", code: "person") }
        name = guest?.title ?? theirs
        state = .giving(to: name)
        if guest == nil { more([], reach?.away ?? []) }
        await withTaskGroup(of: (Computer, Result<String, any Error>).self) { [phone] codes in
          for c in hosts.map(\.computer) {
            codes.addTask { do { return (c, .success(try await phone.code(from: c, for: theirs, guest: door.map { ($0.who, person ?? "") }))) } catch { return (c, .failure(error)) } }
          }
          for await (c, code) in codes { // as they come: one that takes long keeps nobody waiting
            switch code {
            case .success(let code):
              more([code], [])
              given.insert(c.id)
            case .failure(let error):
              refused[c.id] = Refusal(computer: c.name, why: (error as? LinkError)?.message ?? "It didn't answer.")
              if guest == nil { more([], [c.name]) }
            }
          }
        }
      }
    } catch { failure = error }
    let asked = hosts.filter { given.contains($0.computer.id) }, isOn = await come(to: asked, within: failure == nil ? .seconds(20) : .seconds(5))
    if isOn.isEmpty, let failure { return sorry((failure as? LinkError)?.message ?? "Something went wrong. Try again.") }
    let names = [true, false].map { on in asked.map(\.computer).filter { isOn.contains($0.id) == on }.map(\.name) }
    state = .done(Went(phone: name, isOn: names[0], isNotOn: names[1], away: reach?.away ?? [], refused: hosts.compactMap { refused[$0.computer.id] }))
  }

  private func sorry(_ words: String) { (state, problem) = (.asking, words) }

  /// The other phone has said how many codes it got. Whether it has come with them only the computers know. Once it is at one of them, the rest is a matter of
  /// seconds, or it was there already and has no use for another code.
  private func come(to hosts: [Host], within time: Duration) async -> Set<String> {
    var isOn: Set<String> = [], ends = ContinuousClock.now + time
    while true {
      for host in hosts where !isOn.contains(host.computer.id) {
        guard let said = try? await phone.connected(to: host.computer) else { continue }
        if let guest {
          if let one = said["guests"].list.first(where: { $0["id"].text == guest.id }), !host.isIn || one["here"].bool == true { isOn.insert(host.computer.id) }
          continue
        }
        let all = said["phones"].list
        guard let me = all.first(where: { $0["me"].bool == true })?["id"] else { continue }
        if all.contains(where: { $0["by"]["id"] == me && !host.phones.contains($0["id"].text ?? "") }) { isOn.insert(host.computer.id) }
      }
      if !isOn.isEmpty { ends = min(ends, .now + .seconds(5)) }
      guard isOn.count < hosts.count, .now < ends, await elapsed(.milliseconds(500)) else { return isOn }
    }
  }
}

extension Phone {
  /// What is connected to a computer, as far as this phone may know it.
  fileprivate func connected(to c: Computer) async throws -> JSON { try await front(of: c).link.request("GET", "/api/connections", timeout: .seconds(8)) }

  /// A pairing code that this computer makes for one more phone, which is called `name`. If it doesn't answer in time, the other phone still hears
  /// that it's missing.
  /// For a guest it is another kind of code: what comes with that sees what is shared with them, and nothing else.
  fileprivate func code(from c: Computer, for name: String, guest: (user: String, person: String)?) async throws -> String {
    let said = if let guest { try await manage(c, "POST", "/api/guests", ["person": .text(guest.person), "user": .text(guest.user)], timeout: .seconds(17)) } else {
      try await manage(c, "POST", "/api/devices", ["name": .text(name)], timeout: .seconds(17))
    }
    guard let code = said["code"].text.flatMap({ PairCode($0) }) else { throw LinkError(message: "\(c.name)'s answer didn't check out. Try again.", code: "answer") }
    guard code.origin == account?.app else { throw LinkError(message: "\(c.name) goes by a relay of its own. Pair the new phone there, with /slash-rc cloud pair.", code: "app") }
    return said["code"].text!
  }
}

import Foundation
import Observation

/// A new phone at the door of its person's account, as they see it: a number that they type on a device which is in already, and then the computers that
/// this phone is paired with. DoorPhone.swift has what goes on behind that.
@MainActor
@Observable
public final class Door {
  public enum State: Sendable, Equatable {
    /// There is no number yet, or none between two.
    case opening
    case number(String)
    /// Somebody has typed it on the device that is called like that, and this phone is pairing with their computers.
    case entering(from: String)
    case isIn(In)
    /// Nobody waits any more. Why, and what to do.
    case over(String)
  }

  public struct In: Sendable, Equatable {
    /// What let this phone in.
    public let from: String
    /// The computers that it is paired with now, by their names. `isNew`: it was in on none of them before.
    public let computers: [String], isNew: Bool
    /// Those that couldn't be reached from there, and how many this phone couldn't reach itself.
    public let missing: [String], lost: Int
    /// The other device broke off before it was done, so there may be more.
    public let isCutShort: Bool
    /// Whose guest this phone is there. Then none of the computers has a name here: which ones somebody else has is theirs to know.
    public var guest: DoorGuest?

    /// What stands above the sessions once: the beginning, which is what matters, and the rest.
    public var words: (first: String, rest: String) {
      if let guest { return (isNew ? "@\(guest.of) let you in." : "@\(guest.of) had let you in already.", " What they share with you shows here.") }
      let at = computers.map { $0.cut(Connected.name) }.listed(), who = from.cut(Connected.name), n = missing.count + lost
      let add = "ap Connections and the button at the end of the page, then Show a number."
      var says = " on \(at).\(isNew && at != who ? " \(who) let it in." : "")"
      if n > 0 {
        let others = !missing.isEmpty ? (missing.map { $0.cut(Connected.name) } + (lost > 0 ? ["\(lost) more"] : [])).listed() : lost == 1 ? "One of your computers" : "\(lost) of your computers"
        says += " \(others) couldn't be reached. Once \(n > 1 ? "they're" : "it's") on, t\(add)"
      } else if isCutShort { says += " \(who) broke off before it was done, so some of your computers may be missing. To add them, t\(add)" }
      return (isNew ? "This phone is in," : "This phone was in already,", says)
    }
  }

  public private(set) var state = State.opening { didSet { onState(state) } }
  /// How often somebody has come with another number.
  public private(set) var tried = 0
  /// Whether that was while the number is there that shows now, or one before it.
  public enum Others: Sendable { case none, now, before }
  public private(set) var others = Others.none
  /// The number before this one was typed while this phone was asleep or offline, so it may have been this person, with the right one. What to say about that.
  public private(set) var asleep: String?
  /// Why nobody can be reached right now. It goes on by itself then.
  public private(set) var trouble: String?

  /// At somebody else's door: whose, and as whom this phone waits there. Both stand beside the number, since they have to be right, too.
  public let guest: DoorGuest?
  private let outside: DoorOutside
  private let name: String
  /// Pairs with the computer that a code is from, and gives what that is called. Nil: nobody is there for it any more.
  private let enter: (_ code: String) async throws -> (name: String, isNew: Bool)?
  @ObservationIgnored private var end: DoorPhone?
  @ObservationIgnored private var woke: String? // the same, until there is another number
  @ObservationIgnored private var run: Task<Void, Never>?
  /// Tests: what is on the screen, what the device that lets this phone in says, and how it ended.
  @ObservationIgnored package var onState: (State) -> Void = { _ in }
  @ObservationIgnored package var onTried: (_ n: Int, _ asleep: Bool) -> Void = { _, _ in }
  @ObservationIgnored package var onIn: (_ from: String, _ codes: [String]) -> Void = { _, _ in }
  @ObservationIgnored package var onEnd: (Result<DoorPhone.In, any Error>) -> Void = { _ in }

  /// `name`: what this phone is called on the device that lets it in, and on the computers.
  package init(_ outside: DoorOutside, name: String, guest: DoorGuest? = nil, enter: @escaping (_ code: String) async throws -> (name: String, isNew: Bool)?) {
    (self.outside, self.name, self.guest, self.enter) = (outside, name, guest, enter)
  }

  /// Waits there with a number, or with a new one. `isTapped`: somebody wants it, however many others have come.
  package func stand(isTapped: Bool = false) {
    run?.cancel()
    let end = DoorPhone(outside, name: name, guest: guest)
    (self.end, state, trouble, asleep, woke, others) = (end, .opening, nil, nil, nil, .none)
    let isNow = { [weak self] in self?.end === end }
    var pairs: [Task<(name: String, isNew: Bool)?, any Error>] = []
    end.onNumber = { [weak self] number in
      guard let self, isNow() else { return }
      if number != nil { (asleep, woke, others) = (woke, nil, others == .none ? .none : .before) }
      state = number.map(State.number) ?? .opening
    }
    end.onTried = { [weak self, outside] asleep in // also if there is another number by now
      guard let self else { return }
      tried += 1
      if asleep { woke = outside.no("phone", "asleep", guest, [:]).message } else { others = .now }
      onTried(tried, asleep)
    }
    end.onTrouble = { [weak self] e in if isNow() { self?.trouble = e?.message } }
    end.onIn = { [weak self] from, codes in
      guard let self, isNow() else { return }
      state = .entering(from: from)
      pairs += codes.map { code in Task { [enter] in try await enter(code) } }
      onIn(from, codes)
    }
    run = Task { [weak self] in
      let went: Result<DoorPhone.In, any Error>
      do { went = .success(try await end.stand(tapped: isTapped)) } catch { went = .failure(error) }
      guard let self, isNow() else { return }
      onEnd(went)
      var computers: [String] = [], old: [String] = [], lost = 0
      for pair in pairs {
        guard let (name, isNew) = try? await pair.value else { lost += 1; continue }
        if isNew { if !computers.contains(name) { computers.append(name) } } else if !old.contains(name) { old.append(name) }
      }
      guard isNow() else { return }
      trouble = nil
      let got = try? went.get()
      if case .entering(let from) = state, !computers.isEmpty || !old.isEmpty {
        state = .isIn(In(from: from, computers: (computers.isEmpty ? old : computers).sorted(), isNew: !computers.isEmpty, missing: got?.missing ?? [], lost: lost, isCutShort: got?.isWhole != true, guest: guest))
      } else if case .failure(let error) = went {
        state = .over((error as? LinkError)?.message ?? "")
      } else {
        let typed = guest.map { "@\($0.of) typed the number" } ?? "The number was typed on \(got?.from ?? "another device")"
        state = .over("\(typed), but no computer has answered this phone. One has to be awake and online. Then start again with a new number.")
      }
    }
  }

  /// Nobody wants a number any more.
  package func leave() { run?.cancel() }

  /// The app is back on the screen.
  package func wake() { end?.wake() }
}

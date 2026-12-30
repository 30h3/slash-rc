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
    /// The computers that it is paired with now, by their names.
    public let computers: [String]
    /// Those that couldn't be reached from there, and how many this phone couldn't reach itself.
    public let missing: [String], lost: Int
    /// The other device broke off before it was done, so there may be more.
    public let isCutShort: Bool
  }

  public private(set) var state = State.opening { didSet { onState(state) } }
  /// How often somebody has come with another number.
  public private(set) var tried = 0
  /// The last of them came while this phone was asleep or offline, so it may have been this person, with the right one. What to say about that, beside the new one.
  public private(set) var asleep: String?
  /// Why nobody can be reached right now. It goes on by itself then.
  public private(set) var trouble: String?

  private let outside: DoorOutside
  private let name: String
  /// Pairs with the computer that a code is from, and gives what that is called. Nil: nobody is there for it any more.
  private let enter: (_ code: String) async throws -> String?
  @ObservationIgnored private var end: DoorPhone?
  @ObservationIgnored private var run: Task<Void, Never>?
  /// Tests: what is on the screen, what the device that lets this phone in says, and how it ended.
  @ObservationIgnored package var onState: (State) -> Void = { _ in }
  @ObservationIgnored package var onTried: (_ n: Int, _ asleep: Bool) -> Void = { _, _ in }
  @ObservationIgnored package var onIn: (_ from: String, _ codes: [String]) -> Void = { _, _ in }
  @ObservationIgnored package var onEnd: (Result<DoorPhone.In, any Error>) -> Void = { _ in }

  /// `name`: what this phone is called on the device that lets it in, and on the computers.
  package init(_ outside: DoorOutside, name: String, enter: @escaping (_ code: String) async throws -> String?) { (self.outside, self.name, self.enter) = (outside, name, enter) }

  /// Waits there with a number, or with a new one. `isTapped`: somebody wants it, however many others have come.
  package func stand(isTapped: Bool = false) {
    run?.cancel()
    let end = DoorPhone(outside, name: name)
    (self.end, state, trouble, asleep) = (end, .opening, nil, nil)
    let isNow = { [weak self] in self?.end === end }
    var pairs: [Task<String?, any Error>] = []
    end.onNumber = { [weak self] number in if isNow() { self?.state = number.map(State.number) ?? .opening } }
    end.onTried = { [weak self, outside] asleep in // also if there is another number by now
      guard let self else { return }
      tried += 1
      self.asleep = asleep ? Words.atDoor("phone", "asleep", account: outside.account, [:]).message : nil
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
      var computers: [String] = [], lost = 0
      for pair in pairs {
        if let name = try? await pair.value { if !computers.contains(name) { computers.append(name) } } else { lost += 1 }
      }
      guard isNow() else { return }
      trouble = nil
      let got = try? went.get()
      if case .entering(let from) = state, !computers.isEmpty {
        state = .isIn(In(from: from, computers: computers, missing: got?.missing ?? [], lost: lost, isCutShort: got?.isWhole != true))
      } else if case .failure(let error) = went {
        state = .over((error as? LinkError)?.message ?? "")
      } else {
        state = .over("The number was typed on \(got?.from ?? "another device"), but no computer has answered this phone. One has to be awake and online. Then start again with a new number.")
      }
    }
  }

  /// Nobody wants a number any more.
  package func leave() { run?.cancel() }

  /// The app is back on the screen.
  package func wake() { end?.wake() }
}

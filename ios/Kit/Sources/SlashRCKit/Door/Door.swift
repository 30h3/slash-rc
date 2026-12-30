import Foundation
import Observation

/// A new phone at the door of its person's account, as they see it: a number that they type on a device which is in already, and then the computers that
/// this phone reaches. DoorPhone.swift has what goes on behind that.
@MainActor
@Observable
public final class Door {
  public enum State: Sendable, Equatable {
    /// There is no number yet, or none between two.
    case opening
    case number(String)
    /// Somebody has typed it on the device that is called like that, and this phone is pairing with their computers.
    case entering(from: String)
    /// The names of the computers that this phone is paired with now, and of those that couldn't be reached.
    case isIn(from: String, computers: [String], missing: [String])
    /// Nobody waits any more. Why, and what to do.
    case over(String)
  }

  public private(set) var state = State.opening { didSet { onState(state) } }
  /// How often somebody has come with another number.
  public private(set) var tried = 0 { didSet { onTried(tried) } }
  /// Why nobody can be reached right now; it goes on by itself then. At the end, what went wrong with a computer that there was a code for.
  public private(set) var trouble: String?

  private let outside: DoorOutside
  private let name: String
  /// Pairs with the computer that a code is from, and gives what that is called.
  private let enter: (_ code: String) async throws -> String
  @ObservationIgnored private var end: DoorPhone?
  @ObservationIgnored private var run: Task<Void, Never>?
  /// Tests: what is on the screen, what the device that lets this phone in says, and how it ended.
  @ObservationIgnored package var onState: (State) -> Void = { _ in }
  @ObservationIgnored package var onTried: (Int) -> Void = { _ in }
  @ObservationIgnored package var onIn: (_ from: String, _ codes: [String]) -> Void = { _, _ in }
  @ObservationIgnored package var onEnd: (Result<DoorPhone.In, any Error>) -> Void = { _ in }

  /// `name`: what this phone is called on the device that lets it in, and on the computers.
  package init(_ outside: DoorOutside, name: String, enter: @escaping (_ code: String) async throws -> String) { (self.outside, self.name, self.enter) = (outside, name, enter) }

  /// Waits there with a number, or with a new one. `isTapped`: somebody wants it, however many others have come.
  package func stand(isTapped: Bool = false) {
    run?.cancel()
    let end = DoorPhone(outside, name: name)
    (self.end, state, trouble) = (end, .opening, nil)
    let isNow = { [weak self] in self?.end === end }
    var pairs: [Task<String, any Error>] = []
    end.onNumber = { [weak self] number in if isNow() { self?.state = number.map(State.number) ?? .opening } }
    end.onTried = { [weak self] in self?.tried += 1 } // also if there is another number by now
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
      var computers: [String] = [], why: (any Error)?
      for pair in pairs {
        switch await pair.result {
        case .success(let name): computers.append(name)
        case .failure(let error): why = why ?? error
        }
      }
      guard isNow() else { return }
      let got = try? went.get()
      if case .failure(let error) = went { why = error }
      trouble = (why as? LinkError)?.message
      if case .entering(let from) = state, !computers.isEmpty {
        state = .isIn(from: from, computers: computers, missing: got?.missing ?? [])
      } else { state = .over(trouble ?? "") }
    }
  }

  /// Nobody wants a number any more.
  package func leave() { run?.cancel() }

  /// The app is back on the screen.
  package func wake() { end?.wake() }
}

import Foundation

/// A new phone of somebody's own gets in without a code: signed in, it shows a number, and they type that on a computer, or on a phone, that is in already.
/// Every computer that this one manages lets it in then. Door/ has how that is safe.
extension Phone {
  /// What comes before the number: the account service says whether there is any computer in the account, as nobody could type it otherwise.
  public enum Before: Sendable, Equatable {
    case asking, noComputer
    case failed(String)
  }

  /// Somebody wants to see a number. `way`: they sign in for it, or sign in another way.
  public func wantNumber(with way: Account.Way? = nil) async {
    guard let account else { return }
    stopWaiting()
    before = .asking
    asked += 1
    let mine = asked
    do {
      if way != nil || account.person == nil { try await account.enter(way ?? .github) }
      let n = try await account.computers()
      guard mine == asked else { return }
      if n == 0 { before = .noComputer } else {
        before = nil
        waitAtDoor(isTapped: true)
      }
    } catch {
      guard mine == asked else { return }
      before = error is Account.Closed ? nil : .failed((error as? LinkError)?.message ?? "Something went wrong. Try again.")
    }
  }

  /// Shows a number (`door`), for whoever is signed in here. `isTapped`: they have asked for it just now. Otherwise there is none for ten minutes after others
  /// have come with too many.
  public func waitAtDoor(isTapped: Bool = false) { waitAtDoor(of: door?.guest, isTapped: isTapped) }

  func waitAtDoor(of guest: DoorGuest?, isTapped: Bool) {
    guard let account, account.person != nil else { return }
    let door = door ?? Door(account.outside("door"), name: name, guest: guest) { [weak self] code in try await self?.enter(code, guest?.of) }
    self.door = door
    door.stand(isTapped: isTapped)
  }

  /// Nobody looks at the number any more.
  public func stopWaiting() {
    door?.leave()
    (door, before) = (nil, nil)
    asked += 1
  }

  /// A computer has made this code for this phone alone, after its number was typed, so there is none to show. Gives what the computer is called.
  private func enter(_ code: String, _ owner: String?) async throws -> (name: String, isNew: Bool)? {
    guard let app = account?.app, let code = PairCode(code, of: app) else { throw LinkError(message: "That isn't a code of slash-rc's.", code: "code") }
    if let owner { return try await visit(code, of: owner) }
    let old = whose(code)
    if let old, old.live, !old.isGuest { return (old.name, false) }
    let new = try await join(code, instead: old, patience: .seconds(15)) { _, _ in }
    new.link.start()
    return (new.name, true)
  }
}

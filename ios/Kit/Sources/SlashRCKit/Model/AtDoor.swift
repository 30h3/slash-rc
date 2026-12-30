import Foundation

/// A new phone of somebody's own gets in without a code: signed in, it shows a number, and they type that on a computer, or on a phone, that is in already.
/// Every computer that this one manages lets it in then. Door/ has how that is safe.
extension Phone {
  /// Shows a number (`door`), for whoever is signed in here. `isTapped`: they have asked for it just now. Otherwise there is none for ten minutes after others
  /// have come with too many.
  public func waitAtDoor(isTapped: Bool = false) {
    guard let account, account.person != nil else { return }
    let door = door ?? Door(account.outside("door"), name: name) { [weak self] code in try await self?.enter(code) }
    self.door = door
    door.stand(isTapped: isTapped)
  }

  /// Nobody looks at the number any more.
  public func stopWaiting() {
    door?.leave()
    door = nil
  }

  /// A computer has made this code for this phone alone, after its number was typed, so there is none to show. Gives what the computer is called.
  private func enter(_ code: String) async throws -> String? {
    guard let app = account?.app, let code = PairCode(code, of: app) else { throw LinkError(message: "That isn't a code of slash-rc's.", code: "code") }
    let old = whose(code)
    if let old, old.live { return old.name }
    let new = try await join(code, instead: old, patience: .seconds(15)) { _, _ in }
    new.link.start()
    return new.name
  }
}

import Foundation

/// Being a guest: sessions that somebody else shares with this person. One phone can have computers of its own and be a guest at others. Those are kept apart
/// everywhere: what is a person's own is in `machines` and `rows`, and what is shared with them only here.
extension Phone {
  /// The computers of others where this phone was let in, also those that share nothing right now.
  public var visited: [Computer] { computers.filter(\.isGuest) }
  /// The sessions that are shared with this phone, as the list has them.
  public var sharedRows: [Row] { visited.flatMap { c in c.sessions.map { Row(computer: c, session: $0) } }.sorted { $0.session.comes(before: $1.session) } }
  /// Nothing here is a computer of their own.
  public var isOnlyGuest: Bool { !computers.isEmpty && machines.isEmpty }

  /// Somebody wants to see a number, for the one with this user name to type: so that they let this phone in as a guest. It takes a name of one's own.
  public func wantNumber(at owner: String) {
    stopWaiting()
    guard let account, let me = account.person?.handle, let guest = DoorGuest(of: Words.handle(owner), as: me) else { return before = .failed("Pick a user name of your own first.") }
    waitAtDoor(of: guest, isTapped: true)
  }

  /// A computer of that person's has made this code for this phone alone. Whatever it says that it is called: here it is @ada's.
  func visit(_ code: PairCode, of owner: String) async throws -> (name: String, isNew: Bool) {
    let old = whose(code)
    if let old {
      guard old.isGuest else { throw LinkError(message: "That is a computer of your own.", code: "code") }
      if old.live { return (old.name, false) }
    }
    let new = try await join(code, instead: old, owner: owner, patience: .seconds(15)) { _, _ in }
    new.link.start()
    return (new.name, true)
  }
}

extension Computer {
  /// It is somebody else's, and shares single sessions with this phone.
  public var isGuest: Bool { owner != nil }
  /// Whose it is then, by the user name that they were let in with. It stays, whatever the two are called later.
  public var owner: String? { entry.owner }

  /// What stands in the way, for a guest. Whoever has watched as much as goes in a day isn't told that, and only finds nobody there.
  func guestTrouble(_ owner: String) -> String? {
    switch status.state {
    case .down where status.code == "away": "@\(owner)'s computer can't be reached. It may be asleep, or have sent as much as it can today. Try again later, or ask them."
    case .down: status.detail
    case .elsewhere: status.detail
    case .refused, .unpaired: "@\(owner)'s computer doesn't let this phone in any more."
    default: nil
    }
  }
}

extension Conversation {
  /// This phone only watches here.
  public var isGuest: Bool { computer.isGuest }
  /// What the session waits for, for whoever only watches: what kind of request, and nothing to answer it with. The oldest first.
  public var watched: [Record] { isGuest ? copy.inOrder.filter { $0.kind == .ask && $0.state == "open" } : [] }
}

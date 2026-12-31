import Foundation

/// The two at a guest's door, by their user names: whoever lets in, and the guest. Each end has them from its own person and not from what the service says of a
/// door: the phone shows both beside its number, and at the device somebody says whose number they type.
public struct DoorGuest: Sendable, Equatable {
  public let of: String, who: String

  /// Nil if one of them is no user name as it goes over the wire: see `Words.handle`.
  @MainActor public init?(of: String, as who: String) {
    guard [of, who].allSatisfy({ !$0.isEmpty && Words.handle($0) == $0 }) else { return nil }
    (self.of, self.who) = (of, who)
  }
}

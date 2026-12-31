import Foundation

/// Somebody else's phones at this person's computers. lib/guests.mjs has what they can see there, and that it is the computer that sees to it.
extension Phone {
  /// Whoever isn't connected with this person any more is no guest. The computers would hear that from the account service in a while: the ones that are connected
  /// hear it now, and none that this misses keeps anybody in.
  func letGo(of guest: String) async {
    for c in machines where front(of: c).live && front(of: c).takesGuests { _ = try? await manage(c, "DELETE", "/api/guests/\(guest)", .null) }
  }
}

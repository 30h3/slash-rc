import Foundation

/// An open conversation goes on over the other way to its computer by itself: through slash-rc Cloud once this phone has left home, and at home once
/// Cloud is gone. It stays the same one, so nobody sees more of it than that the phone is connected again.
///
/// Only between two ways that belong together. Of two that somebody has paired one by one only the name says that they may be the same computer, so
/// there a person opens it again: see `otherWay`.
extension Phone {
  /// How long its own way has to come back: after it was lost, and after the app came to the front or the phone to another network. So nothing changes in
  /// a short gap of the Wi-Fi, nor when a phone wakes up at home and Cloud happens to be connected first.
  private static let gap = Duration.milliseconds(1500)

  /// To be asked whenever one of the ways has come, or gone, or shares another session, and when somebody looks again. While its own way is there a
  /// conversation stays on it, also when somebody comes home.
  func goOn() {
    turnover?.cancel()
    guard visible, let conversation, case let way = conversation.computer, !way.live, let other = way.other(with: conversation.id) else { return }
    let rest = Self.gap - (.now - max(way.lastLive, arrived))
    guard rest > .zero else { return way.goOn(over: other) }
    turnover = Task { if await elapsed(rest) { goOn() } }
  }

  /// This phone has come to another network. `isOut`: that is the mobile one alone, and then no connection that was made over the Wi-Fi carries any
  /// more, at home or through Cloud, whatever it still says of itself.
  package func moved(isOut: Bool) {
    let hasLeft = isOut && !self.isOut
    (self.isOut, arrived) = (isOut, .now)
    for c in computers { if hasLeft, c.live { c.link.retry() } else { c.link.prove() } }
  }
}

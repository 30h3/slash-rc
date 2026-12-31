/// Since when something on the screen says and does what it does now. A tap within half a second of a change was meant for what was there before.
public struct Settling: Sendable {
  private var says: [String?]
  private var since: ContinuousClock.Instant

  public init(_ says: [String?] = [], now: ContinuousClock.Instant = .now) { (self.says, since) = (says, now) }

  public mutating func see(_ says: [String?], now: ContinuousClock.Instant = .now) {
    if says != self.says { (self.says, since) = (says, now) }
  }

  /// Whether a tap counts. `on`: what the button that was tapped went by.
  public func counts(on says: [String?], now: ContinuousClock.Instant = .now) -> Bool { says == self.says && now - since > .seconds(0.5) }
}

/// Since when the one button of the message box has meant what it means. Right after somebody has sent something, the same spot means Stop. So a
/// tap counts only if the finger came down once that had been so for a moment. Who writes something and sends it at once needn't wait: that
/// change is their own.
public struct Meaning: Sendable {
  private static let moment = Duration.milliseconds(700)
  private var from = ContinuousClock.now + moment // when it begins to take taps

  public init() {}

  /// It means something else now. `own`: because of what somebody is writing.
  public mutating func turn(own: Bool, at now: ContinuousClock.Instant = .now) { from = own ? now : now + Self.moment }
  public func takes(_ tap: ContinuousClock.Instant) -> Bool { tap > from }
}

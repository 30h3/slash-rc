import Foundation
import Observation

/// What of a request has been on the screen. Nothing can be allowed before all of it has, from its beginning on and line by line.
///
/// The screen says how the request is laid out, and which part of that is in sight. It counts once nothing has changed its size for a
/// moment: before that something else on the screen may not have taken its room yet, and what was measured is never drawn. Scrolling
/// changes no sizes, so whatever passes by counts.
@MainActor
@Observable
public final class Sight {
  /// What is asked, `width` wide and `all` points high, of which the part between `from` and `to` is in sight. `isUnfolded`: with nothing
  /// folded away.
  public struct Window: Equatable, Sendable {
    let isUnfolded: Bool
    let width: CGFloat, all: CGFloat, from: CGFloat, to: CGFloat

    public init(isUnfolded: Bool = false, width: CGFloat, all: CGFloat, from: CGFloat, to: CGFloat) {
      (self.isUnfolded, self.width, self.all, self.from, self.to) = (isUnfolded, width, all, from, to)
    }

    var room: CGFloat { to - from }
    func isLaidOut(like other: Window) -> Bool { isUnfolded == other.isUnfolded && abs(width - other.width) <= 1 && abs(all - other.all) <= 1 }
  }

  /// What there is to do before it can be allowed.
  public enum Step: Sendable { case unfold, goOn, nothing }

  static let steady = Duration.milliseconds(150)

  /// Nil as long as nobody knows.
  public private(set) var step: Step?
  /// There was something to do before that.
  public private(set) var isGated = false
  /// Somebody has tapped "Show the rest".
  public private(set) var isPaged = false
  public private(set) var isUnfolded = false
  /// Of each block, once it is laid out: where the part of it that shows ends, or infinity if that is all of it.
  public var folds: [Int: CGFloat] = [:]
  @ObservationIgnored public var blocks = 0 // how many there are
  @ObservationIgnored public var line: CGFloat = 0 // how high one is
  /// The app is in front, and nothing lies over all of the screen.
  @ObservationIgnored public var isShown = false { didSet { if isShown != oldValue { wait() } } }
  /// A notice lies over some of it.
  @ObservationIgnored public var isCovered = false { didSet { if isCovered != oldValue { wait() } } }

  @ObservationIgnored private var window = Window(width: 0, all: 0, from: 0, to: 0)
  @ObservationIgnored private var reached: CGFloat = 0
  @ObservationIgnored private var isSteady = false
  @ObservationIgnored private var waiting: Task<Void, Never>?

  public init() {}

  /// It is laid out like this now, or somebody has scrolled.
  public func look(at now: Window) {
    let was = window
    window = now
    if now.isUnfolded, !was.isUnfolded { reached = max(0, min(reached, (folds.values.min() ?? 0) - line)) } // up to there it is as it was
    else if !now.isLaidOut(like: was) { reached = 0 }
    if !now.isLaidOut(like: was) || abs(now.room - was.room) > 1 { return wait() }
    Task { if window == now { count() } } // if not, that was never drawn
  }

  private func wait() {
    isSteady = false
    waiting?.cancel()
    waiting = Task {
      guard (try? await Task.sleep(for: Self.steady)) != nil else { return }
      isSteady = true
      count()
    }
  }

  private var isFolded: Bool { !isUnfolded && folds.values.contains { $0 < .infinity } }
  /// The last line in sight may be cut in two. So it counts only with what comes after it.
  private var cut: CGFloat { window.room > line ? line : window.room / 2 }

  private func count() {
    guard isShown, isSteady, window.all > 0, folds.count == blocks else { return }
    // What somebody jumps over hasn't been there.
    if !isCovered, window.from <= reached + 1 { reached = max(reached, window.to >= window.all - 2 ? window.all : window.to - cut) }
    step = isFolded ? .unfold : reached < window.all - 2 ? .goOn : .nothing
    if step != .nothing { isGated = true }
  }

  /// Shows more of it: what is folded away, or the next part of what hasn't been on the screen, with a line or two before that. Returns how
  /// far to scroll for it: without end, back to where the request begins, if nothing of it has been there.
  public func onward() -> CGFloat {
    guard isSteady else { return 0 } // a second tap, meant for what was there before
    guard !isFolded else {
      isUnfolded = true
      return 0
    }
    isPaged = true
    let back = reached > 0 ? reached - max(window.room * 0.15, line / 2) : -.infinity, isAhead = window.from > reached + 1
    return (isCovered || isAhead ? back : max(back, window.from + (window.room - cut) / 2)) - window.from
  }
}

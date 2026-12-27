import Foundation
import Testing
@testable import SlashRCKit

/// A command of 30 lines, each 20 points high, on a screen that shows some of it. No screen is drawn: these are the numbers it would give.
@Suite("what has been on the screen") @MainActor struct SightTests {
  private static let still = Duration.milliseconds(400) // long enough for whatever is in sight to count

  private func opened(_ all: CGFloat = 600, folds: [Int: CGFloat] = [0: .infinity]) -> Sight {
    let sight = Sight()
    (sight.line, sight.blocks, sight.folds, sight.isShown) = (20, folds.count, folds, true)
    sight.look(at: .init(width: 300, all: all, from: 0, to: 0))
    return sight
  }

  @Test("what was measured before the rest of the screen had taken its room doesn't count") func early() async throws {
    let sight = opened(300)
    sight.look(at: .init(width: 300, all: 300, from: 0, to: 300)) // all of it
    try await Task.sleep(for: .milliseconds(40))
    #expect(sight.step == nil)
    sight.look(at: .init(width: 300, all: 300, from: 0, to: 210)) // then other requests came, a line each
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .goOn && sight.isGated)
    sight.look(at: .init(width: 300, all: 300, from: 90, to: 300))
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .nothing)
  }

  @Test("a line that the edge cuts in two is whole after Show the rest, in rooms of any height", arguments: [30, 50, 70, 110, 150, 230, 410] as [CGFloat])
  func whole(room: CGFloat) async throws {
    let sight = opened()
    var from: CGFloat = 0, seen: Set<Int> = [], taps = 0
    while sight.step != .nothing, taps < 200 {
      sight.look(at: .init(width: 300, all: 600, from: from, to: from + room))
      for line in 0..<30 where CGFloat(line) * 20 >= from && CGFloat(line + 1) * 20 <= from + room { seen.insert(line) }
      if taps == 0 { try await Task.sleep(for: Self.still) } else { await Task.yield(); await Task.yield() }
      let by = sight.step == .nothing ? 0 : sight.onward()
      #expect(sight.step == .nothing || by > 0)
      from = min(from + by, 600 - room)
      taps += 1
    }
    #expect(sight.step == .nothing && seen.count == 30, "\(seen.sorted())")
  }

  @Test("what was jumped over, what lies under a notice, and what is behind a sheet") func covered() async throws {
    let sight = opened()
    func at(_ from: CGFloat) async throws {
      sight.look(at: .init(width: 300, all: 600, from: from, to: from + 400))
      try await Task.sleep(for: Self.still)
    }
    sight.isShown = false
    try await at(0)
    #expect(sight.step == nil, "a sheet lies over it")
    sight.isShown = true
    sight.isCovered = true
    try await at(0)
    #expect(sight.step == .goOn && sight.onward() <= 0, "a notice does, and the beginning is still to be seen")
    try await at(200)
    #expect(sight.step == .goOn && sight.onward() < -200)
    sight.isCovered = false
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .goOn && sight.onward() < -200, "its end is in sight, but not what is before it")
    try await at(0)
    #expect(sight.step == .goOn && (300..<380).contains(sight.onward()))
    try await at(200)
    #expect(sight.step == .nothing)
  }

  @Test("what is folded away, and a second tap where the first one was") func folded() async throws {
    let sight = opened(300, folds: [0: 250, 1: .infinity])
    sight.look(at: .init(width: 300, all: 300, from: 0, to: 400))
    #expect(sight.step == nil && sight.onward() == 0 && !sight.isUnfolded, "nobody can have read it yet")
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .unfold)
    #expect(sight.onward() == 0 && sight.isUnfolded)
    sight.look(at: .init(isUnfolded: true, width: 300, all: 600, from: 0, to: 400))
    #expect(sight.step == .unfold && sight.onward() == 0 && !sight.isPaged)
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .goOn && sight.onward() > 300 && sight.isPaged)
  }

  @Test("laid out anew, as in larger letters or on a turned phone, it is read anew") func turned() async throws {
    let sight = opened()
    for from in stride(from: 0, through: 400, by: 50) {
      sight.look(at: .init(width: 300, all: 600, from: CGFloat(from), to: CGFloat(from) + 180))
      if from == 0 { try await Task.sleep(for: Self.still) } else { await Task.yield(); await Task.yield() }
    }
    #expect(sight.step == .goOn)
    sight.look(at: .init(width: 600, all: 500, from: 320, to: 500))
    try await Task.sleep(for: Self.still)
    #expect(sight.step == .goOn && sight.onward() < -320)
  }
}

import SwiftUI

/// How much room a screen has, counted in letters: with large ones, a large phone is a small one.
nonisolated struct Room: Equatable {
  var width: CGFloat = 24
  var height: CGFloat = 50

  init() {}
  init(_ size: CGSize, _ type: DynamicTypeSize) { (width, height) = (size.width / 17 / Theme.scale(type), size.height / 17 / Theme.scale(type)) }

  var isLow: Bool { height < 33 }
  /// A few lines: with the keyboard open on a phone held sideways, or with very large letters.
  var isTiny: Bool { height < 14 }
  /// Low, but wide enough for two things side by side: a phone held sideways.
  var isSideways: Bool { isLow && width >= 40 }
}

extension EnvironmentValues {
  @Entry var room = Room()
}

extension View {
  /// Laid out wherever it is, so that all heights are exact, but drawn only if it is in sight or nearly: the longest command there can be
  /// takes half a gigabyte otherwise.
  func drawnNearby() -> some View { modifier(Nearby()) }
}

private struct Nearby: ViewModifier {
  @State private var isNear = false

  func body(content: Content) -> some View {
    content.opacity(isNear ? 1 : 0).onGeometryChange(for: Bool.self) { space in
      guard let window = space.bounds(of: .scrollView(axis: .vertical)) else { return true }
      return window.insetBy(dx: -10000, dy: -max(window.height, 400)).intersects(CGRect(origin: .zero, size: space.size))
    } action: { isNear = $0 }
  }
}

/// As high as what is in it, if there is room for that: for a scroll view, which alone takes all there is.
nonisolated struct Hug: Layout {
  var most = CGFloat.infinity

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let whole = subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: proposal.width ?? whole.width, height: min(whole.height, proposal.height ?? .infinity, most))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

/// Tells what is in it that there is room for `most`, so that ViewThatFits can choose.
nonisolated struct Within: Layout {
  let most: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: most))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: most))
  }
}

/// No higher than `most`: what is below that is cut off, unless it is only a `little` more.
nonisolated struct Fold: Layout {
  let most: CGFloat
  var little: CGFloat = 0

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let whole = subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: whole.width, height: whole.height > most + little ? most : whole.height)
  }

  /// How many lines of something `whole` points high it cuts off.
  func hides(_ whole: CGFloat, _ line: CGFloat) -> Int { whole > most + little ? Int(((whole - most) / line).rounded()) : 0 }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
  }
}

/// One beside the other, and in the next row what has no room there.
nonisolated struct Flow: Layout {
  private let gap: CGFloat = 8

  private func laid(_ width: CGFloat, _ subviews: Subviews) -> (places: [CGRect], size: CGSize) {
    var places: [CGRect] = [], x: CGFloat = 0, y: CGFloat = 0, high: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
      if x > 0, x + size.width > width { (x, y, high) = (0, y + high + gap, 0) }
      places.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
      (x, high) = (x + size.width + gap, max(high, size.height))
    }
    return (places, CGSize(width: places.map(\.maxX).max() ?? 0, height: y + high))
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { laid(proposal.width ?? .infinity, subviews).size }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, place) in zip(subviews, laid(bounds.width, subviews).places) { view.place(at: CGPoint(x: bounds.minX + place.minX, y: bounds.minY + place.minY), proposal: ProposedViewSize(place.size)) }
  }
}

/// A label and what it is for, beside each other, or below each other where that leaves little room for the second.
nonisolated struct Pair: Layout {
  let least: CGFloat // what the second needs beside the first
  var gap: CGFloat = 8

  private func first(_ width: CGFloat, _ subviews: Subviews) -> (CGSize, isBeside: Bool) {
    let size = subviews[0].sizeThatFits(ProposedViewSize(width: width, height: nil))
    return (size, width - size.width - gap >= least)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 300, (label, isBeside) = first(width, subviews)
    let rest = subviews[1].sizeThatFits(ProposedViewSize(width: isBeside ? width - label.width - gap : width, height: nil))
    return CGSize(width: width, height: isBeside ? max(label.height, rest.height) : label.height + rest.height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let (label, isBeside) = first(bounds.width, subviews)
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(label))
    if isBeside {
      let a = subviews[0].dimensions(in: ProposedViewSize(label))[.firstTextBaseline], room = ProposedViewSize(width: bounds.width - label.width - gap, height: nil)
      let b = subviews[1].dimensions(in: room)[.firstTextBaseline]
      subviews[1].place(at: CGPoint(x: bounds.minX + label.width + gap, y: bounds.minY + max(0, a - b)), proposal: room)
    } else {
      subviews[1].place(at: CGPoint(x: bounds.minX, y: bounds.minY + label.height), proposal: ProposedViewSize(width: bounds.width, height: nil))
    }
  }
}

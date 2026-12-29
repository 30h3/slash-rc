import CoreGraphics

/// Where the cells of a table are, in points: how wide its columns are, and each row as high as its highest cell.
public struct TableShape: Sendable {
  private static let gap: CGFloat = 12, space: CGFloat = 6 // between columns, and above and below the line under a row

  public let widths: [CGFloat]
  public private(set) var tops: [CGFloat] = [] // of the rows
  public private(set) var lines: [CGFloat] = [] // the one under each of them
  public private(set) var size = CGSize.zero

  /// `line`: how thick that is. `height`: of a cell, if it is that wide.
  public init(widths: [CGFloat], rows: Int, line: CGFloat, height: (_ row: Int, _ column: Int, _ width: CGFloat) -> CGFloat) {
    self.widths = widths
    var y: CGFloat = 0
    for row in 0..<rows {
      tops.append(y)
      lines.append(y + (widths.indices.map { height(row, $0, widths[$0]) }.max() ?? 0) + Self.space)
      y = lines[row] + line + Self.space
    }
    size = CGSize(width: Self.room(for: widths), height: max(0, y - Self.space))
  }

  /// Where a column begins.
  public func left(_ column: Int) -> CGFloat { widths[..<column].reduce(0) { $0 + $1 + Self.gap } }

  public static func room(for widths: [CGFloat]) -> CGFloat { widths.reduce(0, +) + gap * CGFloat(max(0, widths.count - 1)) }

  /// How wide the columns are in so much room. `natural`: as wide as each is if nothing in it goes on to a second line, and so they are if there is room for that. If not, narrow
  /// ones still are, and the others share the rest by how much is in them, none with less than `least`. Nil if there isn't even room for that, or less for each if it `mustFit`.
  public static func widths(_ natural: [CGFloat], in room: CGFloat, least: CGFloat, mustFit: Bool = false) -> [CGFloat]? {
    var widths = natural, open = Array(natural.indices), rest = room - Self.room(for: natural.map { _ in 0 })
    func all() -> CGFloat { open.reduce(0) { $0 + natural[$1] } }
    guard all() > rest else { return natural }
    while let one = open.first(where: { natural[$0] <= rest / CGFloat(open.count) }) {
      rest -= natural[one]
      open.removeAll { $0 == one }
    }
    let share = max(1, rest / CGFloat(open.count))
    guard mustFit || share > least - 0.5 else { return nil }
    let least = min(least, share)
    while open.count > 1, let one = open.first(where: { natural[$0] * rest / all() < least }) {
      widths[one] = least
      rest -= least
      open.removeAll { $0 == one }
    }
    let sum = all()
    for one in open { widths[one] = max(1, (natural[one] * rest / sum).rounded(.down)) }
    return widths
  }
}

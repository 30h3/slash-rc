import SlashRCKit
import SwiftUI

/// A reply of the tool, laid out. The kit has read it already: here come only text, links and marks on them.
struct MarkdownText: View {
  let blocks: [Markdown.Block]
  let wraps: Bool // so that nothing is off to the side, in a plan
  let isQuiet: Bool // one size smaller and in soft ink
  @Environment(\.dynamicTypeSize) private var type

  init(_ markdown: Markdown, wraps: Bool = false, isQuiet: Bool = false) { (blocks, self.wraps, self.isQuiet) = (markdown.blocks, wraps, isQuiet) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(blocks) { block in
        HStack(alignment: .firstTextBaseline, spacing: 0) {
          if block.depth > 0 {
            let step = 22 * Theme.scale(type)
            Text(verbatim: block.marker ?? "")
              .style(isQuiet ? Theme.second : Theme.body)
              .padding(.trailing, 6)
              .frame(minWidth: step, alignment: .leading)
              .padding(.leading, CGFloat(block.depth - 1) * step)
          }
          MarkdownBlock(block: block, wraps: wraps, isQuiet: isQuiet)
        }
        .padding(.top, block.id == 0 ? 0 : block.depth > 0 && blocks[block.id - 1].depth > 0 ? 5 : 10)
        .padding(.leading, block.isQuote ? 13 : 0)
        .overlay(alignment: .leading) { if block.isQuote { Theme.edge.frame(width: 1) } }
        .foregroundStyle(block.isQuote || isQuiet ? Theme.soft : Theme.ink)
        .drawnNearby()
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .tint(Theme.callWords)
  }
}

private struct MarkdownBlock: View {
  let block: Markdown.Block
  let wraps: Bool
  let isQuiet: Bool
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let style = isQuiet ? Theme.second : Theme.body
    switch block.kind {
    case .paragraph: words(block.text, style)
    case .heading(let level):
      words(block.text, level == 1 && !isQuiet ? Theme.name : style, bold: true).padding(.top, block.id == 0 ? 0 : 6).accessibilityAddTraits(.isHeader)
    case .rule: Rule()
    case .code:
      sideways {
        Stack(pieces: Exact(String(block.text.characters)).pieces(type.most, inPlace: wraps), style: Theme.second, mono: true) {
          Text(verbatim: $0.plain).style(Theme.second, mono: true).fixedSize(horizontal: !wraps, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
      }
      .background(Theme.quiet, in: .rect(cornerRadius: Theme.control))
      .clipShape(.rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.rule) }
    case .table(let rows):
      if wraps { table(rows, .fits) } else {
        ViewThatFits(in: .horizontal) {
          table(rows, .shares)
          sideways { table(rows, .moves) }
        }
      }
    }
  }

  private func table(_ rows: [[AttributedString]], _ way: Table.Way) -> some View {
    let columns = rows.map(\.count).max() ?? 0
    return Table(columns: columns, way: way, least: 96 * Theme.scale(type)) {
      ForEach(rows.indices, id: \.self) { r in
        ForEach(0..<columns, id: \.self) { c in words(c < rows[r].count ? rows[r][c] : "", Theme.second, bold: r == 0) }
        Rule()
      }
    }
  }

  /// What is wider than the screen can be moved under it.
  @ViewBuilder private func sideways(@ViewBuilder _ what: () -> some View) -> some View {
    if wraps { what() } else { ScrollView(.horizontal, content: what).scrollBounceBehavior(.basedOnSize, axes: .horizontal) }
  }

  /// With its marks: code, bold, slanted and struck words, and links.
  private func words(_ text: AttributedString, _ style: Theme.Style, bold: Bool = false) -> some View {
    var text = text
    for (intent, range) in text.runs[\.inlinePresentationIntent] {
      guard let intent else { continue }
      let isBold = bold || intent.contains(.stronglyEmphasized)
      if intent.contains(.code) {
        text[range].font = Theme.second.font(bold: isBold, mono: true)
        text[range].backgroundColor = Theme.said
      } else if intent.contains(.emphasized) {
        text[range].font = style.slanted(bold: isBold, type)
      } else if isBold {
        text[range].font = style.font(bold: true)
      }
      if intent.contains(.strikethrough) { text[range].strikethroughStyle = .single }
      text[range].inlinePresentationIntent = nil
    }
    for (link, range) in text.runs[\.link] where link != nil { text[range].underlineStyle = .single }
    return Stack(pieces: text.pieces(type.most), style: style) { Text($0).style(style, bold: bold).fixedSize(horizontal: false, vertical: true) }
  }
}

/// So many cells for each row, and then the line under it.
nonisolated private struct Table: Layout {
  enum Way {
    case shares // the room there is, if each column gets enough of it. Whoever asks how wide it would like to be hears how much that is
    case fits // whatever becomes of the columns
    case moves // sideways, so no column needs less than there is in it, up to `widest`
  }

  let columns: Int
  let way: Way
  let least: CGFloat // for a column that goes on to more lines
  private let widest: CGFloat = 260

  struct Cache {
    let natural: [CGFloat] // how wide each column is if nothing in it goes on to a second line
    var shapes: [[CGFloat]: TableShape] = [:] // by how wide the columns are
  }

  init(columns: Int, way: Way, least: CGFloat) { (self.columns, self.way, self.least) = (columns, way, least) }

  func makeCache(subviews: Subviews) -> Cache {
    Cache(natural: (0..<columns).map { c in stride(from: c, to: subviews.count, by: columns + 1).map { subviews[$0].sizeThatFits(.unspecified).width.rounded(.up) }.max() ?? 0 })
  }

  private func shape(in room: CGFloat?, _ subviews: Subviews, _ cache: inout Cache) -> TableShape {
    let natural = cache.natural, enough = natural.map { min($0, least) }
    let widths = way == .moves ? natural.map { min($0, widest) } : TableShape.widths(natural, in: max(room ?? 0, way == .fits ? 100 : 0), least: least, mustFit: way == .fits) ?? enough
    if let known = cache.shapes[widths] { return known }
    let shape = TableShape(widths: widths, rows: subviews.count / (columns + 1), line: subviews.last?.sizeThatFits(ProposedViewSize(width: 100, height: nil)).height ?? 0) { row, column, width in
      subviews[row * (columns + 1) + column].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    }
    cache.shapes[widths] = shape
    return shape
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize { shape(in: proposal.width, subviews, &cache).size }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
    let shape = shape(in: proposal.width, subviews, &cache)
    for (i, view) in subviews.enumerated() {
      let row = i / (columns + 1), column = i % (columns + 1), isLine = column == columns
      let at = CGPoint(x: bounds.minX + (isLine ? 0 : shape.left(column)), y: bounds.minY + (isLine ? shape.lines : shape.tops)[row])
      view.place(at: at, proposal: ProposedViewSize(width: isLine ? shape.size.width : shape.widths[column], height: nil))
    }
  }
}

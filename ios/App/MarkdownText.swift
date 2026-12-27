import SlashRCKit
import SwiftUI

/// A reply of the tool, laid out. The kit has read it already: here come only text, links and marks on them.
struct MarkdownText: View {
  let source: String
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let blocks = Markdown.of(source).blocks
    VStack(alignment: .leading, spacing: 0) {
      ForEach(blocks) { block in
        HStack(alignment: .firstTextBaseline, spacing: 0) {
          if block.depth > 0 {
            let step = 22 * Theme.scale(type)
            Text(verbatim: block.marker ?? "")
              .style(Theme.body)
              .padding(.trailing, 6)
              .frame(minWidth: step, alignment: .leading)
              .padding(.leading, CGFloat(block.depth - 1) * step)
          }
          MarkdownBlock(block: block)
        }
        .padding(.top, block.id == 0 ? 0 : block.depth > 0 && blocks[block.id - 1].depth > 0 ? 5 : 10)
        .padding(.leading, block.isQuote ? 13 : 0)
        .overlay(alignment: .leading) { if block.isQuote { Theme.edge.frame(width: 1) } }
        .foregroundStyle(block.isQuote ? Theme.soft : Theme.ink)
        .drawnNearby()
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .tint(Theme.callWords)
  }
}

private struct MarkdownBlock: View {
  let block: Markdown.Block
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    switch block.kind {
    case .paragraph: words(block.text, Theme.body)
    case .heading(let level):
      words(block.text, level == 1 ? Theme.name : Theme.body, bold: true).padding(.top, block.id == 0 ? 0 : 6).accessibilityAddTraits(.isHeader)
    case .rule: Rule()
    case .code:
      ScrollView(.horizontal) {
        Stack(pieces: Exact(String(block.text.characters)).pieces(type.most), style: Theme.second, mono: true) { Text(verbatim: $0.plain).style(Theme.second, mono: true).fixedSize() }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
      }
      .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
      .background(Theme.quiet, in: .rect(cornerRadius: Theme.control))
      .clipShape(.rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.rule) }
    case .table(let rows):
      ScrollView(.horizontal) {
        Grid(alignment: .topLeading, horizontalSpacing: 12, verticalSpacing: 6) {
          ForEach(rows.indices, id: \.self) { r in
            GridRow { ForEach(rows[r].indices, id: \.self) { c in words(rows[r][c], Theme.second, bold: r == 0).frame(maxWidth: 260, alignment: .leading) } }
            Rule().gridCellUnsizedAxes(.horizontal)
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }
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

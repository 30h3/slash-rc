import SlashRCKit
import SwiftUI

extension Exact {
  /// With a mark for whatever can't be seen or passes for something else. `graphite`: it stands on the computer's ground.
  func shown(_ style: Theme.Style, mono: Bool = false, graphite: Bool = false) -> AttributedString {
    parts.reduce(into: AttributedString()) { all, part in
      var words = AttributedString(part.text)
      switch part.kind {
      case .text: break
      case .mark:
        words = AttributedString("\u{A0}\(part.text)\u{A0}")
        words.font = Theme.note.font(bold: true, mono: true)
        words.foregroundColor = graphite ? Theme.computer : Theme.panel
        words.backgroundColor = graphite ? Theme.removed : Theme.wrong
      case .gap:
        words = AttributedString(part.label.isEmpty ? part.text : "… \(part.text) …")
        words.underlineStyle = Text.LineStyle(pattern: .dash)
        words.foregroundColor = graphite ? Theme.removed : Theme.wrong
      case .odd:
        words.font = style.font(bold: true, mono: mono)
        words.underlineStyle = Text.LineStyle(pattern: .dot)
        words.foregroundColor = graphite ? Theme.removed : Theme.wrong
      }
      all += words
    }
  }
}

/// Words from the computer, exactly as they are.
struct ExactText: View {
  let text: Exact
  var style = Theme.second
  var bold = false
  var mono = false

  var body: some View {
    Text(text.shown(style, mono: mono))
      .style(style, bold: bold, mono: mono)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityLabel(Text(verbatim: text.spoken))
  }
}

/// What is on the computer or would run there. `isInPlace`: every character of it from left to right, whatever alphabet it is in.
struct Command: View {
  let text: Exact
  var style = Theme.body
  var color = Theme.onComputer
  var isInPlace = true
  var most: Int? // lines, where a glance is enough
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    // A text view draws only so much. Long ones are laid out as they come on the screen.
    let pieces = Self.pieces(isInPlace ? text.inPlace : text, type)
    if most != nil || pieces.count == 1 { part(pieces[0]) } else if pieces.count < 8 {
      VStack(spacing: 0) { ForEach(pieces.indices, id: \.self) { part(pieces[$0]) } }
    } else {
      LazyVStack(spacing: 0) { ForEach(pieces.indices, id: \.self) { part(pieces[$0]) } }
    }
  }

  static func pieces(_ text: Exact, _ type: DynamicTypeSize) -> [Exact] { text.pieces(type.isAccessibilitySize ? 400 : 1500) }

  private func part(_ piece: Exact) -> some View {
    Text(piece.shown(style, mono: true, graphite: true))
      .style(style, mono: true)
      .foregroundStyle(color)
      .lineLimit(most)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityLabel(Text(verbatim: piece.spoken))
      .speechAlwaysIncludesPunctuation()
  }
}

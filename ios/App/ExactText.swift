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

/// Words from the computer, exactly as they are and in the order they are in. `isProse`: something to read, which runs as its alphabet does.
struct ExactText: View {
  let text: Exact
  var style = Theme.second
  var bold = false
  var mono = false
  var isProse = false
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    Stack(pieces: text.pieces(type.most, inPlace: !isProse), style: style, mono: mono) {
      Text($0.shown(style, mono: mono))
        .style(style, bold: bold, mono: mono)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityLabel(Text(verbatim: $0.spoken))
    }
  }
}

extension DynamicTypeSize {
  /// How many characters one text view gets: it draws only so much.
  var most: Int { isAccessibilitySize ? 400 : 1500 }
}

/// A long text in its pieces, line after line as if it were one.
struct Stack<Piece, Part: View>: View {
  let pieces: [Piece]
  let style: Theme.Style
  var mono = false
  @ViewBuilder let part: (Piece) -> Part
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    if pieces.count == 1 { part(pieces[0]) } else {
      VStack(alignment: .leading, spacing: style.gap(mono: mono, type)) { ForEach(pieces.indices, id: \.self) { part(pieces[$0]).drawnNearby() } }
    }
  }
}

/// What is on the computer or would run there: every character of it from left to right, whatever alphabet it is in.
struct Command: View {
  let text: Exact
  var style = Theme.body
  var color = Theme.onComputer
  var most: Int? // lines, where a glance is enough
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let pieces = text.pieces(type.most, inPlace: true)
    if most != nil { part(pieces[0]) } else { Stack(pieces: pieces, style: style, mono: true, part: part) }
  }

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

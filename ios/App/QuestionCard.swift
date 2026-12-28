import SlashRCKit
import SwiftUI

/// The question that is on the screen. A round mark is one answer, a square one several.
struct QuestionPage: View {
  let card: Card
  @FocusState.Binding var isWriting: Bool // in the message box
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let q = card.questions[card.page], answer = card.answers[card.page]
    VStack(alignment: .leading, spacing: 8) {
      if card.questions.count > 1 || !q.header.isEmpty {
        ExactText(text: Exact(card.questions.count > 1 ? "\(card.page + 1) of \(card.questions.count)\(q.header.isEmpty ? "" : ": ")" : "") + q.header, isProse: true).foregroundStyle(Theme.soft)
      }
      Stack(pieces: (q.text.shown(Theme.name) + more(q)).pieces(type.most), style: Theme.name) {
        Text($0).style(Theme.name).tracking(0).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
      }
      ForEach(q.options.indices, id: \.self) { i in
        Option(option: q.options[i], isMany: q.many, isPicked: answer.picked.contains(i)) { if card.settled { card.pick(i) } }
      }
      if q.secret, q.typed {
        Secret(card: card, page: card.page, question: q.text.plain)
      } else if answer.isOwn {
        HStack(spacing: 8) {
          VStack(alignment: .leading, spacing: 8) {
            if !answer.words.isEmpty { Text(verbatim: answer.words).style(Theme.body).foregroundStyle(Theme.ink) }
            if !answer.pictures.isEmpty { Flow { ForEach(answer.pictures) { Tile(picture: $0, size: Theme.hit).accessibilityLabel("Picture") } } }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, answer.pictures.isEmpty ? 0 : 8)
          Button("Change") {
            card.rewrite()
            isWriting = true
          }
          .buttonStyle(.panel(.text))
          .disabled(!card.isOpenToChange)
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .padding(.vertical, 2)
        .background(Theme.quiet, in: .rect(cornerRadius: Theme.control))
        .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.ink, lineWidth: 2) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func more(_ q: Request.Question) -> AttributedString {
    guard q.many else { return AttributedString() }
    var words = AttributedString(" Choose any that apply.")
    words.foregroundColor = Theme.soft
    return words
  }
}

private struct Option: View {
  let option: Request.Question.Option
  let isMany: Bool
  let isPicked: Bool
  let onPick: () -> Void
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control)
    Button(action: onPick) {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .firstTextBaseline, spacing: 11) {
          mark
          VStack(alignment: .leading, spacing: 1) {
            ExactText(text: option.label, style: Theme.body, bold: true, isProse: true).foregroundStyle(Theme.ink)
            if !option.about.isEmpty { ExactText(text: option.about, isProse: true).foregroundStyle(Theme.soft) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        if !option.preview.isEmpty {
          Hug(most: 270) {
            ScrollView([.horizontal, .vertical]) {
              Stack(pieces: option.preview.pieces(type.most, inPlace: true), style: Theme.note, mono: true) { Text($0.shown(Theme.note, mono: true, graphite: true)).style(Theme.note, mono: true).foregroundStyle(Theme.onComputer).fixedSize() }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .scrollBounceBehavior(.basedOnSize, axes: [.horizontal, .vertical])
          }
          .background(Theme.computer, in: .rect(cornerRadius: Theme.small))
        }
      }
      .multilineTextAlignment(.leading)
      .padding(.horizontal, 13)
      .padding(.vertical, 11)
      .frame(minHeight: 48)
      .background(isPicked ? Theme.quiet : .clear, in: shape)
      .overlay { shape.strokeBorder(isPicked ? Theme.ink : Theme.edge, lineWidth: isPicked ? 2 : 1) }
    }
    .buttonStyle(RowButton(radius: Theme.control))
    .accessibilityAddTraits(isPicked ? .isSelected : [])
  }

  private var mark: some View {
    let size = 21 * Theme.scale(type), shape = RoundedRectangle(cornerRadius: isMany ? Theme.small : size / 2)
    return shape
      .fill(Theme.field)
      .strokeBorder(isPicked ? Theme.ink : Theme.edge, lineWidth: 1.5)
      .overlay {
        if isPicked, isMany { Image(systemName: "checkmark").resizable().scaledToFit().fontWeight(.bold).padding(size * 0.24) } else if isPicked { Circle().fill(Theme.ink).padding(size / 4) }
      }
      .foregroundStyle(Theme.ink)
      .frame(width: size, height: size)
      .alignmentGuide(.firstTextBaseline) { $0[.bottom] - size * 0.2 }
  }
}

/// An answer that nobody may read over a shoulder.
private struct Secret: View {
  let card: Card
  let page: Int
  let question: String
  @FocusState private var isWriting: Bool

  var body: some View {
    SecureField("", text: Binding { card.answers[page].words } set: { if card.page == page { card.write($0) } }, prompt: Text("Type your answer").foregroundStyle(Theme.hint))
      .focused($isWriting)
      .field(isFocused: isWriting)
      .accessibilityLabel(Text(verbatim: question))
  }
}

struct QuestionButtons: View {
  let card: Card
  let act: (@escaping () async -> Void) -> Void
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let isLast = card.page == card.questions.count - 1
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
    layout {
      if card.page > 0 { Button("Back") { act { card.turn(to: card.page - 1) } }.buttonStyle(.panel(style: Theme.name, isWide: true)) }
      if isLast {
        Button(card.questions.count > 1 ? "Send answers" : "Send answer") { act { await card.choose(.answer) } }
          .buttonStyle(.panel(.main, style: Theme.name, isWide: true))
          .disabled(!card.can(.answer))
      } else {
        Button("Next") { act { card.turn(to: card.page + 1) } }.buttonStyle(.panel(.main, style: Theme.name, isWide: true)).disabled(card.answers[card.page].isEmpty)
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    Otherwise(card: card, act: act)
  }
}

/// What stands below the main buttons: leaving it to the computer and, where Deny doesn't do that, stopping the tool.
struct Otherwise: View {
  let card: Card
  let act: (@escaping () async -> Void) -> Void
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
    layout {
      Button("Answer at the computer") { act { await card.choose(.leave) } }.disabled(!card.can(.leave))
      StopButton(card: card, act: act)
    }
    .buttonStyle(.panel(.text, style: card.kind == .question || card.agentOnly ? Theme.second : Theme.body))
    .frame(maxWidth: .infinity)
  }
}

/// Ends what the tool is doing, and with it a question. It isn't there if there is nothing to stop. If the turn ends while the card is open, its
/// place stays, so that nothing else moves.
struct StopButton: View {
  let card: Card
  let act: (@escaping () async -> Void) -> Void
  @State private var hasPlace = false

  var body: some View {
    let words = "Stop \(card.who)"
    if card.hasStop || hasPlace {
      Button(words) { act { await card.stop() } }
        .disabled(!card.isFree || !card.hasStop)
        .opacity(card.hasStop ? 1 : 0)
        .accessibilityHidden(!card.hasStop)
        .onAppear { hasPlace = true }
    }
  }
}

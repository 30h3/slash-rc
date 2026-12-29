import SlashRCKit
import SwiftUI

/// Everything between what the tool says to somebody: one quiet line for the steps that follow each other, and one for a thought. A tap opens
/// it, and another one closes it.
struct QuietLine: View {
  let line: Line
  @Binding var isOpen: Bool
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    Button { isOpen.toggle() } label: {
      HStack(spacing: Self.gap) {
        if let sign = line.sign { StepSign(sign: sign).font(Theme.second.font()).frame(width: Self.sign * Theme.scale(type)) }
        let words = Text(words).style(Theme.second).lineLimit(1)
        let more = Sign("chevron.right", Theme.hint).font(Theme.second.font()).fontWeight(.medium).rotationEffect(.degrees(isOpen ? 90 : 0))
        ViewThatFits(in: .horizontal) { // right behind the words, or at the edge if they are cut
          HStack(spacing: Self.gap) { words.fixedSize(); more }
          HStack(spacing: Self.gap) { words.frame(maxWidth: .infinity, alignment: .leading); more }
        }
      }
      .imageScale(.small)
      .foregroundStyle(line.sign == nil ? Theme.hint : Theme.soft)
      .frame(maxWidth: .infinity, minHeight: Theme.hit, alignment: .leading)
      .padding(.horizontal, 8)
    }
    .buttonStyle(RowButton(radius: Theme.control))
    .padding(.horizontal, -8)
    .accessibilityLabel(Text(verbatim: line.spoken))
    .accessibilityValue(isOpen ? "Open" : "Closed")
  }

  static let sign: CGFloat = 15, gap: CGFloat = 7
  /// Where the words begin, behind a sign.
  static func lead(_ type: DynamicTypeSize) -> CGFloat { sign * Theme.scale(type) + gap }

  private var words: AttributedString {
    var alarm = AttributedString(line.alarm.isEmpty ? "" : "\(line.alarm)\(line.words.isEmpty ? "" : " · ")"), code = AttributedString(line.code.isEmpty ? "" : " \(line.code)")
    if line.isBad { alarm.foregroundColor = Theme.wrong }
    code.font = Theme.second.font(mono: true)
    return alarm + AttributedString(line.words) + code
  }
}

private struct StepSign: View {
  let sign: Record.Sign

  var body: some View {
    switch sign {
    case .running: Dot(kind: .busy)
    case .done: Sign("checkmark", Theme.well).fontWeight(.semibold)
    case .failed: Sign("xmark", Theme.wrong).fontWeight(.semibold)
    case .stopped: Sign("stop", Theme.soft).fontWeight(.semibold)
    }
  }
}

/// Steps that follow each other. Opened, each has a line of its own below; a single one opens at once.
struct Steps: View {
  let calls: [Record]
  let conversation: Conversation
  @Binding var opened: Set<String>
  let place: Reading
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let isOne = calls.count == 1
    VStack(spacing: 0) {
      if !isOne {
        QuietLine(line: Line(calls, isOpen: all.wrappedValue), isOpen: all)
        let pictures = calls.flatMap(\.pictures)
        if !pictures.isEmpty { StepPictures(pictures: pictures, place: "steps-\(calls[0].id)", conversation: conversation) }
      }
      if isOne || all.wrappedValue {
        ForEach(calls) { call in Step(call: call, isOne: isOne, conversation: conversation, place: place, isOpen: place.isOpen(call.id, in: $opened)) }
          .padding(.leading, isOne ? 0 : QuietLine.lead(type))
      }
    }
  }

  /// One that was open when the next one came in stays open, and so does the line that stands for both.
  private var all: Binding<Bool> {
    let all = place.isOpen("steps-\(calls[0].id)", in: $opened)
    return Binding { all.wrappedValue || calls.contains { opened.contains($0.id) } } set: {
      all.wrappedValue = $0
      if !$0 { opened.subtract(calls.map(\.id)) }
    }
  }
}

/// What steps looked at or made, right under their line: from where its words begin to the edge of the screen.
private struct StepPictures: View {
  let pictures: [Picture]
  let place: String
  let conversation: Conversation
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    Strip(pictures: pictures, place: place, conversation: conversation)
      .contentMargins(.leading, QuietLine.lead(type), for: .scrollContent)
      .contentMargins(.trailing, Theme.side, for: .scrollContent)
      .padding(.trailing, -Theme.side)
      .padding(.bottom, 10)
  }
}

/// A step. Opened, it shows the call itself, whatever its words said, and what came out.
private struct Step: View {
  let call: Record
  let isOne: Bool // no line above it stands for others as well
  let conversation: Conversation
  let place: Reading
  @Binding var isOpen: Bool
  @State private var whole: String?
  @State private var isLoading = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      QuietLine(line: Line([call], isOpen: isOpen), isOpen: $isOpen)
      if isOne, !isOpen, !call.pictures.isEmpty { StepPictures(pictures: call.pictures, place: call.id, conversation: conversation) }
      if isOpen {
        VStack(alignment: .leading, spacing: 8) {
          if !call.pictures.isEmpty {
            Spread(many: call.pictures.count) { look in ForEach(call.pictures) { Thumb(picture: $0, all: call.pictures, place: "open-\(call.id)", look: look, conversation: conversation) } }
          }
          Hug(most: 340) {
            ScrollView {
              VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                  Text(verbatim: call.name.inPlace).style(Theme.note).foregroundStyle(Theme.computerSoft)
                  if !call.summary.isEmpty { Command(text: Exact(call.summary), style: Theme.second) }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                Rule(color: Theme.computerSoft.opacity(0.35))
                Command(text: Exact(whole ?? call.output), style: Theme.second, color: Theme.computerSoft).padding(.horizontal, 14).padding(.vertical, 9)
              }
            }
            .scrollBounceBehavior(.basedOnSize)
          }
          .background(Theme.computer)
          .clipShape(.rect(cornerRadius: Theme.control))
          .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
          if call.sign != .stopped, !call.decision.isEmpty { Text(verbatim: call.decision).style(Theme.note).foregroundStyle(Theme.soft) } // else the line says it
          if call.hasMore, whole == nil {
            Button("Show all output") {
              isLoading = true
              Task {
                let output = await conversation.output(of: call)
                place.hold()
                (whole, isLoading) = (output, false)
              }
            }
            .buttonStyle(.panel(style: Theme.second))
            .disabled(isLoading)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 10)
      }
    }
  }
}

/// What the model thinks between two steps: how it begins, and all of it for whoever opens it.
struct Thought: View {
  let text: String
  @Binding var isOpen: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      QuietLine(line: Line(thought: text, isOpen: isOpen), isOpen: $isOpen)
      if isOpen { MarkdownText(.of(text), isQuiet: true).padding(.bottom, 12) }
    }
  }
}

/// The last line while the session works: for how long by now, and what it is at.
struct LiveLine: View {
  let live: Live
  let who: String
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    HStack(spacing: QuietLine.gap) {
      Dot(kind: .busy).frame(width: QuietLine.sign * Theme.scale(type))
      if let began = live.began { TimelineView(.periodic(from: began, by: 1)) { words(at: $0.date) } } else { words(at: .now) }
    }
    .foregroundStyle(Theme.soft)
    .frame(maxWidth: .infinity, minHeight: Theme.hit, alignment: .leading)
    .accessibilityElement() // without the time, or it would be read out with every second
    .accessibilityLabel(Text(verbatim: live.spoken(who)))
  }

  private func words(at now: Date) -> some View {
    Text(verbatim: live.words(at: now)).style(Theme.second).monospacedDigit().fixedSize(horizontal: false, vertical: true)
  }
}

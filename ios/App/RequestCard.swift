import SlashRCKit
import SwiftUI

/// The request that is open: a permission, a plan or questions. Its middle scrolls between its question and its buttons. Where there is
/// little room all of it scrolls, and on a phone held sideways the buttons stand beside it.
struct RequestCard: View {
  let card: Card
  /// The app is in front and nothing lies over the card, so whatever is laid out can be seen.
  let isShown: Bool
  @FocusState.Binding var isWriting: Bool // in the message box
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type
  @State private var sight = Sight()
  @State private var showsMore = false

  var body: some View {
    Group {
      if let ending = card.ending { Over(title: card.title, ending: ending) } else if room.isSideways {
        HStack(alignment: .top, spacing: 16) {
          VStack(alignment: .leading, spacing: 0) { heading; scrolling { asked } }
          Hug { ScrollView { foot }.scrollBounceBehavior(.basedOnSize) }.frame(width: 17 * 17 * Theme.scale(type))
        }
      } else if room.isLow || showsMore {
        scrolling { VStack(alignment: .leading, spacing: 0) { heading; asked; foot }.coordinateSpace(.named("card")) }
      } else {
        VStack(alignment: .leading, spacing: 0) {
          heading
          scrolling { asked }.overlay(alignment: .bottom) { if sight.hasMore { Rule() } }
          foot
        }
        .coordinateSpace(.named("card"))
      }
    }
    .padding(.horizontal, 14)
    .padding(.top, room.isLow ? 10 : 14)
    .padding(.bottom, card.ending == nil ? 6 : 14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.panel, in: .rect(cornerRadius: Theme.card))
    .onTapGesture { isWriting = false } // it may lie over all there is to drag the keyboard away with
    .clipShape(.rect(cornerRadius: Theme.card))
    .overlay { RoundedRectangle(cornerRadius: Theme.card).strokeBorder(card.ending == nil ? Theme.call : Theme.edge, lineWidth: card.ending == nil ? 2 : 1) }
    // Buttons that have just moved take no taps for a moment: those were meant for what was there before.
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { _ in card.settle() }
    .onAppear { card.settle(anew: true) }
    .onChange(of: isShown) { if isShown { card.settle(anew: true) } }
    .task(id: isShown && sight.isAll) {
      // The last of it is in sight, and still is a moment later.
      if isShown, sight.isAll, (try? await Task.sleep(for: .milliseconds(150))) != nil { card.sawAll(paged: sight.isPaged) }
    }
    .accessibilityElement(children: .contain)
  }

  private var heading: some View {
    ExactText(text: card.title, style: Theme.question, bold: true)
      .foregroundStyle(Theme.ink)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.bottom, 10)
      .accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private var asked: some View {
    if card.kind == .question { QuestionPage(card: card, isWriting: $isWriting) } else if let request = card.request { Asked(card: card, request: request, sight: sight) } else { Warnings(all: card.warnings) }
  }

  private var foot: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let problem = card.problem { Problem(problem) }
      Status(card: card)
      if card.kind == .question { QuestionButtons(card: card) } else { Choices(card: card, sight: sight, showsMore: $showsMore) }
    }
    .padding(.top, room.isSideways ? 0 : 10)
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("card")) } action: { _ in card.settle() }
  }

  private func scrolling(@ViewBuilder _ what: () -> some View) -> some View {
    Hug { ScrollView(content: what) }
      .scrollPosition($sight.position)
      .scrollBounceBehavior(.basedOnSize)
      .scrollDismissesKeyboard(.interactively)
      .onScrollGeometryChange(for: CGRect.self) { $0.visibleRect } action: { sight.visible = $1 }
      .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height - $0.visibleRect.maxY > 4 } action: { sight.hasMore = $1 }
      .id(card.page)
  }
}

/// What of a request has been on the screen. Nothing can be allowed before all of it has.
@Observable
final class Sight {
  /// Of each block, once it is laid out: whether some of it is folded away.
  var folds: [Int: Bool] = [:]
  var blocks = 0 // how many there are
  private(set) var isUnfolded = false
  private(set) var isPaged = false // somebody has tapped "Show the rest"
  /// The end as it was laid out last: whether it is in sight, and whether that was with everything unfolded. In between there is a moment
  /// when it is still where it was.
  var end = End(isUnfolded: false, isIn: false)
  var position = ScrollPosition(edge: .top)
  var hasMore = false // below what is in sight
  @ObservationIgnored var visible = CGRect.zero // of what scrolls

  nonisolated struct End: Equatable { let isUnfolded, isIn: Bool }

  var isFolded: Bool { !isUnfolded && folds.values.contains(true) }
  var isMeasured: Bool { folds.count == blocks }
  /// All of it is laid out, unfolded, and the end is in sight.
  var isAll: Bool { isMeasured && !isFolded && end == End(isUnfolded: isUnfolded, isIn: true) }

  /// Shows more of it: what is folded away, or the next part.
  func onward(_ still: Bool) {
    if isFolded { return isUnfolded = true }
    isPaged = true
    withAnimation(still ? nil : .easeOut(duration: 0.25)) { position.scrollTo(y: visible.minY + visible.height * 0.85) }
  }
}

/// What it asks, whole and exactly as it is.
private struct Asked: View {
  let card: Card
  let request: Request
  let sight: Sight

  var body: some View {
    // A plan is something to read, as long as every word of it shows that way.
    let plan = card.kind == .plan && request.hidden + request.odd == 0 ? request.blocks.map(\.text.plain).joined(separator: "\n\n") : ""
    let isPlan = !plan.isEmpty && Markdown.of(plan).saysAll(of: plan), blocks = isPlan ? [] : request.blocks, parameters = request.parameters.filter { !$0.warns }
    VStack(alignment: .leading, spacing: 10) {
      if !card.warnings.isEmpty { Warnings(all: card.warnings) }
      if isPlan { MarkdownText(source: plan) }
      if !blocks.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(blocks.indices, id: \.self) { i in
            if i > 0 { Rule(color: Theme.computerSoft.opacity(0.35)) }
            BlockView(block: blocks[i], showsLabel: !request.bare && card.kind != .plan, isUnfolded: sight.isUnfolded) { sight.folds[i] = $0 }
          }
        }
        .background(Theme.computer, in: .rect(cornerRadius: Theme.control))
        .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
      }
      if !parameters.isEmpty {
        VStack(alignment: .leading, spacing: 4) { ForEach(parameters.indices, id: \.self) { ParameterView(parameter: parameters[$0]) } }
      }
      place
      if !request.agent.isEmpty { soft(AttributedString("Asked by a subagent, ") + request.agent.shown(Theme.second) + AttributedString(card.agentOnly ? ". Deny ends only that one." : ".")) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(alignment: .bottom) {
      let isUnfolded = sight.isUnfolded
      Color.clear.frame(height: 1).onGeometryChange(for: Sight.End.self) { space in
        let window = space.bounds(of: .scrollView)
        return Sight.End(isUnfolded: isUnfolded, isIn: window.map { $0.height > 0 && $0.maxY + 2 >= space.size.height } ?? false)
      } action: { sight.end = $0 }
    }
    .onAppear { sight.blocks = blocks.count }
  }

  /// The tool, the session and the folder.
  private var place: some View {
    var words = AttributedString(card.kind == .plan ? "In " : "")
    if card.kind != .plan {
      words += request.tool.shown(Theme.second)
      if !request.server.isEmpty { words += AttributedString(" from the ") + request.server.shown(Theme.second) + AttributedString(" MCP server") }
      words += AttributedString(" in ")
    }
    var session = request.session.shown(Theme.second)
    session.foregroundColor = Theme.ink
    words += session
    if !request.folder.isEmpty { words += AttributedString(", ") + request.folder.shown(Theme.second) }
    return soft(words)
  }

  private func soft(_ words: AttributedString) -> some View {
    Text(words).style(Theme.second).foregroundStyle(Theme.soft).fixedSize(horizontal: false, vertical: true)
  }
}

private struct BlockView: View {
  let block: Request.Block
  let showsLabel: Bool
  let isUnfolded: Bool
  let onFold: (Bool) -> Void
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if showsLabel { Text(verbatim: block.label).style(Theme.note).foregroundStyle(Theme.computerSoft).padding(.horizontal, 14).padding(.top, 9) }
      if block.text.isEmpty {
        Text("empty").style(Theme.body, mono: true).foregroundStyle(Theme.removed).padding(.horizontal, 14).padding(.vertical, 12).onAppear { onFold(false) }
      } else if isUnfolded { command(block.text) } else {
        // Eight lines of it.
        let pieces = Command.pieces(block.text.inPlace, type), isLong = pieces.count > 1, most = 8 * 1.45 * 17 * Theme.scale(type) + 22
        Fold(most: most) {
          command(pieces[0]).onGeometryChange(for: Bool.self) { isLong || $0.size.height > most + 4 } action: { onFold($0) }
        }
        .clipped()
      }
    }
  }

  private func command(_ text: Exact) -> some View {
    Command(text: text, color: block.sign.isEmpty ? Theme.onComputer : block.sign == "+" ? Theme.added : Theme.removed)
      .padding(.horizontal, 14)
      .padding(.top, showsLabel ? 2 : 12)
      .padding(.bottom, 12)
  }
}

private struct ParameterView: View {
  let parameter: Request.Parameter
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    // Beside its label, or below it where that leaves no room: some tools have long names for things.
    Pair(least: 140 * Theme.scale(type)) {
      ExactText(text: parameter.label).foregroundStyle(Theme.soft)
      Group {
        if parameter.isWords { ExactText(text: parameter.text) } else {
          let pieces = Command.pieces(parameter.text, type)
          VStack(alignment: .leading, spacing: 0) { ForEach(pieces.indices, id: \.self) { ExactText(text: pieces[$0], mono: true) } }
        }
      }
      .foregroundStyle(Theme.ink)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}

private struct Warnings: View {
  let all: [Exact]

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(all.indices, id: \.self) { i in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Sign("exclamationmark.triangle", Theme.wrong).font(Theme.second.font())
          ExactText(text: all[i]).foregroundStyle(Theme.ink)
        }
        .accessibilityElement(children: .combine)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Whether this phone is connected, and who else can answer.
private struct Status: View {
  let card: Card

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 7) {
      Dot(kind: card.isConnected ? .well : .ring, color: Theme.wrong)
      TimelineView(.periodic(from: .now, by: 1)) { Text(verbatim: card.status(at: $0.date)).style(Theme.second).fixedSize(horizontal: false, vertical: true) }
    }
    .foregroundStyle(card.isConnected ? Theme.soft : Theme.wrong)
    .accessibilityElement(children: .combine)
  }
}

/// Deny, Allow once and the rarer choices.
private struct Choices: View {
  let card: Card
  let sight: Sight
  @Binding var showsMore: Bool
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
    layout {
      button(card.kind == .plan ? "Keep planning" : "Deny", .deny, Theme.name)
      if !card.isWhole { button("Answer at the computer", .leave, Theme.body, .main) } else if let gate {
        // Never lower than the button that takes its place, or that one could push the end out of sight, and this one bring it back.
        Button { sight.onward(still) } label: { ZStack { Text(verbatim: gate); Text("Allow once").style(Theme.name, bold: true).hidden() } }.buttonStyle(.panel(.main, isWide: true))
      } else { button(card.kind == .plan ? "Start" : "Allow once", .allow, Theme.name, card.warnings.isEmpty ? .main : .other) }
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.bottom, card.isWhole ? 0 : 8)
    if card.hasRule {
      Button(showsMore ? "Fewer choices" : "More choices") {
        showsMore.toggle()
        card.settle()
        if showsMore, card.seen { sight.position.scrollTo(edge: .bottom) } // or what is in between would never have been on the screen
      }
      .buttonStyle(.panel(.text))
      .frame(maxWidth: .infinity)
      if showsMore, let rule = card.request?.rule {
        Rule()
        button("Allow for the rest of this session", .session, Theme.body)
        Text(AttributedString("Until the session ends, this also allows ") + ruleWords(rule) + AttributedString("."))
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
          .fixedSize(horizontal: false, vertical: true)
        button("Answer at the computer", .leave, Theme.body).padding(.bottom, 8)
      }
    } else if card.isWhole {
      Button("Answer at the computer") { choose(.leave) }.buttonStyle(.panel(.text)).disabled(!card.can(.leave)).frame(maxWidth: .infinity)
    }
  }

  /// What there is to do before this can be allowed.
  private var gate: String? {
    guard !card.seen, !sight.isAll, sight.isMeasured else { return nil }
    guard sight.isFolded else { return "Show the rest" }
    let folded = sight.folds.filter(\.value).keys, lines = folded.first.flatMap { card.request?.blocks[$0].text.lines } ?? 0
    return folded.count > 1 || lines < 3 ? "Show all of it" : "Show all \(lines) lines"
  }

  private func ruleWords(_ rule: Exact) -> AttributedString {
    var words = rule.shown(Theme.second, mono: true)
    for run in words.runs where run.font == nil { words[run.range].font = Theme.second.font(mono: true) }
    for run in words.runs where run.foregroundColor == nil { words[run.range].foregroundColor = Theme.ink }
    return words
  }

  private func button(_ words: String, _ choice: Card.Choice, _ style: Theme.Style, _ look: PanelButton.Look = .other) -> some View {
    Button(words) { choose(choice) }.buttonStyle(.panel(look, style: style, isWide: true)).disabled(!card.can(choice))
  }

  private func choose(_ choice: Card.Choice) { Task { await card.choose(choice) } }
}

/// What became of it.
private struct Over: View {
  let title: Exact
  let ending: Card.Ending

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ExactText(text: title, style: Theme.body, bold: true)
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Sign(ending.good ? "checkmark" : ending.bad ? "xmark" : "desktopcomputer", ending.good ? Theme.well : Theme.ink).fontWeight(.bold)
        Text(verbatim: ending.words).style(Theme.body, bold: true).foregroundStyle(ending.good ? Theme.well : Theme.ink)
      }
    }
    .foregroundStyle(Theme.ink)
    .accessibilityElement(children: .combine)
  }
}

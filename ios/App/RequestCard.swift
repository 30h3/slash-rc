import SlashRCKit
import SwiftUI

/// The request that is open: a permission, a plan or questions. Its middle scrolls between its question and its buttons. Where there is
/// little room all of it scrolls, and on a phone held sideways the buttons stand beside it.
struct RequestCard: View {
  let card: Card
  /// The app is in front, and nothing lies over the card.
  let isShown: Bool
  @FocusState.Binding var isWriting: Bool // in the message box
  @AccessibilityFocusState.Binding var listening: Listening?
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type
  @State private var place = Scrolled()
  @State private var showsMore = false

  var body: some View {
    Group {
      if let ending = card.ending { Over(title: card.title, ending: ending).accessibilityFocused($listening, equals: .outcome) } else if room.isSideways {
        HStack(alignment: .top, spacing: 16) {
          if hasField { scrolling { VStack(alignment: .leading, spacing: 0) { heading; asked } } } else { VStack(alignment: .leading, spacing: 0) { heading; inPart } }
          Hug { ScrollView { foot }.scrollPosition($place.beside).scrollBounceBehavior(.basedOnSize) }.frame(width: 17 * 17 * Theme.scale(type))
        }
      } else if isOne {
        scrolling { VStack(alignment: .leading, spacing: 0) { heading; asked; if place.hidden > 0 { More(card: card, place: place, isOne: true) }; foot }.coordinateSpace(.named("card")) }
      } else {
        VStack(alignment: .leading, spacing: 0) { heading; inPart; foot }.coordinateSpace(.named("card"))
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
    .onChange(of: isShown, initial: true) { if isShown { card.settle(anew: true) } }
    .onChange(of: card.ending) { if let ending = card.ending { announce(ending.words) } }
    .accessibilityElement(children: .contain)
  }

  /// It has a field of its own to write in. So it looks the same with the keyboard and without: otherwise that field would be another one as
  /// soon as the keyboard comes, and the keyboard would go again.
  private var hasField: Bool { card.kind == .question && card.isWhole && card.questions[card.page].secret }
  /// All of it scrolls, and who gets to its buttons has passed what is above them.
  private var isOne: Bool { !room.isSideways && (room.isLow || showsMore || hasField) }

  private var heading: some View {
    ExactText(text: card.title, style: Theme.question, bold: true)
      .foregroundStyle(Theme.ink)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.bottom, 10)
      .accessibilityAddTraits(.isHeader)
      .accessibilityFocused($listening, equals: .question)
  }

  @ViewBuilder private var asked: some View {
    if card.kind == .question, card.isWhole { QuestionPage(card: card, isWriting: $isWriting) } else if let request = card.request { Asked(card: card, request: request, place: place) } else { Warnings(all: card.warnings) }
  }

  /// What is asked, as much of it as there is room for. How much more there is stands over its last lines, so that nothing moves when that goes.
  private var inPart: some View {
    scrolling(isFolded: place.hidden > 0) { asked }.overlay(alignment: .bottom) { Rest(card: card, place: place) }
  }

  private var foot: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let problem = card.problem { Problem(problem) }
      Status(card: card)
      if card.kind == .question, card.isWhole { QuestionButtons(card: card, act: act) } else {
        Choices(card: card, place: place, act: act, showsMore: $showsMore)
      }
    }
    .padding(.top, room.isSideways ? 0 : 10)
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("card")) } action: { _ in card.settle() }
  }

  /// Does what a button says. If that was the last of the request, or of a question, the button goes, and a screen reader's focus with it.
  private func act(_ what: @escaping () async -> Void) {
    Task {
      let page = card.page
      await what()
      if card.ending != nil { listening = .outcome } else if card.page != page { listening = .question }
    }
  }

  /// `isFolded`: something of it is folded away, so the words about that have a place of their own at its end.
  private func scrolling(isFolded: Bool = false, @ViewBuilder _ what: () -> some View) -> some View {
    let line = Theme.body.line(type)
    // These are told of a new view as well, which onScrollGeometryChange isn't.
    return Hug {
      ScrollView {
        what()
          .coordinateSpace(.named("asked"))
          .onGeometryChange(for: CGRect.self) { $0.window } action: { place.visible = $0 }
          .onGeometryChange(for: Int.self) {
            let rest = $0.size.height - $0.window.maxY
            return isFolded || rest > 4 ? max(0, Int(((rest + Theme.hit) / line).rounded())) : 0
          } action: { place.below = $0 }
          .padding(.bottom, isFolded ? Theme.hit : 0)
      }
    }
    .scrollPosition($place.position)
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.interactively)
    .id(card.page)
  }
}

private extension GeometryProxy {
  /// What is in view of something that scrolls.
  nonisolated var window: CGRect { bounds(of: .scrollView) ?? .zero }
}

/// How much of a request shows, and where somebody has scrolled to in it.
@Observable
final class Scrolled {
  var position = ScrollPosition(edge: .top)
  var beside = ScrollPosition(edge: .top) // of the buttons, where they stand beside it
  private(set) var isUnfolded = false
  var folded: [Int: Int] = [:] // how many lines of each block are folded away
  var below = 0 // lines further down than what is in view, with those that the words about them cover
  @ObservationIgnored var visible = CGRect.zero // of what scrolls
  @ObservationIgnored var edges: [Int: CGFloat] = [:] // where a block is cut off, if it is
  @ObservationIgnored private var before: CGFloat = 0 // where somebody was when they opened the rarer choices

  var hidden: Int { isUnfolded ? 0 : folded.values.reduce(0, +) }

  /// Shows what is folded away. If that isn't in view then, or there was nothing, the next lines come, after the last two that were in view.
  func goOn(by line: CGFloat, isOne: Bool, isStill: Bool) {
    let edge = hidden > 0 ? edges.filter { folded[$0.key] ?? 0 > 0 }.values.min() ?? .infinity : .infinity, room = visible.height - Theme.hit
    isUnfolded = true
    guard !isOne else { return }
    let next = edge - visible.minY > room ? max(room - 2 * line, room / 2) : min(0, edge - visible.minY - 3 * line)
    if next != 0 { withAnimation(isStill ? nil : .easeOut(duration: 0.25)) { position.scrollTo(y: visible.minY + next) } }
  }

  /// The rarer choices stand at its end, or at the end of the buttons beside it. Who closes them is where they were before.
  func turn(toChoices: Bool, beside isBeside: Bool) {
    if isBeside { beside.scrollTo(edge: toChoices ? .bottom : .top) } else if toChoices { (before, position) = (visible.minY, ScrollPosition(edge: .bottom)) } else { position.scrollTo(y: before) }
  }
}

/// What it asks, exactly as it is: the beginning of it, if it is long.
private struct Asked: View {
  let card: Card
  let request: Request
  let place: Scrolled

  var body: some View {
    // A plan is something to read, as long as every word of it shows that way.
    let blocks = request.plan == nil ? request.blocks : [], parameters = request.parameters.filter { !$0.warns }
    VStack(alignment: .leading, spacing: 10) {
      if !card.warnings.isEmpty { Warnings(all: card.warnings) }
      if let plan = request.plan { MarkdownText(plan, wraps: true) }
      if !blocks.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(blocks.indices, id: \.self) { i in
            if i > 0 { Rule(color: Theme.computerSoft.opacity(0.35)) }
            BlockView(block: blocks[i], showsLabel: !request.bare && card.kind != .plan, isUnfolded: place.isUnfolded) { place.folded[i] = $0 }
              .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named("asked")).maxY } action: { place.edges[i] = $0 }
          }
        }
        .background(Theme.computer, in: .rect(cornerRadius: Theme.control))
        .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
      }
      if !parameters.isEmpty {
        VStack(alignment: .leading, spacing: 4) { ForEach(parameters.indices, id: \.self) { ParameterView(parameter: parameters[$0]) } }
      }
      about
      if !request.agent.isEmpty { soft(AttributedString("Asked by a subagent, ") + request.agent.inPlace.shown(Theme.second) + AttributedString(card.agentOnly ? ". Deny ends only that one." : ".")) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The tool, the session and the folder. Somebody has named the session, so that runs as its alphabet does.
  private var about: some View {
    var words = AttributedString(card.kind == .permission ? "" : "In ")
    if card.kind == .permission {
      words += request.tool.inPlace.shown(Theme.second)
      if !request.server.isEmpty { words += AttributedString(" from the ") + request.server.inPlace.shown(Theme.second) + AttributedString(" MCP server") }
      words += AttributedString(" in ")
    }
    var session = request.session.apart.shown(Theme.second)
    session.foregroundColor = Theme.ink
    words += session
    if !request.folder.isEmpty { words += AttributedString(", ") + request.folder.inPlace.shown(Theme.second) }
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
  let onFold: (Int) -> Void // how many of its lines are folded away
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if showsLabel { Text(verbatim: block.label).style(Theme.note).foregroundStyle(Theme.computerSoft).padding(.horizontal, 14).padding(.top, 9) }
      if block.text.isEmpty {
        Text("empty").style(Theme.body, mono: true).foregroundStyle(Theme.removed).padding(.horizontal, 14).padding(.vertical, 12)
      } else if isUnfolded { command(block.text) } else {
        // Eight lines of it, if that hides more than three.
        let pieces = block.text.pieces(type.most), line = Theme.body.line(type), fold = Fold(most: 8 * line + 22, little: 3 * line)
        fold {
          command(pieces[0]).onGeometryChange(for: CGSize.self) { $0.size } action: { size in
            // Those of the first piece have been laid out. The others are counted by how many characters fit beside each other.
            let columns = max(1, Int((size.width - 28) / (0.62 * Theme.body.size * Theme.scale(type))))
            onFold(fold.hides(size.height, line) + pieces.dropFirst().reduce(0) { $0 + $1.rows(columns) })
          }
        }
        .clipped()
        .accessibilityElement(children: .contain) // or it would be read after the buttons that its hidden lines reach down to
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
      ExactText(text: parameter.text, mono: !parameter.isWords, isProse: parameter.isWords).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading)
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

/// The words about that at the lower edge of what scrolls, as long as there is more. In a view of its own, or a long command would be laid out
/// again with every line that somebody scrolls.
private struct Rest: View {
  let card: Card
  let place: Scrolled

  var body: some View {
    if place.hidden + place.below > 0 {
      More(card: card, place: place, isOne: false)
        .background(Theme.panel, in: .rect) // without a shape, iOS 27 rounds its corners off on a phone held sideways
        .overlay(alignment: .top) { if place.below > 0 { Rule() } }
        .overlay(alignment: .bottom) { if place.below > 0 { Rule() } }
    }
  }
}

/// How much of it isn't in view. A tap shows more. It is only said: nobody has to read it.
private struct More: View {
  let card: Card
  let place: Scrolled
  let isOne: Bool // all of the card scrolls, and who comes to this has passed what is above it
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let lines = place.hidden + (isOne ? 0 : place.below)
    Button {
      if card.settled { place.goOn(by: Theme.body.line(type), isOne: isOne, isStill: still) } // the second tap of two was meant for what was there before
    } label: {
      HStack(spacing: 8) {
        Sign("chevron.down").imageScale(.small)
        Text(verbatim: lines == 1 ? "1 more line" : "\(lines) more lines").underline(color: Theme.edge)
      }
      .style(Theme.body)
      .foregroundStyle(Theme.ink)
      .frame(maxWidth: .infinity, minHeight: Theme.hit)
    }
    .buttonStyle(RowButton())
  }
}

/// Deny, Allow once and the rarer choices. A question comes here only if it can't be shown: most tools have no such answer to one as Deny.
private struct Choices: View {
  let card: Card
  let place: Scrolled
  let act: (@escaping () async -> Void) -> Void
  @Binding var showsMore: Bool
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
    VStack(spacing: 8) {
      layout {
        if card.kind == .question { StopButton(card: card, act: act).buttonStyle(.panel(style: Theme.name, isWide: true)) } else { button(card.kind == .plan ? "Keep planning" : "Deny", .deny, Theme.name) }
        if !card.isWhole { button("Answer at the computer", .leave, Theme.body, .main) } else { button(card.kind == .plan ? "Start" : "Allow once", .allow, Theme.name, card.warnings.isEmpty ? .main : .other) }
      }
      .fixedSize(horizontal: false, vertical: true)
      if !card.isWhole, card.kind != .question { StopButton(card: card, act: act).buttonStyle(.panel(.text, style: Theme.second)) }
    }
    .padding(.bottom, card.isWhole ? 0 : 8)
    if card.hasRule {
      Button(showsMore ? "Fewer choices" : "More choices") {
        showsMore.toggle()
        card.settle()
        place.turn(toChoices: showsMore, beside: room.isSideways)
      }
      .buttonStyle(.panel(.text))
      .frame(maxWidth: .infinity)
      if showsMore, let rule = card.request?.rule {
        Rule()
        button("Allow for this session", .session, Theme.body)
        Text(AttributedString("Until the session ends, this also allows ") + ruleWords(rule) + AttributedString("."))
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
          .fixedSize(horizontal: false, vertical: true)
        VStack(spacing: 8) {
          button("Answer at the computer", .leave, Theme.body)
          StopButton(card: card, act: act).buttonStyle(.panel(isWide: true))
        }
        .padding(.bottom, 8)
      }
    } else if card.isWhole { Otherwise(card: card, act: act) }
  }

  private func ruleWords(_ rule: Exact) -> AttributedString {
    var words = rule.inPlace.shown(Theme.second, mono: true)
    for run in words.runs where run.font == nil { words[run.range].font = Theme.second.font(mono: true) }
    for run in words.runs where run.foregroundColor == nil { words[run.range].foregroundColor = Theme.ink }
    return words
  }

  private func button(_ words: String, _ choice: Card.Choice, _ style: Theme.Style, _ look: PanelButton.Look = .other) -> some View {
    Button(words) { choose(choice) }.buttonStyle(.panel(look, style: style, isWide: true)).disabled(!card.can(choice))
  }

  private func choose(_ choice: Card.Choice) { act { await card.choose(choice) } }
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

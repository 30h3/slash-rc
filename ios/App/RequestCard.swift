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
          Hug { ScrollView { foot }.scrollPosition($sight.beside).scrollBounceBehavior(.basedOnSize) }.frame(width: 17 * 17 * Theme.scale(type))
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
    .onChange(of: isShown, initial: true) {
      sight.isShown = isShown
      if isShown { card.settle(anew: true) }
    }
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

/// What of a request has been on the screen. Nothing can be allowed before all of it has, from its beginning and without a jump.
@Observable
final class Sight {
  /// What is asked is laid out `width` wide and `all` points high, and of that the part between `from` and `to` is on the screen.
  /// `isUnfolded`: with nothing folded away.
  nonisolated struct Window: Equatable {
    var isUnfolded = false
    var width: CGFloat = 0, all: CGFloat = 0, from: CGFloat = 0, to: CGFloat = 0
  }

  /// Of each block, once it is laid out: where the part of it that shows ends, or infinity if that is all of it.
  var folds: [Int: CGFloat] = [:]
  var blocks = 0 // how many there are
  private(set) var isUnfolded = false
  private(set) var isPaged = false // somebody has tapped "Show the rest"
  private var isThrough = false // somebody has got from its beginning to its end, as it is laid out now
  var position = ScrollPosition(edge: .top)
  var beside = ScrollPosition(edge: .top) // of the buttons, where they stand beside it
  var hasMore = false // below what is in sight
  @ObservationIgnored var isShown = false { didSet { count() } }
  @ObservationIgnored var visible = CGRect.zero // of what scrolls
  @ObservationIgnored private var window = Window()
  @ObservationIgnored private var reached: CGFloat = 0
  @ObservationIgnored private var place: CGFloat = 0 // where somebody was when they opened the rarer choices

  var isFolded: Bool { !isUnfolded && folds.values.contains { $0 < .infinity } }
  var isMeasured: Bool { folds.count == blocks }
  var isAll: Bool { isMeasured && !isFolded && isThrough }

  /// It is laid out like this now, or somebody has scrolled.
  func look(at now: Window) {
    if now.isUnfolded != window.isUnfolded { reached = min(reached, folds.values.min() ?? 0) } // up to there it is as it was
    else if abs(now.all - window.all) > 1 || abs(now.width - window.width) > 1 { reached = 0 } // it was laid out anew
    window = now
    Task { if window == now { count() } } // what is gone again before it was drawn hasn't been on the screen
  }

  private func count() {
    guard isShown else { return }
    if window.from <= reached + 1 { reached = max(reached, window.to) } // what somebody jumps over hasn't been there
    let isThrough = window.isUnfolded == isUnfolded && window.all > 0 && reached >= window.all - 2
    if isThrough != self.isThrough { self.isThrough = isThrough }
  }

  /// Shows more of it: what is folded away, or the next part of what hasn't been on the screen, a few lines before it included.
  func onward(_ still: Bool) {
    if isFolded { return (isUnfolded, isThrough) = (true, false) }
    isPaged = true
    let by = reached - window.from - (window.to - window.from) * 0.15
    withAnimation(still || by < 0 ? nil : .easeOut(duration: 0.25)) { position.scrollTo(y: visible.minY + by) }
  }

  /// The rarer choices stand at its end, or at the end of the buttons beside it. Who closes them is where they were before.
  func turn(toChoices: Bool, beside isBeside: Bool) {
    if isBeside { beside.scrollTo(edge: toChoices ? .bottom : .top) } else if toChoices { (place, position) = (visible.minY, ScrollPosition(edge: .bottom)) } else { position.scrollTo(y: place) }
  }
}

/// What it asks, whole and exactly as it is.
private struct Asked: View {
  let card: Card
  let request: Request
  let sight: Sight
  @Environment(\.covered) private var covered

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
      if !request.agent.isEmpty { soft(AttributedString("Asked by a subagent, ") + request.agent.inPlace.shown(Theme.second) + AttributedString(card.agentOnly ? ". Deny ends only that one." : ".")) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .coordinateSpace(.named("asked"))
    .onGeometryChange(for: Sight.Window.self) { [isUnfolded = sight.isUnfolded, covered] space in
      // What scrolls may reach further than what can be seen: behind the bar, the keyboard or a notice.
      var window = (space.bounds(of: .scrollView) ?? .zero).intersection(space.bounds(of: .clear) ?? .zero)
      if window.isNull { window = .zero }
      return Sight.Window(isUnfolded: isUnfolded, width: space.size.width, all: space.size.height, from: max(window.minY, covered - space.frame(in: .global).minY), to: window.maxY)
    } action: { sight.look(at: $0) }
    .onAppear { sight.blocks = blocks.count }
  }

  /// The tool, the session and the folder. Somebody has named the session, so that runs as its alphabet does.
  private var place: some View {
    var words = AttributedString(card.kind == .plan ? "In " : "")
    if card.kind != .plan {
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
  let onFold: (CGFloat) -> Void
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if showsLabel { Text(verbatim: block.label).style(Theme.note).foregroundStyle(Theme.computerSoft).padding(.horizontal, 14).padding(.top, 9) }
      if block.text.isEmpty {
        Text("empty").style(Theme.body, mono: true).foregroundStyle(Theme.removed).padding(.horizontal, 14).padding(.vertical, 12).onAppear { onFold(.infinity) }
      } else if isUnfolded { command(block.text) } else {
        // Eight lines of it.
        let pieces = block.text.pieces(type.most), isLong = pieces.count > 1, most = 8 * 1.45 * 17 * Theme.scale(type) + 22
        Fold(most: most) {
          command(pieces[0]).onGeometryChange(for: CGFloat.self) { isLong || $0.size.height > most + 4 ? $0.frame(in: .named("asked")).minY + most : .infinity } action: { onFold($0) }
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

/// Deny, Allow once and the rarer choices.
private struct Choices: View {
  let card: Card
  let sight: Sight
  @Binding var showsMore: Bool
  @Environment(Phone.self) private var phone
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
    layout {
      button(card.kind == .plan ? "Keep planning" : "Deny", .deny, Theme.name)
      if !card.isWhole { button("Answer at the computer", .leave, Theme.body, .main) } else if let gate {
        // Never lower than the button that takes its place, or that one could push the end out of sight, and this one bring it back.
        Button {
          for notice in phone.toasts { phone.dismiss(notice) } // it may lie over what hasn't been seen
          sight.onward(still)
        } label: { ZStack { Text(verbatim: gate); Text("Allow once").style(Theme.name, bold: true).hidden() } }.buttonStyle(.panel(.main, isWide: true))
      } else { button(card.kind == .plan ? "Start" : "Allow once", .allow, Theme.name, card.warnings.isEmpty ? .main : .other) }
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.bottom, card.isWhole ? 0 : 8)
    if card.hasRule {
      Button(showsMore ? "Fewer choices" : "More choices") {
        showsMore.toggle()
        card.settle()
        sight.turn(toChoices: showsMore, beside: room.isSideways)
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
    let folded = sight.folds.filter { $0.value < .infinity }.keys, lines = folded.first.flatMap { card.request?.blocks[$0].text.lines } ?? 0
    return folded.count > 1 || lines < 3 ? "Show all of it" : "Show all \(lines) lines"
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

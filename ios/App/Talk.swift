import SlashRCKit
import SwiftUI

/// The conversation. It stays at its end while somebody is there, and where it is while they read further up.
struct Talk: View {
  let conversation: Conversation
  /// Counts what was sent from here: that is to be seen.
  let sent: Int
  @Binding var opened: Set<String> // the steps that somebody has opened to read
  @State private var place = Reading()
  @State private var isSaid = false // that the session works: once, and not after every step

  var body: some View {
    if conversation.loaded {
      ScrollView {
        // Not a lazy one: that only guesses how high it is, and then the end is never quite where it seems.
        VStack(spacing: 0) {
          earlier.padding(.vertical, 8)
          if let begins = conversation.begins { Aside(begins).padding(.vertical, 8) }
          if conversation.talk.isEmpty { Aside("Nothing here yet. Messages appear as \(conversation.tool.who) works.").padding(.vertical, 8) }
          ForEach(conversation.talk) { item in TalkItem(item: item, conversation: conversation, opened: $opened, place: place).drawnNearby() }
          if let live = conversation.live { LiveLine(live: live, who: conversation.tool.who) }
        }
        .padding(.horizontal, Theme.side)
        .padding(.vertical, 6)
        .frame(maxWidth: Theme.widest)
        .frame(maxWidth: .infinity)
      }
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      .defaultScrollAnchor(.top, for: .alignment)
      .defaultScrollAnchor(.top, for: .sizeChanges)
      .scrollPosition($place.position)
      .scrollDismissesKeyboard(.interactively)
      .accessibilityLabel("Conversation") // before the button that lies over it, which would be called that as well
      .onScrollPhaseChange { _, now in place.isMoved = now != .idle }
      .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.height } action: { place.room = $1 }
      .onScrollGeometryChange(for: Bool.self) { $0.containerSize.height > 90 } action: { place.hasRoom = $1 }
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { place.y = $1 }
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.height } action: { place.height = $1 }
      .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height - $0.visibleRect.maxY < 80 } action: { place.isNear = $1 }
      .onChange(of: conversation.talk) { if place.isAtEnd { place.toEnd() } }
      .onChange(of: conversation.live == nil) {
        if place.isAtEnd { place.toEnd() }
        guard !isSaid, let live = conversation.live else { return }
        announce(live.spoken(conversation.tool.who))
        isSaid = true
      }
      .onChange(of: conversation.session?.state) { if $1 != .working { isSaid = false } }
      .onChange(of: sent) { place.toEnd() }
      .onChange(of: conversation.latest) { old, new in if !old.isEmpty, !new.isEmpty { announce("\(conversation.tool.who): \(new.prefix(200))") } }
      .overlay(alignment: .bottom) { if !place.isAtEnd { Rule().ignoresSafeArea(.container, edges: .horizontal) } } // it goes on under what is below
      .overlay(alignment: .bottomTrailing) {
        if !place.isAtEnd, place.hasRoom {
          Button(action: place.toEnd) { Label { Text("Latest") } icon: { Sign("chevron.down").imageScale(.small) }.labelStyle(Trailing()) }
            .buttonStyle(.panel(style: Theme.second))
            .background(Theme.panel, in: .rect(cornerRadius: Theme.control))
            .padding(.trailing, Theme.side)
            .padding(.bottom, 12)
        }
      }
    } else {
      Text("Loading the conversation…")
        .style(Theme.body)
        .foregroundStyle(Theme.soft)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(.top, 48)
    }
  }

  @ViewBuilder private var earlier: some View {
    if conversation.hasEarlier {
      Button("Earlier messages") { Task { await place.grow { await conversation.loadEarlier() } } }
        .buttonStyle(.panel(style: Theme.second))
        .disabled(place.isGrowing)
    } else if conversation.startsLater {
      Aside("Earlier messages are on your computer.")
    }
  }
}

/// Where somebody is in the conversation: at its end, which then stays in sight, or further up.
@Observable
final class Reading {
  var position = ScrollPosition(edge: .bottom)
  private(set) var isAtEnd = true
  private(set) var isHeld = false
  private(set) var isGrowing = false
  var hasRoom = true // for a button that lies over it
  /// The keyboard or a request takes some of it, or gives it back.
  @ObservationIgnored var room: CGFloat = 0 { didSet { if isAtEnd, !isMoved { position.scrollTo(edge: .bottom) } } }
  @ObservationIgnored var y: CGFloat = 0
  /// Of all there is to scroll through. While more comes in above it, what is on the screen moves down with it.
  @ObservationIgnored var height: CGFloat = 0 {
    didSet { if isGrowing, height > oldValue { position.scrollTo(y: y + height - oldValue) } }
  }
  @ObservationIgnored var isMoved = false // by a finger
  /// Only a finger leaves the end. When the keyboard or a request takes some room, or there is something new, that isn't meant.
  @ObservationIgnored var isNear = true { didSet { if isMoved { isAtEnd = isNear } } }

  func toEnd() {
    isAtEnd = true
    position.scrollTo(edge: .bottom)
  }

  /// Something opens or closes under somebody's finger. It stays where it is, and what is below it moves.
  func hold() {
    isHeld = true
    position.scrollTo(y: y)
    Task {
      await laidOut()
      (isAtEnd, isHeld) = (isNear, false)
    }
  }

  /// Whether something is open that a button opens and closes.
  func isOpen(_ id: String, in opened: Binding<Set<String>>) -> Binding<Bool> {
    Binding { opened.wrappedValue.contains(id) } set: {
      self.hold()
      if $0 { opened.wrappedValue.insert(id) } else { opened.wrappedValue.remove(id) }
    }
  }

  /// Something comes in above what is on the screen, which stays there.
  func grow(_ load: () async -> Void) async {
    isGrowing = true
    await load()
    await laidOut()
    isGrowing = false
  }

  private func laidOut() async { try? await Task.sleep(for: .milliseconds(100)) }
}

private struct Trailing: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 8) { configuration.title; configuration.icon }
  }
}

/// A line between what was said.
private struct Aside: View {
  let words: String
  init(_ words: String) { self.words = words }

  var body: some View {
    Text(verbatim: words)
      .style(Theme.note)
      .foregroundStyle(Theme.soft)
      .multilineTextAlignment(.center)
      .frame(maxWidth: .infinity)
  }
}

private struct TalkItem: View {
  let item: Conversation.Item
  let conversation: Conversation
  @Binding var opened: Set<String>
  let place: Reading

  var body: some View {
    switch item {
    case .said(let r) where r.isThought: Thought(text: r.text, isOpen: place.isOpen(r.id, in: $opened))
    case .said(let r) where r.kind == .assistant: MarkdownText(.of(r.text)).padding(.vertical, 10)
    case .said(let r) where r.kind == .user:
      Said(text: r.text, pictures: r.pictures, place: r.id, about: "\(r.origin(for: conversation.session?.shared))\(r.at.map { " · \($0.formatted(date: .omitted, time: .shortened))" } ?? "")", look: r.via == "peer" ? .other : r.author == nil ? .said : .passed, conversation: conversation) {}.padding(.vertical, 8)
    case .said(let r) where r.kind == .shown:
      let shown = r.shown
      if !shown.isEmpty { Sent(shown: shown, place: r.id, conversation: conversation).padding(.vertical, 10) }
    case .said(let r): Aside(r.kind == .turn ? r.ending : r.text).padding(.vertical, 8)
    case .steps(let calls): Steps(calls: calls, conversation: conversation, opened: $opened, place: place)
    case .message(let m): Waiting(message: m, conversation: conversation).padding(.vertical, 8)
    case .order(let o): Ordered(order: o).padding(.vertical, 8)
    case .suggestion(let s): Suggested(one: s, conversation: conversation).padding(.vertical, 8)
    case .asked(let r): Aside(conversation.words(for: r)).padding(.vertical, 8)
    }
  }
}

/// Something a person wrote.
private struct Said<More: View>: View {
  enum Look { case said, passed, other, waits, failed }

  let text: String
  let pictures: [Picture]
  let place: String
  let about: String
  let look: Look
  let conversation: Conversation
  @ViewBuilder let more: More
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let shape = UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, bottomTrailingRadius: look == .other ? 14 : 4, topTrailingRadius: 14)
    HStack(spacing: 0) {
      if look != .other { Spacer(minLength: 48) }
      VStack(alignment: .leading, spacing: 2) {
        if !pictures.isEmpty { Pictures(pictures: pictures, place: place, conversation: conversation).padding(.vertical, 4) }
        if !text.isEmpty { Stack(pieces: Exact(text).pieces(type.most), style: Theme.body) { Text(verbatim: $0.plain).style(Theme.body) } }
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          if look == .failed { Sign("exclamationmark.triangle", Theme.wrong) }
          Text(verbatim: about)
        }
        .style(Theme.note)
        .foregroundStyle(look == .failed ? Theme.wrong : Theme.soft)
        more
      }
      .fixedSize(horizontal: false, vertical: true)
      .foregroundStyle(look == .other ? Theme.soft : Theme.ink)
      .padding(.horizontal, 13)
      .padding(.vertical, 10)
      .frame(maxWidth: look == .other ? .infinity : nil, alignment: .leading)
      .background(look == .said ? Theme.said : .clear, in: shape)
      .overlay {
        switch look {
        case .said: EmptyView()
        case .other: shape.strokeBorder(Theme.rule)
        case .passed: shape.strokeBorder(Theme.edge)
        case .waits: shape.strokeBorder(Theme.edge, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        case .failed: shape.strokeBorder(Theme.wrong)
        }
      }
      .accessibilityElement(children: pictures.isEmpty && (look == .said || look == .other || look == .passed) ? .combine : .contain)
    }
  }
}

/// What became of a command or another model, and what the command has written.
private struct Ordered: View {
  let order: Order

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        if order.isBad { Sign("exclamationmark.triangle", Theme.wrong) }
        Text(verbatim: order.words).fixedSize(horizontal: false, vertical: true)
      }
      .style(Theme.note)
      .foregroundStyle(order.isBad ? Theme.wrong : Theme.soft)
      .frame(maxWidth: .infinity, alignment: order.isBad ? .leading : .center)
      if !order.text.isEmpty { MarkdownText(.of(order.text)) }
    }
    .onChange(of: order.words) { announce(order.words) }
  }
}

/// What this phone's owner has suggested to somebody else's session.
private struct Suggested: View {
  let one: Suggestion
  let conversation: Conversation
  @State private var isBusy = false
  @State private var problem: String?

  var body: some View {
    let words = one.words(conversation.session?.shared?.owner ?? "")
    Said(text: one.text, pictures: [], place: one.id, about: words, look: one.state == .sent ? .passed : .waits, conversation: conversation) {
      if let problem { Problem(problem).padding(.top, 8) }
      if one.state == .open {
        Button("Take back") {
          isBusy = true
          Task {
            problem = (await conversation.takeBack(one)).problem
            isBusy = false
          }
        }
        .buttonStyle(.panel(style: Theme.second))
        .disabled(isBusy || !conversation.ready)
        .padding(.top, 8)
        .padding(.bottom, 2)
      }
    }
    .onChange(of: words) { announce(words) }
  }
}

/// A message that isn't in the conversation yet.
private struct Waiting: View {
  let message: Message
  let conversation: Conversation
  @State private var isBusy = false

  var body: some View {
    Said(text: message.text, pictures: message.pictures, place: message.id, about: message.words(conversation.tool), look: message.canSendAgain ? .failed : .waits, conversation: conversation) {
      Group {
        if message.canSendAgain {
          HStack(spacing: 8) {
            Button("Send again") { act { await conversation.sendAgain(message) } }
            Button("Remove") { act { await conversation.discard(message) } }
          }
        } else if message.canTakeBack {
          Button("Take it back") { act { await conversation.discard(message) } }
        }
      }
      .buttonStyle(.panel(style: Theme.second))
      .disabled(isBusy || conversation.goesAgain(message))
      .padding(.top, 8)
      .padding(.bottom, 2)
    }
  }

  private func act(_ what: @escaping () async -> Void) {
    isBusy = true
    Task {
      await what()
      isBusy = false
    }
  }
}

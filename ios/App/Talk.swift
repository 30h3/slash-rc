import SlashRCKit
import SwiftUI

/// The conversation. It stays at its end while somebody is there, and where it is while they read further up.
struct Talk: View {
  let conversation: Conversation
  /// Counts what was sent from here: that is to be seen.
  let sent: Int
  @Binding var opened: Set<String> // the steps that somebody has opened to read
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var isAtEnd = true
  @State private var isMoved = false // by a finger
  @State private var isLoading = false

  var body: some View {
    if conversation.loaded {
      ScrollView {
        // Not a lazy one: that only guesses how high it is, and then the end is never quite where it seems.
        VStack(spacing: 14) {
          earlier
          if conversation.items.isEmpty { Aside("Nothing here yet. Messages appear as \(conversation.tool.who) works.") }
          ForEach(conversation.items) { item in TalkItem(item: item, conversation: conversation, opened: $opened).drawnNearby() }
        }
        .padding(Theme.side)
        .frame(maxWidth: Theme.widest)
        .frame(maxWidth: .infinity)
      }
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      .defaultScrollAnchor(.top, for: .alignment)
      .defaultScrollAnchor(isAtEnd || isLoading ? .bottom : .top, for: .sizeChanges)
      .scrollPosition($position)
      .scrollDismissesKeyboard(.interactively)
      .onScrollPhaseChange { _, now in isMoved = now != .idle }
      .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height - $0.visibleRect.maxY < 80 } action: { _, now in
        // Only a finger leaves the end. When the keyboard or a request takes some room, or there is something new, that isn't meant.
        // Nothing may scroll from here: with no room left for the conversation that would never come to rest.
        if isMoved { isAtEnd = now }
      }
      .onChange(of: sent) { toEnd() }
      .onChange(of: latest) { old, new in if !old.isEmpty, !new.isEmpty { announce("\(conversation.tool.who): \(new.prefix(200))") } }
      .overlay(alignment: .bottomTrailing) {
        if !isAtEnd {
          Button(action: toEnd) { Label { Text("Latest") } icon: { Image(systemName: "chevron.down").imageScale(.small) }.labelStyle(Trailing()) }
            .buttonStyle(.panel(style: Theme.second))
            .background(Theme.panel, in: .rect(cornerRadius: Theme.control))
            .padding(.trailing, Theme.side)
            .padding(.bottom, 12)
        }
      }
      .accessibilityLabel("Conversation")
    } else {
      Text("Loading the conversation…")
        .style(Theme.body)
        .foregroundStyle(Theme.soft)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(.top, 48)
    }
  }

  private func toEnd() {
    isAtEnd = true
    position.scrollTo(edge: .bottom)
  }

  /// The tool's latest words, for whoever listens.
  private var latest: String {
    for case .said(let record) in conversation.items.reversed() where record.kind == .assistant { return record.text }
    return ""
  }

  @ViewBuilder private var earlier: some View {
    if conversation.hasEarlier {
      Button("Earlier messages") {
        isLoading = true
        Task {
          await conversation.loadEarlier()
          isLoading = false
        }
      }
      .buttonStyle(.panel(style: Theme.second))
      .disabled(isLoading)
    } else if conversation.startsLater {
      Aside("Earlier messages are on your computer.")
    }
  }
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

  var body: some View {
    switch item {
    case .said(let r) where r.kind == .assistant: MarkdownText(source: r.text)
    case .said(let r) where r.kind == .user: Said(text: r.text, about: "\(r.origin)\(r.at.map { " · \($0.formatted(date: .omitted, time: .shortened))" } ?? "")", look: r.via == "peer" ? .other : .said)
    case .said(let r): Aside(r.kind == .turn ? r.ending : r.text)
    case .steps(let calls): Steps(calls: calls, conversation: conversation, opened: $opened)
    case .message(let m): Waiting(message: m, conversation: conversation)
    }
  }
}

/// Something a person wrote.
private struct Said<More: View>: View {
  enum Look { case said, other, waits, failed }

  let text: String
  let about: String
  let look: Look
  @ViewBuilder let more: More
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let shape = UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, bottomTrailingRadius: look == .other ? 14 : 4, topTrailingRadius: 14)
    HStack(spacing: 0) {
      if look != .other { Spacer(minLength: 48) }
      VStack(alignment: .leading, spacing: 2) {
        Stack(pieces: Exact(text).pieces(type.most), style: Theme.body) { Text(verbatim: $0.plain).style(Theme.body) }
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
        case .waits: shape.strokeBorder(Theme.edge, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        case .failed: shape.strokeBorder(Theme.wrong)
        }
      }
      .accessibilityElement(children: look == .said || look == .other ? .combine : .contain)
    }
  }
}

extension Said where More == EmptyView {
  init(text: String, about: String, look: Look) { self.init(text: text, about: about, look: look) {} }
}

/// A message that isn't in the conversation yet.
private struct Waiting: View {
  let message: Message
  let conversation: Conversation
  @State private var isBusy = false

  var body: some View {
    Said(text: message.text, about: message.words(conversation.tool), look: message.canSendAgain ? .failed : .waits) {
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
      .disabled(isBusy)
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

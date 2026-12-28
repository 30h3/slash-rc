import SlashRCKit
import SwiftUI

/// What needs an answer, and the box to write in. The box is always on the screen; an open request takes what room there is.
struct Dock: View {
  let conversation: Conversation
  let isShown: Bool
  let onSend: () -> Void
  @FocusState private var isWriting: Bool
  @AccessibilityFocusState private var listening: Listening?
  @Environment(\.room) private var room
  @Environment(Looking.self) private var looking

  var body: some View {
    let isShown = isShown && conversation.doubt == nil && looking.picture == nil
    VStack(spacing: 10) {
      if let card = conversation.current {
        if isWriting, room.isTiny { About(card: card, isShown: isShown) { isWriting = false }.id(card.id) } else {
          RequestCard(card: card, isShown: isShown, isWriting: $isWriting, listening: $listening).id(card.id)
          if !conversation.others.isEmpty { Others(conversation: conversation) { listening = .question } }
        }
      }
      MessageBox(conversation: conversation, isWriting: $isWriting, onSend: onSend).accessibilityFocused($listening, equals: .box)
    }
    .padding(12)
    .frame(maxWidth: Theme.widest)
    .frame(maxWidth: .infinity)
    .background(Theme.paper)
    .overlay(alignment: .top) { Rule().ignoresSafeArea(.container, edges: .horizontal) }
    .onChange(of: conversation.cards.map(\.id), initial: true) { old, new in
      for card in conversation.cards where card.ending == nil && (old == new || !old.contains(card.id)) {
        announce("\(card.title.spoken) In \(conversation.session?.title ?? "this session").")
      }
    }
    .onChange(of: looking.picture) { if looking.picture != nil { isWriting = false } } // a keyboard that comes back with the screen would lie over the box
    // What somebody heard last has gone, and the next request or the message box is in its place.
    .onChange(of: conversation.current?.id) { if listening == .outcome { listening = conversation.current == nil ? .box : .question } }
    .alert(Text(verbatim: conversation.doubt?.title ?? ""), isPresented: Binding { conversation.doubt != nil } set: { _ in }, presenting: conversation.doubt) { doubt in
      Button(doubt.button) {
        conversation.cancel() // at once, or SwiftUI opens the same alert again, with what it said before
        onSend()
        Task { await conversation.send(allTheSame: doubt) }
      }
      Button("Cancel", role: .cancel) {
        conversation.cancel()
        isWriting = true
      }
    } message: { doubt in
      Text(verbatim: (doubt.now.map { "\($0.title.inPlace.plain)\n\($0.gist.inPlace.plain)\n\n" } ?? "") + doubt.line)
    }
  }
}

/// Where the focus of a screen reader goes when what it was on is no longer there.
enum Listening { case question, outcome, box }

/// What somebody is writing about, in a line, where the keyboard leaves room for no more. A tap closes that and brings the request back.
private struct About: View {
  let card: Card
  let isShown: Bool
  let onTap: () -> Void

  var body: some View {
    Button(action: onTap) {
      HStack(spacing: 8) {
        InALine(card: card)
        Spacer(minLength: 0)
        Sign("chevron.down", Theme.soft).imageScale(.small).fontWeight(.semibold)
      }
      .lineLimit(1)
      .foregroundStyle(Theme.ink)
      .padding(.horizontal, 2)
    }
    .buttonStyle(RowButton())
    .onChange(of: isShown, initial: true) { if isShown { card.settle(anew: true) } }
    .accessibilityElement(children: .combine)
    .accessibilityHint("Closes the keyboard and shows the request")
    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
  }
}

/// What it asks, and about what.
private struct InALine: View {
  let card: Card

  var body: some View {
    ExactText(text: card.title, bold: true).layoutPriority(1)
    if let request = card.request { ExactText(text: request.gist.short(30), mono: request.isCode, isProse: !request.isCode).foregroundStyle(request.isCode ? Theme.ink : Theme.soft) }
  }
}

/// The other requests, a line each. A tap opens one in place of the one that is open.
private struct Others: View {
  let conversation: Conversation
  let onTurn: () -> Void
  @Environment(\.room) private var room

  var body: some View {
    let others = conversation.others
    VStack(alignment: .leading, spacing: 0) {
      Rule()
      if room.height >= 40 {
        Text(verbatim: others.count > 1 ? "\(others.count) more requests wait" : "One more request waits")
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
          .padding(.top, 8)
          .padding(.horizontal, 2)
      }
      ForEach(others) { card in
        // A tap that comes as things move wasn't meant for it.
        Button {
          guard conversation.current?.settled != false else { return }
          conversation.turn(to: card)
          onTurn()
        } label: {
          HStack(spacing: 8) {
            InALine(card: card)
            Spacer(minLength: 0)
            Sign("chevron.right", Theme.soft).imageScale(.small).fontWeight(.semibold)
          }
          .lineLimit(1)
          .foregroundStyle(Theme.ink)
          .padding(.horizontal, 2)
          .frame(minHeight: Theme.hit)
        }
        .buttonStyle(RowButton())
        .accessibilityElement(children: .combine)
        if card !== others.last { Rule() }
      }
    }
  }
}

/// The box to write in. It says what becomes of what is written there: a message, what to do instead of what is asked, or an answer.
private struct MessageBox: View {
  let conversation: Conversation
  @FocusState.Binding var isWriting: Bool
  let onSend: () -> Void
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let note = conversation.note {
        Text(verbatim: note).style(Theme.second).foregroundStyle(Theme.soft).fixedSize(horizontal: false, vertical: true).dynamicTypeSize(...(room.isTiny ? .accessibility1 : .accessibility5))
      }
      if !conversation.pictures.isEmpty { Chosen(conversation: conversation) }
      HStack(alignment: .bottom, spacing: 8) {
        if conversation.takesPictures { AddPicture(conversation: conversation).padding(.horizontal, -4) }
        // While a request is being denied its words are on their way, and stay as they are.
        TextField("", text: Binding { conversation.draft } set: { if !conversation.telling { conversation.draft = $0 } }, prompt: Text(verbatim: conversation.hint).foregroundStyle(Theme.hint), axis: .vertical)
          .lineLimit(1...(room.isTiny ? 2 : 6))
          .focused($isWriting)
          .onKeyPress(.return, phases: [.down, .repeat]) { key in
            // On a keyboard of its own, Return sends and Shift-Return makes a new line. Held down it sends once.
            guard !key.modifiers.contains(.shift) else { return .ignored }
            if key.phase == .down { send() }
            return .handled
          }
          .field(isFocused: isWriting)
          .disabled(conversation.isDeaf)
          .accessibilityLabel(Text(verbatim: conversation.hint))
          .id(type) // one that was high with large letters stays so with smaller ones
        if conversation.canStop {
          Button("Stop") { Task { await conversation.stop() } }.buttonStyle(.panel(height: 48)).disabled(!conversation.ready || conversation.computer.stopping)
        }
        Button(action: send) { Image(systemName: "arrow.right").font(Theme.sign).frame(minWidth: 28) }
          .buttonStyle(.panel(.main, height: 48))
          .disabled(!conversation.canSend)
          .accessibilityLabel(Text(verbatim: conversation.sends))
      }
    }
    .fixedSize(horizontal: false, vertical: true)
  }

  private func send() {
    guard conversation.canSend else { return }
    onSend()
    Task {
      await conversation.send()
      if room.isTiny { isWriting = false } // the keyboard lies over what comes next
    }
  }
}

extension View {
  /// A field to write in.
  func field(isFocused: Bool) -> some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control)
    return style(Theme.body)
      .foregroundStyle(Theme.ink)
      .tint(Theme.focus)
      .padding(.horizontal, 13)
      .padding(.vertical, 11)
      .frame(minHeight: 48)
      .background(Theme.field, in: shape)
      .overlay { shape.strokeBorder(isFocused ? Theme.focus : Theme.edge, lineWidth: isFocused ? 3 : 1) }
      .focusEffectDisabled() // with a keyboard connected, the system would draw a second one
  }
}

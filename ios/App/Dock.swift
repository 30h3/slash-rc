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
    .padding(.horizontal, 12)
    .padding(.top, 8)
    .padding(.bottom, 12)
    .frame(maxWidth: Theme.widest)
    .frame(maxWidth: .infinity)
    .background(Theme.paper)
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
      let line = 1.3 * Theme.body.size * Theme.scale(type), side = 40 * min(1.4, max(1, Theme.scale(type))), height = max(side + 12, line + 24)
      let shape = RoundedRectangle(cornerRadius: Theme.card)
      HStack(alignment: .bottom, spacing: 0) {
        if conversation.takesPictures { AddPicture(conversation: conversation, side: side).frame(height: height) }
        // While a request is being denied its words are on their way, and stay as they are.
        TextField("", text: Binding { conversation.draft } set: { if !conversation.telling { conversation.draft = $0 } }, prompt: Text(verbatim: conversation.hint).foregroundStyle(Theme.hint), axis: .vertical)
          .lineLimit(1...min(6, max(2, Int(room.height / 4.5))))
          .lineSpacing(0) // six lines are counted without it, and the last would be cut
          .focused($isWriting)
          .onKeyPress(.return, phases: [.down, .repeat]) { key in
            // On a keyboard of its own, Return sends and Shift-Return makes a new line. Held down it sends once.
            guard !key.modifiers.contains(.shift) else { return .ignored }
            if key.phase == .down { send() }
            return .handled
          }
          .style(Theme.body)
          .foregroundStyle(Theme.ink)
          .tint(Theme.focus)
          .focusEffectDisabled() // with a keyboard connected, the system would draw a second one
          .disabled(conversation.isDeaf)
          .accessibilityLabel(Text(verbatim: conversation.hint))
          .id(type) // one that was high with large letters stays so with smaller ones
          .padding(.leading, conversation.takesPictures ? 0 : 14)
          .padding(.vertical, (height - line) / 2)
        TheButton(conversation: conversation, side: side, onSend: send).frame(height: height)
      }
      .background { shape.fill(Theme.field).onTapGesture { isWriting = true } }
      .overlay { shape.strokeBorder(isWriting ? Theme.focus : Theme.edge, lineWidth: isWriting ? 3 : 1).allowsHitTesting(false) }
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

/// The one button of the message box: it sends what is written there or, while nothing is, stops what goes on.
///
/// Right after somebody has sent something, the same spot means Stop. So it does nothing until it has meant the same for a moment, and what
/// counts is when the finger came down.
private struct TheButton: View {
  let conversation: Conversation
  let side: CGFloat
  let onSend: () -> Void
  @State private var turned = ContinuousClock.now // when its meaning last changed
  @State private var pressed: ContinuousClock.Instant?

  var body: some View {
    let stops = conversation.stops, name = stops ? "Stop \(conversation.tool.who)" : conversation.sends, sign = stops ? "stop.fill" : "arrow.up"
    Button {
      let since = pressed ?? .now // without a finger: a key, or a screen reader
      pressed = nil
      guard since - turned > .seconds(0.7) else { return }
      if stops { Task { await conversation.stop() } } else { onSend() }
    } label: { Image(systemName: sign).font(.system(size: side * (stops ? 0.38 : 0.45), weight: .bold)) }
      .buttonStyle(Corner(side: side) { pressed = .now })
      .disabled(stops ? !conversation.ready || conversation.computer.stopping : !conversation.canSend)
      .onChange(of: stops) { turned = .now }
      .accessibilityLabel(Text(verbatim: name))
      .accessibilityShowsLargeContentViewer { Label { Text(verbatim: name) } icon: { Image(systemName: sign) } }
  }
}

/// A main button in the corner of a box, whose whole corner takes the tap.
private struct Corner: ButtonStyle {
  let side: CGFloat
  let onPress: () -> Void
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .frame(width: side, height: side)
      .foregroundStyle(isEnabled ? Theme.onInk : Theme.off)
      .background(isEnabled ? configuration.isPressed ? Theme.inkOver : Theme.ink : Theme.said, in: .rect(cornerRadius: Theme.control))
      .padding(6)
      .frame(maxHeight: .infinity)
      .contentShape(.rect)
      .onChange(of: configuration.isPressed) { if configuration.isPressed { onPress() } }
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

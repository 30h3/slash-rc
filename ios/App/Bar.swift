import SlashRCKit
import SwiftUI

extension View {
  /// The top of a screen. The system's own bar is out of the way: this one says in words whether the phone is connected, and is as high
  /// as its letters need.
  func bar(hasRule: Bool = true) -> some View { modifier(BarGround(hasRule: hasRule)) }
}

private struct BarGround: ViewModifier {
  let hasRule: Bool
  @Environment(\.verticalSizeClass) private var height

  func body(content: Content) -> some View {
    content
      .padding(.vertical, height == .compact ? 2 : 6)
      .frame(minHeight: height == .compact ? 50 : 60) // a phone held sideways has little of it
      .fixedSize(horizontal: false, vertical: true)
      .background(Theme.paper)
      .overlay(alignment: .bottom) { if hasRule { Rule().ignoresSafeArea(.container, edges: .horizontal) } }
      .dynamicTypeSize(...DynamicTypeSize.accessibility1) // larger than that, nothing fits beside anything else
  }
}

/// Whether the phone is connected to a computer.
struct Connection: View {
  let computer: Computer
  var name: String? // the computer's, where that isn't on the screen anyway
  var isCalm = false // it is connected another way
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let state = computer.status.state, isOff = [.down, .elsewhere, .refused, .unpaired].contains(state), isBad = isOff && !isCalm
    HStack(spacing: 6) {
      Dot(kind: state == .live ? .well : isOff ? .ring : .trying, color: isBad ? Theme.wrong : Theme.soft)
      Text(verbatim: state == .live && name?.isEmpty == false && !type.isAccessibilitySize ? "Connected to \(name!)" : computer.connection)
        .style(Theme.second, bold: isBad)
        .lineLimit(1)
    }
    .foregroundStyle(isBad ? Theme.wrong : state == .retry && !isCalm ? Theme.ink : Theme.soft)
    .accessibilityElement(children: .combine)
  }
}

/// Why a computer can't be reached, and what can be done about it. Calm where nothing is wrong: it only isn't connected right now.
struct Trouble: View {
  let computer: Computer
  var otherWay: Computer.Way? // that the session on screen can be reached
  @Environment(Phone.self) private var phone
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    if let trouble = otherWay.map({ "Your computer is connected \($0 == .home ? "on the home network" : "through slash-rc Cloud") now. Go back and open this session again." }) ?? phone.trouble(of: computer) {
      let front = phone.front(of: computer), way = front.live ? computer : front, isCalm = otherWay == nil && phone.isResting(computer)
      // Two buttons need the room below the words.
      let isBelow = type.isAccessibilitySize || (otherWay == nil && way.status.state == .refused)
      let layout = isBelow ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        let words = Text(verbatim: trouble).style(Theme.second).fixedSize(horizontal: false, vertical: true)
        Group { if isCalm { words } else { Label { words } icon: { Sign("exclamationmark.triangle", Theme.wrong) } } }
          .frame(maxWidth: .infinity, alignment: .leading)
        if otherWay == nil { Remedy(computer: way) }
      }
      .buttonStyle(.panel(style: Theme.second))
      .foregroundStyle(Theme.ink)
      .padding(.leading, Theme.side)
      .padding(.trailing, 12)
      .padding(.vertical, 8)
      .fixedSize(horizontal: false, vertical: true)
      .background(isCalm ? Theme.quiet : Theme.wrongGround)
      .overlay(alignment: .bottom) { Rule().ignoresSafeArea(.container, edges: .horizontal) }
    }
  }
}

/// What can be done about a computer that can't be reached.
struct Remedy: View {
  let computer: Computer
  var removes = true // or there is another button for that
  @Environment(Phone.self) private var phone
  @State private var asks = false

  var body: some View {
    switch computer.status.state {
    case .unpaired: if removes { Button("Remove") { Task { await phone.unpair(computer) } } }
    case .refused:
      HStack(spacing: 8) {
        Button("Try again") { phone.retry(computer) }
        if removes { Button("Remove") { asks = true } }
      }
      .alert("Remove this computer?", isPresented: $asks) {
        Button("Remove", role: .destructive) { Task { await phone.unpair(computer) } }
        Button("Cancel", role: .cancel) {}
      } message: { Text("This phone can't reach it again until you pair it with a new code.") }
      .onChange(of: phone.calls) { asks = false } // a notification was tapped, and what it is about lies under this
    case _ where computer.status.isBlocked: Button("Open Settings", action: openSettings)
    case .elsewhere: Button("Use it here", action: computer.retry)
    default: Button("Try now") { phone.retry(computer) }
    }
  }
}

/// The bar of a session: its name, what it is doing, and whether the phone is connected.
struct SessionBar: View {
  let conversation: Conversation
  let onBack: () -> Void
  let onMenu: () -> Void
  @Environment(\.room) private var room
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    HStack(spacing: 4) {
      SignButton("chevron.left", "Back to sessions", action: onBack)
      // The tool and the folder stand in what room is left, each whole or not at all. With large letters the connection goes below the name.
      ViewThatFits(in: .horizontal) {
        if room.width >= 35 { beside(tool, folder) }
        beside(tool)
        beside()
        VStack(alignment: .leading, spacing: 1) {
          title
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) { state.fixedSize(); Spacer(minLength: 8); connection }
            VStack(alignment: .leading, spacing: 1) { state; connection }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      SignButton("ellipsis", "Settings", action: onMenu)
    }
    .padding(.horizontal, 4)
    .bar()
  }

  private var tool: String { conversation.tool.app }
  private var folder: String { shortPath(conversation.session?.folder ?? "", 40).inPlace }

  private var title: some View {
    Text(verbatim: conversation.session?.title ?? "").style(Theme.name, bold: true).foregroundStyle(Theme.ink).lineLimit(1)
  }

  private func beside(_ more: String...) -> some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 1) {
        title.frame(minWidth: 0, idealWidth: 95 * Theme.scale(min(type, .accessibility1)), maxWidth: .infinity, alignment: .leading) // a long one gives way
        // Whole, since it fits: a stack gives each of them a half, and cuts what needs more.
        HStack(spacing: 0) {
          state
          Text(verbatim: more.map { " · \($0)" }.joined()).style(Theme.second).foregroundStyle(Theme.soft)
        }
        .fixedSize()
      }
      connection
    }
  }

  private var connection: some View { Connection(computer: conversation.computer).fixedSize() }

  private var state: some View {
    let state = conversation.session?.state ?? .offline
    return Text(verbatim: Words.state(state))
      .style(Theme.second, bold: state == .waiting)
      .foregroundStyle(state == .waiting ? Theme.callWords : Theme.soft)
  }
}

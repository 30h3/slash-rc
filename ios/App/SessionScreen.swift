import QuickLook
import SlashRCKit
import SwiftUI

/// One session: its name and state, the conversation, the request that is open, and the box to write in.
struct SessionScreen: View {
  /// It stays here while the screen slides away, although the phone has closed it by then.
  @State var conversation: Conversation
  /// Something lies over the app's screens.
  let isCovered: Bool
  let onMenu: () -> Void
  @Environment(Phone.self) private var phone
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var type
  @State private var opened: Set<String> = []
  @State private var sent = 0
  @State private var otherWay: Computer.Way?
  @State private var looking = Looking()
  @Namespace private var album

  var body: some View {
    GeometryReader { space in
      let room = Room(CGSize(width: space.size.width, height: space.size.height + space.safeAreaInsets.top), type)
      VStack(spacing: 0) {
        SessionBar(conversation: conversation, onBack: back, onMenu: onMenu)
        if !room.isTiny { Trouble(computer: conversation.computer, otherWay: otherWay).dynamicTypeSize(...DynamicTypeSize.accessibility1) } // the bar says it as well
        VStack(spacing: 0) {
          Talk(conversation: conversation, sent: sent, opened: $opened).frame(maxHeight: .infinity)
          Dock(conversation: conversation, isShown: phase == .active && !isCovered) { sent += 1 }.layoutPriority(1)
        }
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top) // no higher than there is room, whatever is in it
      }
      .environment(\.room, room)
      .environment(\.tall, space.size.height + space.safeAreaInsets.top + space.safeAreaInsets.bottom)
    }
    .background(Theme.paper)
    .environment(looking)
    .environment(\.album, album)
    .navigationDestination(item: $looking.open) { open in
      switch open {
      case .pictures(let all, let at, let place): Large(all, at: at, in: place, album: album, conversation: conversation)
      case .film(let file, let url): Film(file: file, url: url)
      case .text(let file, let url): TextPage(file: file, url: url)
      }
    }
    .quickLookPreview($looking.file)
    .fullScreenCover(item: $looking.page, onDismiss: { looking.pagesClosed += 1 }) { page in Browser(url: page.id) { looking.page = nil }.ignoresSafeArea() }
    .environment(\.openURL, OpenURLAction { url in
      guard url.isArtifact else { return .systemAction }
      looking.page = Looking.Page(id: url)
      return .handled
    })
    .background { Fingers { looking.touched = .now } }
    .onChange(of: conversation.draft) { looking.touched = .now } // the keyboard has a window of its own
    .onChange(of: phase) { looking.touched = .now }
    .onChange(of: phone.calls) { looking.close() } // a notification was tapped, and what it is about may be right behind it
    .toolbarVisibility(.hidden, for: .navigationBar)
    .accessibilityAction(.escape, back)
    .task(id: phone.otherWay) {
      if phone.otherWay != nil { try? await Task.sleep(for: .seconds(4)) } // a connection that is back by then is no reason to leave
      if !Task.isCancelled { otherWay = phone.otherWay }
    }
  }

  private func back() { phone.place = nil }
}

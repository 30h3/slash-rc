import SlashRCKit
import SwiftUI

/// The app: pairing until there is a computer, then the list of sessions, and one of them.
struct Home: View {
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.dynamicTypeSize) private var type
  @State private var settings: Opened?
  @State private var showsPairing = false

  /// Settings, at the top or where "Use it away from home" is for a computer.
  private struct Opened: Identifiable {
    let away: Computer?
    let id = 0
  }

  var body: some View {
    GeometryReader { space in
      if phone.computers.isEmpty { PairScreen(onClose: nil) } else {
        // By the conversation, not by its place: that is another one once it goes on over the other way to its computer, and the screen stays.
        NavigationStack(path: Binding { phone.conversation.map { [ObjectIdentifier($0)] } ?? [] } set: { if $0.isEmpty { phone.place = nil } }) {
          SessionList { settings = Opened(away: $0) }
            .background(SwipeBack())
            .toolbarVisibility(.hidden, for: .navigationBar)
            .navigationDestination(for: ObjectIdentifier.self) { one in
              if let conversation = phone.conversation {
                SessionScreen(conversation: conversation, isCovered: settings != nil || showsPairing) { settings = Opened(away: nil) }
                  .id(one) // a notice opens another session in place of this one
              }
            }
        }
        .environment(\.room, Room(CGSize(width: space.size.width, height: space.size.height + space.safeAreaInsets.top), type))
      }
    }
    .background(Theme.paper)
    // A notice lies over whatever is in front. A tap on one opens a session, and what lay over that goes.
    .overlay(alignment: .top) { if settings == nil, !showsPairing { Notices() } }
    .sheet(item: $settings) { Settings(away: $0.away) { settings = nil; showsPairing = true }.overlay(alignment: .top) { Notices() } }
    .sheet(isPresented: $showsPairing) { PairScreen { showsPairing = false }.overlay(alignment: .top) { Notices() } }
    // Another session, not the same one over the other way to its computer.
    .onChange(of: phone.place) { old, new in if let new, new.session != old?.session { (settings, showsPairing) = (nil, false) } }
    .onChange(of: phone.computers.isEmpty) { // the first is paired, or the last is gone, and the demo with it
      (settings, showsPairing) = (nil, false)
      if phone.computers.isEmpty { demo.wrappedValue = nil }
    }
    .onChange(of: phone.calls) { (settings, showsPairing) = (nil, false) } // a notification was tapped, and what it is about lies under these
    .onChange(of: settings == nil) { phone.showsRefusals = settings != nil }
    .tint(Theme.ink)
  }
}

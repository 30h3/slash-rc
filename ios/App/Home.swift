import SlashRCKit
import SwiftUI

/// The app: pairing until there is a computer, then the list of sessions, and one of them.
struct Home: View {
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.dynamicTypeSize) private var type
  @State private var showsSettings = false
  @State private var showsPairing = false

  var body: some View {
    GeometryReader { space in
      if phone.computers.isEmpty { PairScreen(onClose: nil) } else {
        NavigationStack(path: Binding { phone.place.map { [$0] } ?? [] } set: { phone.place = $0.last }) {
          SessionList { showsSettings = true }
            .background(SwipeBack())
            .toolbarVisibility(.hidden, for: .navigationBar)
            .navigationDestination(for: Place.self) { place in
              if let conversation = phone.conversation {
                SessionScreen(conversation: conversation, isCovered: showsSettings || showsPairing) { showsSettings = true }
                  .id(place) // a notice opens another session in place of this one
              }
            }
        }
        .environment(\.room, Room(CGSize(width: space.size.width, height: space.size.height + space.safeAreaInsets.top), type))
      }
    }
    .background(Theme.paper)
    // A notice lies over whatever is in front. A tap on one opens a session, and what lay over that goes.
    .overlay(alignment: .top) { if !showsSettings, !showsPairing { Notices() } }
    .sheet(isPresented: $showsSettings) { Settings { showsSettings = false; showsPairing = true }.overlay(alignment: .top) { Notices() } }
    .sheet(isPresented: $showsPairing) { PairScreen { showsPairing = false }.overlay(alignment: .top) { Notices() } }
    .onChange(of: phone.place) { if phone.place != nil { (showsSettings, showsPairing) = (false, false) } }
    .onChange(of: phone.computers.isEmpty) { // the first is paired, or the last is gone, and the demo with it
      (showsSettings, showsPairing) = (false, false)
      if phone.computers.isEmpty { demo.wrappedValue = nil }
    }
    .onChange(of: phone.calls) { (showsSettings, showsPairing) = (false, false) } // a notification was tapped, and what it is about lies under these
    .tint(Theme.ink)
  }
}

import SlashRCKit
import SwiftUI

/// The app: how to get in until there is a computer, then the sessions and what is connected, and one of the sessions.
struct Home: View {
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.dynamicTypeSize) private var type
  @State private var page: Opened?
  @State private var tab = Tab.sessions

  /// Somebody has let this phone in. It says to which computers it is getting, and only then shows them.
  private var isComing: Bool { if case .entering = phone.door?.state { page != .number && phone.door?.guest == nil } else { false } }

  var body: some View {
    GeometryReader { space in
      if phone.computers.isEmpty || isComing { PairScreen(onClose: nil) } else {
        // By the conversation, not by its place: that is another one once it goes on over the other way to its computer, and the screen stays.
        NavigationStack(path: Binding { phone.conversation.map { [ObjectIdentifier($0)] } ?? [] } set: { if $0.isEmpty { phone.place = nil } }) {
          Lists(tab: $tab)
            .background(SwipeBack())
            .toolbarVisibility(.hidden, for: .navigationBar)
            .navigationDestination(for: ObjectIdentifier.self) { one in
              if let conversation = phone.conversation {
                SessionScreen(conversation: conversation, isCovered: page != nil) { page = .settings }
                  .id(one) // a notice opens another session in place of this one
              }
            }
        }
        .environment(\.room, Room(CGSize(width: space.size.width, height: space.size.height + space.safeAreaInsets.top), type))
      }
    }
    .background(Theme.paper)
    // A notice lies over whatever is in front. A tap on one opens a session, and what lay over that goes.
    .overlay(alignment: .top) { if page == nil { Notices() } }
    .sheet(item: $page) { page in over(page).environment(\.show, Show(page: $page)) }
    .environment(\.show, Show(page: $page))
    // Another session, not the same one over the other way to its computer.
    .onChange(of: phone.place) { old, new in
      guard let new, new.session != old?.session else { return }
      (page, tab) = (nil, .sessions)
    }
    .onChange(of: phone.computers.isEmpty) { // the first is paired, or the last is gone, and the demo with it
      (page, tab) = (nil, .sessions)
      if phone.computers.isEmpty { demo.wrappedValue = nil }
    }
    .onChange(of: phone.calls) { page = nil } // a notification was tapped, and what it is about lies under this
    .onChange(of: phone.door?.state) { _, state in
      guard case .isIn(let got) = state else { return }
      announce(got.words.first + got.words.rest)
      (page, tab) = (nil, .sessions)
    }
    .onChange(of: page) { old, new in
      phone.showsRefusals = if case .computer = new { true } else { false }
      if isDoor(old), !isDoor(new), !isIn { phone.stopWaiting() } // nobody looks at the number any more
    }
    .tint(Theme.ink)
  }

  private func isDoor(_ page: Opened?) -> Bool { if case .wait = page { true } else { page == .number } }
  private var isIn: Bool { if case .isIn = phone.door?.state { true } else { false } }

  @ViewBuilder private func over(_ page: Opened) -> some View {
    switch page {
    case .settings: Settings()
    case .add: AddSheet()
    case .pair: PairScreen { self.page = nil }
    case .phone: AddPhone()
    case .number: Sheet(title: "Show a number") { Entering { self.page = nil } }.task { if phone.account?.person != nil { await phone.wantNumber() } }
    case .computer(let id, let isAway): if let computer = known(id) { ComputerSheet(computer: computer, isAway: isAway) }
    case .thing(let id, let one): if let computer = known(id) { ThingSheet(computer: computer, id: one) }
    case .share: if let conversation = phone.conversation { ShareSheet(conversation: conversation) }
    case .model: if let conversation = phone.conversation { ModelSheet(conversation: conversation) }
    case .rename:
      if let conversation = phone.conversation, let session = conversation.session {
        let place = Place(computer: conversation.computer.id, session: session.id)
        RenameSheet(title: "Rename session", now: session.title, says: "Only here, and for people who watch. Nothing changes in Claude Code.", tool: session.tool.app, hasOwn: session.given != nil) { await phone.rename(place, to: $0) }
      }
    case .renameComputer(let id):
      if let computer = known(id) { RenameSheet(title: "Rename computer", now: phone.name(of: computer), says: "All your phones see it.", hasOwn: true) { await phone.rename(computer, to: $0) } }
    case .name: if let account = phone.account { NameSheet(account: account) }
    case .ask: if let people = phone.account?.people { AskSheet(people: people) }
    case .person(let id): if let people = phone.account?.people, let one = people.connected.first(where: { $0.id == id }) { PersonSheet(people: people, one: one) }
    case .letGuest(let id): if let one = phone.account?.people.connected.first(where: { $0.id == id }) { LetGuest(one: one) }
    case .report(let name): ReportSheet(name: name)
    case .wait(let owner): WaitSheet(owner: owner)
    case .guest(let id, let one): if let computer = known(id), let guest = phone.connections(of: computer).guests.first(where: { $0.id == one }) { GuestSheet(computer: computer, guest: guest) }
    case .visited(let id): if let computer = known(id) { VisitedSheet(computer: computer) }
    case .own(let id): if let computer = known(id) { OwnSheet(computer: computer) }
    }
  }

  private func known(_ id: Computer.ID) -> Computer? { phone.computers.first { $0.id == id } }
}

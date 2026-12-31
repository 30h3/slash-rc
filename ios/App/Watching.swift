import SlashRCKit
import SwiftUI

/// The sessions that others share with this phone, below one's own.
struct SharedList: View {
  @Environment(Phone.self) private var phone

  var body: some View {
    let rows = phone.sharedRows
    ForEach(phone.visited) { computer in
      let its = rows.filter { $0.computer === computer }
      VStack(alignment: .leading, spacing: 0) {
        VisitedName(computer: computer).padding(.horizontal, Theme.side).padding(.top, 20).padding(.bottom, 8).overlay(alignment: .bottom) { Rule() }
        if computer.trouble != nil { Trouble(computer: computer) }
        SessionRows(rows: its)
        if its.isEmpty, computer.loaded { nothing(computer.owner ?? "") }
      }
    }
  }

  private func nothing(_ owner: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Nothing is shared with you right now").style(Theme.name, bold: true).foregroundStyle(Theme.ink)
      Text(verbatim: "When \(owner) shares a session, it shows up here.").style(Theme.body).foregroundStyle(Theme.soft)
    }
    .padding(.horizontal, Theme.side)
    .padding(.vertical, 24)
  }
}

/// "Shared by ada", and whether this phone is connected there.
struct VisitedName: View {
  let computer: Computer
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
    layout {
      Text(verbatim: "Shared by \(computer.owner ?? "")").style(Theme.body, bold: true).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
      Connection(computer: computer).layoutPriority(1)
    }
  }
}

/// Those whose computers this phone may look into, on the page of what is connected.
struct VisitedPart: View {
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    ForEach(phone.visited) { computer in
      let n = computer.sessions.count
      Button { show(.visited(computer.id)) } label: {
        HStack(spacing: 10) {
          VStack(alignment: .leading, spacing: 1) {
            VisitedName(computer: computer)
            Text(verbatim: n == 0 ? "You’re a guest there. Nothing is shared with you right now." : "You’re a guest there. You see \(n == 1 ? "1 session that is" : "\(n) sessions that are") shared with you.").style(Theme.second).foregroundStyle(Theme.soft)
          }
          Chevron()
        }
        .multilineTextAlignment(.leading)
        .padding(.horizontal, Theme.side)
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) { Rule() }
      }
      .buttonStyle(RowButton())
      if computer.trouble != nil { Trouble(computer: computer) }
    }
  }
}

/// The menu of a session that is somebody else's.
struct Watched: View {
  let conversation: Conversation

  var body: some View {
    if let shared = conversation.session?.shared {
      Facts([("Shared by", [shared.owner]), ("You see it", [shared.isAll ? "From the beginning" : "Since \(shared.since?.moment ?? "then")"])])
      ReportButton(name: shared.owner)
      Leave(computer: conversation.computer)
    }
  }
}

/// What there is to know about being somebody's guest, and the way out.
struct VisitedSheet: View {
  let computer: Computer

  var body: some View {
    Sheet(title: "Shared by \(computer.owner ?? "")") {
      Connection(computer: computer)
      if let trouble = computer.trouble { Say(verbatim: trouble, isLoud: true) }
      Say(verbatim: "You see the sessions that \(computer.owner ?? "") shares with you, and nothing else on their computer.")
      if let owner = computer.owner { ReportButton(name: owner) }
      Leave(computer: computer)
    }
  }
}

struct Leave: View {
  let computer: Computer
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var asks = false

  var body: some View {
    let owner = computer.owner ?? ""
    Button { asks = true } label: { Text(verbatim: "Stop watching what \(owner) shares") }
      .buttonStyle(.panel(.danger, isWide: true))
      .alert(Text(verbatim: "Stop watching what \(owner) shares?"), isPresented: $asks) {
        Button("Stop watching", role: .destructive) {
          show(nil)
          Task { await phone.unpair(computer) }
        }
        Button("Cancel", role: .cancel) {}
      } message: { Text(verbatim: "\(owner) has to let this phone in again before you see anything there, with a new number.") }
  }
}

/// The people who were let in at one's own computer.
struct GuestLines: View {
  let computer: Computer
  let connections: Connections
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    if !connections.guests.isEmpty {
      ForEach(connections.guests) { guest in
        Button { show(.guest(computer.id, guest.id)) } label: { Listed(name: guest.handle, says: guest.words(phone.shown(on: computer).map(\.session)), isMark: true) { Chevron() }.padding(.horizontal, Theme.side) }.buttonStyle(RowButton())
      }
    }
  }
}

/// Somebody who was let in: since when, what is shared with them, and the end of it.
struct GuestSheet: View {
  let computer: Computer
  let guest: Guest
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var busy: Set<String> = []
  @State private var problem: String?
  @State private var stops: Place?

  var body: some View {
    let connections = phone.connections(of: computer), all = phone.shown(on: computer)
    let shared = all.compactMap { one in one.session.watchers.first { $0.id == guest.id }.map { (one.way, one.session, $0) } }
    Sheet(title: guest.handle) {
      Facts([("Let in as a guest", [guest.created?.dayAndTime ?? ""]), ("Last here", [guest.isHere ? "now" : guest.lastSeen?.dayAndTime ?? ""])].filter { $0.1 != [""] } + (shared.isEmpty && guest.more == 0 ? [("Sees", ["Nothing right now"])] : []))
      Say("Guests can watch what you share with them, and make suggestions.")
      if !shared.isEmpty || guest.more > 0 {
        Part(Text(verbatim: "Shared with \(guest.handle)")) {
          VStack(alignment: .leading, spacing: 0) {
            Rule()
            ForEach(shared, id: \.1.id) { way, session, watcher in
              Listed(name: session.title, says: watcher.words) {
                Button("Stop") { stops = Place(computer: way.id, session: session.id) }.buttonStyle(.panel()).disabled(busy.contains(session.id) || !way.live)
                  .accessibilityLabel(Text(verbatim: "Stop sharing \(session.title) with \(guest.handle)"))
              }
            }
          }
          if guest.more > 0 { Say(verbatim: "\(guest.more) more that this phone doesn’t see.") }
        }
      }
      if let problem { Problem(problem) }
      ReportButton(name: guest.handle)
      Button { connections.question = connections.removes(guest) } label: { Text(verbatim: "Remove \(guest.handle) from \(phone.name(of: computer))") }.buttonStyle(.panel(.danger, isWide: true)).disabled(!connections.changes)
    }
    .modifier(Asking(connections: connections))
    .alert(Text(verbatim: "Stop sharing “\(all.first { $0.session.id == stops?.session }?.session.title ?? "")” with \(guest.handle)?"), isPresented: Binding { stops != nil } set: { if !$0 { stops = nil } }, presenting: stops) { place in
      Button("Stop", role: .destructive) { stop(place) }
      Button("Cancel", role: .cancel) {}
    } message: { _ in Text(verbatim: "\(guest.handle) doesn’t see it any more. The session goes on.") }
    .onChange(of: connections.guests.contains { $0.id == guest.id }) { _, isThere in if !isThere, connections.question == nil { show(nil) } }
  }

  private func stop(_ place: Place) {
    guard busy.insert(place.session).inserted else { return }
    problem = nil
    Task {
      problem = (await phone.unshare(place, with: guest.id)).problem
      busy.remove(place.session)
    }
  }
}

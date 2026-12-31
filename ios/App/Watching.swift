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
      Text("Nothing is shared with you right now.").style(Theme.name, bold: true).foregroundStyle(Theme.ink)
      Text(verbatim: "When \(owner) shares a session, it’s here.").style(Theme.body).foregroundStyle(Theme.soft)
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
            Text(verbatim: n == 0 ? "Nothing shared with you right now" : n == 1 ? "1 session shared with you" : "\(n) sessions shared with you").style(Theme.second).foregroundStyle(Theme.soft)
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

/// What there is to know about being somebody's guest, and the way out.
struct VisitedSheet: View {
  let computer: Computer

  var body: some View {
    Sheet(title: "Shared by \(computer.owner ?? "")") {
      Connection(computer: computer)
      if let trouble = computer.trouble { Say(verbatim: trouble, isLoud: true) }
      Say(verbatim: "You see the sessions that \(computer.owner ?? "") shares with you, and nothing else on their computer.")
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
    Button { asks = true } label: { Text(verbatim: "Leave \(owner)") }
      .buttonStyle(.panel(.danger, isWide: true))
      .alert(Text(verbatim: "Stop watching what \(owner) shares?"), isPresented: $asks) {
        Button("Leave", role: .destructive) {
          show(nil)
          Task { await phone.unpair(computer) }
        }
        Button("Cancel", role: .cancel) {}
      } message: { Text(verbatim: "Then \(owner) has to let you in again, with a number.") }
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
      Text("People who can watch").style(Theme.second, bold: true).foregroundStyle(Theme.ink).padding(.horizontal, Theme.side).padding(.top, 18).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
      ForEach(connections.guests) { guest in
        Button { show(.guest(computer.id, guest.id)) } label: { Listed(name: guest.handle, says: guest.words(phone.front(of: computer).sessions)) { Chevron() }.padding(.horizontal, Theme.side) }.buttonStyle(RowButton())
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

  var body: some View {
    let connections = phone.connections(of: computer), front = phone.front(of: computer)
    let shared = front.sessions.compactMap { s in s.watchers.first { $0.id == guest.id }.map { (s, $0) } }
    Sheet(title: guest.handle) {
      Say(verbatim: "Let in as a guest\(guest.created.map { " \($0.formatted(.dateTime.month(.wide).day()))" }.map { " on\($0)" } ?? ""). Guests can watch what you share with them, and make suggestions.", isLoud: true)
      Part(Text(verbatim: "Shared with \(guest.handle)")) {
        if shared.isEmpty, guest.more == 0 { Say(verbatim: "Nothing is shared with \(guest.handle).") } else {
          VStack(alignment: .leading, spacing: 0) {
            Rule()
            ForEach(shared, id: \.0.id) { session, watcher in
              Listed(name: session.title, says: watcher.isAll ? "everything" : watcher.since.map { "since \($0.brief)" }) {
                Button("Stop") { stop(Place(computer: front.id, session: session.id)) }.buttonStyle(.panel()).disabled(busy.contains(session.id) || !front.live)
                  .accessibilityLabel(Text(verbatim: "Stop sharing \(session.title) with \(guest.handle)"))
              }
            }
          }
          if guest.more > 0 { Say(verbatim: "\(guest.more) more that this phone doesn’t see.") }
        }
      }
      if let problem { Problem(problem) }
      Button { connections.question = connections.removes(guest) } label: { Text(verbatim: "Let \(guest.handle) in no more") }.buttonStyle(.panel(.danger, isWide: true)).disabled(!connections.changes)
    }
    .modifier(Asking(connections: connections))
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

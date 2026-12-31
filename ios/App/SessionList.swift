import SlashRCKit
import SwiftUI

enum Tab: String, CaseIterable { case sessions = "Sessions", connections = "Connections" }

/// The app's first page: the sessions that are shared with this phone, and beside them what is connected.
struct Lists: View {
  @Binding var tab: Tab
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    let machines = phone.machines, one = machines.count == 1 && tab == .sessions && phone.visited.isEmpty ? machines.first.map(phone.front) : nil
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Mark()
        Spacer(minLength: 0)
        if let one { Connection(computer: one, name: one.name, isCalm: phone.isResting(one)) }
        SignButton("ellipsis", "Settings") { show(.settings) }
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar(hasRule: false)
      Tabs(tab: $tab)
      if let one { Trouble(computer: one) }
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          News()
          if tab == .sessions { SessionList() } else { ConnectionsPage() }
        }
        .frame(maxWidth: Theme.widest)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 24)
      }
      .scrollBounceBehavior(.basedOnSize)
      .id(tab) // each begins at its top
    }
    .background(Theme.paper)
  }
}

private struct Tabs: View {
  @Binding var tab: Tab

  var body: some View {
    HStack(spacing: 24) {
      ForEach(Tab.allCases, id: \.self) { one in
        Button { tab = one } label: {
          Text(verbatim: one.rawValue)
            .style(Theme.body, bold: one == tab)
            .foregroundStyle(one == tab ? Theme.ink : Theme.soft)
            .frame(minHeight: Theme.hit)
            .overlay(alignment: .bottom) { if one == tab { Theme.ink.frame(height: 2) } }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(one == tab ? .isSelected : [])
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, Theme.side)
    .overlay(alignment: .bottom) { Rule().ignoresSafeArea(.container, edges: .horizontal) }
    .dynamicTypeSize(...DynamicTypeSize.accessibility1) // as the bar above it
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isTabBar)
  }
}

/// What somebody has to see once: how this phone got in, and phones that others have let in.
private struct News: View {
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    if case .isIn(let got) = phone.door?.state { line(got.words.first, got.words.rest, onKnown: phone.stopWaiting) }
    ForEach(phone.newcomers) { new in
      line(new.name, " \(new.says)") { phone.sees(new) } onLook: {
        phone.sees(new)
        show(.thing(new.computer, new.phone))
      }
    }
    ForEach(phone.arrivals) { new in
      let words = new.words(at: phone.computers.first { $0.id == new.computer }.map(phone.name) ?? "")
      line(words.first, words.rest) { phone.sees(new) }
    }
    if let account = phone.account { NameOffer(account: account) }
  }

  private func line(_ first: String, _ rest: String, onKnown: @escaping () -> Void, onLook: (() -> Void)? = nil) -> some View {
    HStack(alignment: .center, spacing: 4) {
      (Text(verbatim: first).bold() + Text(verbatim: rest)).style(Theme.second).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
      if let onLook { Button("Look", action: onLook).buttonStyle(.panel(style: Theme.second)) }
      SignButton("xmark", "OK", action: onKnown)
    }
    .padding(.leading, Theme.side)
    .padding(.trailing, 4)
    .padding(.vertical, 10)
    .background(Theme.quiet)
    .overlay(alignment: .bottom) { Rule() }
    .onAppear { announce(first + rest) }
  }
}

/// What needs somebody comes first, with what it asks.
private struct SessionList: View {
  @Environment(\.show) private var show
  @Environment(Phone.self) private var phone
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let machines = phone.machines, one = machines.count == 1 && phone.visited.isEmpty ? machines.first.map(phone.front) : nil
    // Not a lazy one: that goes on showing a session as it was when it moves up because it needs somebody.
    VStack(alignment: .leading, spacing: 0) {
      if let one { SessionRows(rows: phone.rows); Nothing(computer: one) } else { several }
      SharedList()
      if let offer = phone.offer {
        Button { show(.computer(offer.id, isAway: true)) } label: {
          let name = offer.title, isOnItsWay = phone.away(of: offer)?.state == .connecting
          Text(verbatim: isOnItsWay ? "Connecting \(name)…" : one == nil ? "Use \(name) away from home" : "Use it away from home")
        }
        .buttonStyle(.panel(.text, style: Theme.second))
        .padding(.horizontal, Theme.side - 8)
        .padding(.top, 12)
      }
    }
  }

  /// With several computers: what needs somebody from all of them, and then each with the rest of its sessions.
  @ViewBuilder private var several: some View {
    let all = phone.rows
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
    SessionRows(rows: all.filter(\.isWaiting), isNamed: machinesCount > 1)
    ForEach(phone.headings) { computer in
      let isSpare = phone.isSpare(computer)
      layout {
        ComputerName(computer: computer).frame(maxWidth: .infinity, alignment: .leading)
        Connection(computer: computer, isCalm: isSpare || phone.isResting(computer)).layoutPriority(1)
      }
      .padding(.horizontal, Theme.side)
      .padding(.top, 20)
      .padding(.bottom, 8)
      .overlay(alignment: .bottom) { Rule() }
      if !isSpare { Trouble(computer: computer) }
      SessionRows(rows: phone.rows(all, of: computer).filter { !$0.isWaiting })
      if !isSpare { Nothing(computer: computer) }
    }
  }

  private var machinesCount: Int { phone.machines.count }
}

/// Sessions, a row for each.
struct SessionRows: View {
  let rows: [Row]
  var isNamed = false // each says which computer it is on
  @Environment(Phone.self) private var phone

  var body: some View {
    ForEach(rows) { row in
      Button { phone.place = row.id } label: { SessionRow(row: row, computer: isNamed ? phone.name(of: row.computer) : nil) }
        .buttonStyle(RowButton(radius: row.isWaiting ? Theme.card : 0))
        .padding(row.isWaiting ? 12 : 0)
        .overlay(alignment: .bottom) { Rule() }
    }
  }
}

/// A heading: a computer's name, and what tells it from another one of that name.
struct ComputerName: View {
  let computer: Computer
  @Environment(Phone.self) private var phone

  var body: some View {
    let name = Text(verbatim: computer.title).style(Theme.body, bold: true).foregroundStyle(Theme.ink)
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 0) { name.lineLimit(1); mark(" · ").lineLimit(1) }
      VStack(alignment: .leading, spacing: 1) { name; mark() }
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private func mark(_ before: String = "") -> some View {
    if let mark = phone.mark(of: computer) { Text(verbatim: before + mark).style(Theme.second).foregroundStyle(Theme.soft) }
  }
}

extension Computer {
  var title: String { name.isEmpty ? "Computer" : name }
}

private struct SessionRow: View {
  let row: Row
  let computer: String?
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let session = row.session, isWaiting = row.isWaiting && session.shared == nil // nobody waits for a guest
    VStack(alignment: .leading, spacing: 10) {
      let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        VStack(alignment: .leading, spacing: 1) {
          Text(verbatim: session.title).style(Theme.name, bold: true).foregroundStyle(Theme.ink).lineLimit(2)
          let from = [computer?.apart, session.tool.app].compactMap(\.self).joined(separator: " · ")
          ViewThatFits(in: .horizontal) { // or the folder goes below, before it is torn apart
            if session.shared != nil { Text(verbatim: from) } else {
              if computer == nil { Text(verbatim: "\(from) · \(folder)") }
              Text(verbatim: "\(from)\n\(folder)")
            }
          }
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        HStack(spacing: 7) {
          if let sign { Dot(kind: sign) }
          Text(verbatim: words).style(Theme.second, bold: isWaiting).foregroundStyle(isWaiting ? Theme.callWords : Theme.soft)
        }
      }
      if session.shared == nil, let waits = row.waits {
        if !waits.text.isEmpty { Gist(text: waits.text, isCode: waits.isCode) } // a question that can't be shown has no words
        if waits.count > 1 { Text(verbatim: "and \(waits.count - 1) more").style(Theme.second).foregroundStyle(Theme.soft) }
      }
      if session.shared == nil, let first = suggested.first { Text(verbatim: suggested.count > 1 ? "\(suggested.count) suggestions wait" : "\(first.user) suggested something").style(Theme.second).foregroundStyle(Theme.soft) }
    }
    .multilineTextAlignment(.leading)
    .padding(.horizontal, isWaiting ? 14 : Theme.side)
    .padding(.top, isWaiting ? 12 : 14)
    .padding(.bottom, 14)
    .frame(minHeight: 72)
    .overlay { if isWaiting { RoundedRectangle(cornerRadius: Theme.card).strokeBorder(Theme.call, lineWidth: 2) } }
    .accessibilityElement(children: .combine)
  }

  private var suggested: [Suggestion] { row.computer.suggestions(for: row.session.id) }
  /// Somebody else is asked there.
  private var words: String { row.session.shared.map { shared in row.state == .waiting || row.state == .computer ? "Waiting for \(shared.owner)" : row.words } ?? row.words }
  private var folder: String { shortPath(row.session.folder, 30).inPlace }

  private var sign: Dot.Kind? {
    switch row.state {
    case .waiting, .computer: row.session.shared == nil ? .call : .ring
    case .working: .busy
    case .idle: .well
    case .offline: .ring
    case nil: nil
    }
  }
}

/// A request in two lines: on graphite if it is something that would run.
private struct Gist: View {
  let text: Exact
  let isCode: Bool

  var body: some View {
    if isCode {
      Command(text: text.short(60), style: Theme.second, most: 2)
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Theme.computer, in: .rect(cornerRadius: Theme.control))
        .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
    } else {
      ExactText(text: text, style: Theme.body, isProse: true).foregroundStyle(Theme.ink).lineLimit(2)
    }
  }
}

/// What the list says while it is empty.
private struct Nothing: View {
  let computer: Computer
  @Environment(Phone.self) private var phone

  var body: some View {
    if phone.isEmpty(computer) {
      VStack(alignment: .leading, spacing: 8) {
        if computer.loaded {
          Text("No sessions are shared").style(Theme.name, bold: true).foregroundStyle(Theme.ink)
          Text(computer.way != .cloud || computer.isFromHome ? "In a session on your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc**. It shows up here." : "In a session on your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc cloud**. It shows up here. Sessions shared only at home don't.")
          Text("In Codex, type a **$** in place of the slash.")
        } else if phone.trouble(of: computer) == nil {
          Text("Asking your computer which sessions are shared…")
        }
      }
      .style(Theme.body)
      .foregroundStyle(Theme.soft)
      .padding(.horizontal, Theme.side)
      .padding(.vertical, 32)
      .frame(maxWidth: 480, alignment: .leading)
    }
  }
}

struct Mark: View {
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    Image("Mark").resizable().scaledToFit().frame(width: 60 * min(Theme.scale(type), 1.6)).accessibilityLabel("slash-rc")
  }
}

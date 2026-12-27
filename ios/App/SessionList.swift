import SlashRCKit
import SwiftUI

/// The sessions that are shared with this phone. What needs somebody comes first, with what it asks.
struct SessionList: View {
  let onMenu: () -> Void
  @Environment(Phone.self) private var phone

  var body: some View {
    let one = phone.computers.count == 1 ? phone.computers.first : nil
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Mark()
        Spacer(minLength: 0)
        if let one { Connection(computer: one, name: one.name) }
        SignButton("ellipsis", "Settings", action: onMenu)
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      if let one { Trouble(computer: one) }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if let one { rows(one.sessions) ; Nothing(computer: one) } else { several }
        }
        .frame(maxWidth: Theme.widest)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 24)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Theme.paper)
  }

  /// With several computers: what needs somebody from all of them, and then each with the rest of its sessions.
  @ViewBuilder private var several: some View {
    let all = phone.computers.flatMap(\.sessions).filter { $0.state == .waiting }
    rows(all.sorted { $0.comes(before: $1) }, named: true)
    ForEach(phone.computers) { computer in
      let rest = computer.sessions.filter { $0.state != .waiting }
      HStack(spacing: 12) {
        Text(verbatim: computer.name.isEmpty ? "Computer" : computer.name)
          .style(Theme.body, bold: true)
          .foregroundStyle(Theme.ink)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        Connection(computer: computer)
      }
      .padding(.horizontal, Theme.side)
      .padding(.top, 20)
      .padding(.bottom, 8)
      .overlay(alignment: .bottom) { Rule() }
      Trouble(computer: computer)
      rows(rest)
      if computer.sessions.isEmpty { Nothing(computer: computer) }
    }
  }

  private func rows(_ sessions: [Session], named: Bool = false) -> some View {
    ForEach(sessions) { session in
      if let computer = phone.computers.first(where: { $0.sessions.contains { $0.id == session.id } }) {
        Button { phone.place = Place(computer: computer.id, session: session.id) } label: { SessionRow(session: session, computer: named ? computer.name : nil) }
          .buttonStyle(RowButton(radius: session.state == .waiting ? Theme.card : 0))
          .padding(session.state == .waiting ? 12 : 0)
          .overlay(alignment: .bottom) { Rule() }
      }
    }
  }
}

private struct SessionRow: View {
  let session: Session
  let computer: String?
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let isWaiting = session.state == .waiting
    VStack(alignment: .leading, spacing: 10) {
      let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        VStack(alignment: .leading, spacing: 1) {
          Text(verbatim: session.title).style(Theme.name, bold: true).foregroundStyle(Theme.ink)
          let from = [computer?.apart, session.tool.app].compactMap(\.self).joined(separator: " · ")
          Text(verbatim: "\(from)\(computer != nil || type.isAccessibilitySize ? "\n" : " · ")\(folder)")
            .style(Theme.second)
            .foregroundStyle(Theme.soft)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        HStack(spacing: 7) {
          Dot(kind: sign)
          Text(verbatim: Words.state(session.state)).style(Theme.second, bold: isWaiting).foregroundStyle(isWaiting ? Theme.callWords : Theme.soft)
        }
      }
      if let waits = session.waits {
        if !waits.text.isEmpty { Gist(text: waits.text, isCode: waits.isCode) } // a question that can't be shown has no words
        if waits.count > 1 { Text(verbatim: "and \(waits.count - 1) more").style(Theme.second).foregroundStyle(Theme.soft) }
      }
    }
    .multilineTextAlignment(.leading)
    .padding(.horizontal, isWaiting ? 14 : Theme.side)
    .padding(.top, isWaiting ? 12 : 14)
    .padding(.bottom, 14)
    .frame(minHeight: 72)
    .overlay { if isWaiting { RoundedRectangle(cornerRadius: Theme.card).strokeBorder(Theme.call, lineWidth: 2) } }
    .accessibilityElement(children: .combine)
  }

  private var folder: String { shortPath(session.folder, 30).inPlace }

  private var sign: Dot.Kind {
    switch session.state {
    case .waiting, .computer: .call
    case .working: .busy
    case .idle: .well
    case .offline: .ring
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

  var body: some View {
    if computer.sessions.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        if computer.loaded {
          Text("No sessions are shared").style(Theme.name, bold: true).foregroundStyle(Theme.ink)
          Text(computer.way == .home ? "In a session on your computer, type **/\u{2060}slash-rc**. It shows up here." : "In a session on your computer, type **/\u{2060}slash-rc cloud**. It shows up here. Sessions shared only at home don't.")
          Text("In Codex, type a **$** in place of the slash.")
        } else if computer.trouble == nil {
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

import SlashRCKit
import SwiftUI

/// The sessions that are shared with this phone. What needs somebody comes first, with what it asks.
struct SessionList: View {
  let onMenu: () -> Void
  @Environment(Phone.self) private var phone
  @Environment(\.dynamicTypeSize) private var type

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
        // Not a lazy one: that goes on showing a session as it was when it moves up because it needs somebody.
        VStack(alignment: .leading, spacing: 0) {
          if let one { rows(phone.rows) ; Nothing(computer: one) } else { several }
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
    let all = phone.rows
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
    rows(all.filter(\.isWaiting), named: true)
    ForEach(phone.headings) { computer in
      let isSpare = phone.isSpare(computer)
      layout {
        ComputerName(computer: computer).frame(maxWidth: .infinity, alignment: .leading)
        Connection(computer: computer, isCalm: isSpare).layoutPriority(1)
      }
      .padding(.horizontal, Theme.side)
      .padding(.top, 20)
      .padding(.bottom, 8)
      .overlay(alignment: .bottom) { Rule() }
      if !isSpare { Trouble(computer: computer) }
      rows(all.filter { $0.computer === computer && !$0.isWaiting })
      if !isSpare { Nothing(computer: computer) }
    }
  }

  private func rows(_ rows: [Row], named: Bool = false) -> some View {
    ForEach(rows) { row in
      Button { phone.place = row.id } label: { SessionRow(session: row.session, computer: named ? row.computer.name : nil) }
        .buttonStyle(RowButton(radius: row.isWaiting ? Theme.card : 0))
        .padding(row.isWaiting ? 12 : 0)
        .overlay(alignment: .bottom) { Rule() }
    }
  }
}

/// A heading: a computer's name, and which way this one leads to it if there are two of that name.
struct ComputerName: View {
  let computer: Computer
  @Environment(Phone.self) private var phone

  var body: some View {
    let name = Text(verbatim: computer.title).style(Theme.body, bold: true).foregroundStyle(Theme.ink)
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 0) { name.lineLimit(1); way(" · ") }
      VStack(alignment: .leading, spacing: 1) { name; way() }
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private func way(_ before: String = "") -> some View {
    if phone.hasTwin(computer) { Text(verbatim: before + computer.way.words).style(Theme.second).foregroundStyle(Theme.soft).lineLimit(1) }
  }
}

extension Computer {
  var title: String { name.isEmpty ? "Computer" : name }
}

extension Computer.Way {
  var words: String { self == .home ? "Home network" : "slash-rc Cloud" }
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
          Text(verbatim: session.title).style(Theme.name, bold: true).foregroundStyle(Theme.ink).lineLimit(2)
          let from = [computer?.apart, session.tool.app].compactMap(\.self).joined(separator: " · ")
          ViewThatFits(in: .horizontal) { // or the folder goes below, before it is torn apart
            if computer == nil { Text(verbatim: "\(from) · \(folder)") }
            Text(verbatim: "\(from)\n\(folder)")
          }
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
          Text(computer.way != .cloud ? "In a session on your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc**. It shows up here." : "In a session on your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc cloud**. It shows up here. Sessions shared only at home don't.")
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

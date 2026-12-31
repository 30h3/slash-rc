import SlashRCKit
import SwiftUI

/// What is connected, by computer: the phones and the chat apps, each with where it gets to. The web app has the same page, with the same words.
struct ConnectionsPage: View {
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.show) private var show

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(phone.machines) { Machine(computer: $0, connections: phone.connections(of: $0)) }
      VisitedPart()
      VStack(alignment: .leading, spacing: 32) {
        Button("Add a computer, a phone or a chat app") { if demo.wrappedValue == nil { show(.add) } else { demo.wrappedValue = nil } }.buttonStyle(.panel(isWide: true))
        if let account = phone.account {
          PeoplePart(account: account)
          AccountPart(account: account)
        }
      }
      .padding(.horizontal, Theme.side)
      .padding(.top, 32)
    }
  }
}

/// One computer, and a line for each phone and chat app there.
private struct Machine: View {
  let computer: Computer
  let connections: Connections
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let front = phone.front(of: computer), layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
    VStack(alignment: .leading, spacing: 0) {
      Button { show(.computer(computer.id, isAway: false)) } label: {
        HStack(spacing: 10) {
          layout {
            ComputerName(computer: computer).frame(maxWidth: .infinity, alignment: .leading)
            Connection(computer: front, isCalm: phone.isSpare(front) || phone.isResting(front)).layoutPriority(1)
          }
          Chevron()
        }
        .padding(.horizontal, Theme.side)
        .padding(.top, 18)
        .padding(.bottom, 10)
        .overlay(alignment: .bottom) { Rule() }
      }
      .buttonStyle(RowButton())
      if !phone.isSpare(front) { Trouble(computer: front) }
      Group {
        if let problem = connections.problem {
          Problem(problem)
          Button("Try again", action: connections.ask).buttonStyle(.panel())
        }
        if let note = connections.note { Say(verbatim: note) }
      }
      .padding(.horizontal, Theme.side)
      .padding(.top, 12)
      ForEach(connections.lines) { line in
        Button { show(.thing(computer.id, line.id)) } label: {
          HStack(spacing: 10) {
            Named(name: line.name, says: line.says).frame(maxWidth: .infinity, alignment: .leading)
            Chevron()
          }
          .padding(.horizontal, Theme.side)
          .padding(.vertical, 10)
          .frame(minHeight: 60)
          .overlay(alignment: .bottom) { Rule() }
        }
        .buttonStyle(RowButton())
      }
      GuestLines(computer: computer, connections: connections)
      if let others = connections.others { Say(verbatim: others).padding(.horizontal, Theme.side).padding(.top, 12) }
      if connections.isLimited {
        VStack(alignment: .leading, spacing: 10) {
          Say(verbatim: connections.why)
          Button(connections.manage) { show(.own(computer.id)) }.buttonStyle(.panel())
        }
        .padding(.horizontal, Theme.side)
        .padding(.vertical, 12)
      }
    }
    .task(id: connections.isLive) { await connections.follow() }
  }
}

/// A name, and a softer line about it.
private struct Named: View {
  let name: String, says: String
  var isBold = false

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(verbatim: name).style(Theme.body, bold: isBold).foregroundStyle(Theme.ink)
      Text(verbatim: says).style(Theme.second).foregroundStyle(Theme.soft)
    }
    .multilineTextAlignment(.leading)
    .fixedSize(horizontal: false, vertical: true)
    .accessibilityElement(children: .combine)
  }
}

struct Chevron: View {
  var body: some View { Image(systemName: "chevron.right").font(Theme.chevron).foregroundStyle(Theme.edge).accessibilityHidden(true) }
}

/// Lines with a button at the end of each, for what somebody can turn on or off there.
private struct Switches: View {
  let connections: Connections
  let lines: [Connections.Line]
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
    VStack(alignment: .leading, spacing: 0) {
      Rule()
      ForEach(lines) { line in
        layout {
          Named(name: line.name, says: line.says, isBold: true).frame(maxWidth: .infinity, alignment: .leading)
          if let does = line.does {
            Button { connections.ask(line) } label: { Text(verbatim: line.isBusy ? "\(does)ing…" : does) }.buttonStyle(.panel()).disabled(line.isBusy).accessibilityLabel(Text(verbatim: "\(does) \(line.name)"))
          }
        }
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) { Rule() }
      }
    }
  }
}

/// Asks before something ends or opens, and says what came of it. For as long as this is on the screen, the computer is asked how things stand.
struct Asking: ViewModifier {
  let connections: Connections
  @Environment(Phone.self) private var phone

  func body(content: Content) -> some View {
    VStack(alignment: .leading, spacing: 24) {
      if let outcome = connections.outcome {
        if outcome.isError { Problem("\(outcome.title). \(outcome.text)") } else { Text(verbatim: "\(outcome.title). \(outcome.text)").style(Theme.second).foregroundStyle(Theme.well).onAppear { announce(outcome.text) } }
      }
      content
    }
    .task(id: connections.isLive) { await connections.follow() }
    .onAppear { connections.places += 1 }
    .onDisappear { connections.places -= 1 }
    .modifier(Asks(connections: connections))
  }
}

/// The question itself.
struct Asks: ViewModifier {
  let connections: Connections
  @Environment(Phone.self) private var phone

  func body(content: Content) -> some View {
    let question = connections.question
    content
      .alert(question?.title ?? "", isPresented: Binding { connections.question != nil } set: { if !$0 { connections.question = nil } }, presenting: question) { question in
        Button(question.yes, role: question.isGrave ? .destructive : nil) { Task { await connections.does(question) } }
        Button("Cancel", role: .cancel) {}
      } message: { Text(verbatim: $0.text) }
      .onChange(of: phone.calls) { connections.question = nil } // a notification was tapped, and what it is about lies under this
  }
}

/// Where a session is open, and turning that on and off.
struct Places: View {
  let conversation: Conversation
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    let connections = phone.connections(of: conversation.computer), (lines, note) = connections.places(of: conversation.id)
    VStack(alignment: .leading, spacing: 12) {
      if !lines.isEmpty { Switches(connections: connections, lines: lines) }
      if let note { Say(verbatim: note) }
      if connections.isLimited { Button(connections.manage) { show(.own(connections.machine)) }.buttonStyle(.panel(isWide: true)) }
    }
    .modifier(Asking(connections: connections))
  }
}

/// A phone or a chat app: what there is to know, and its end.
struct ThingSheet: View {
  let computer: Computer
  let id: String
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var unpairs = false

  var body: some View {
    let connections = phone.connections(of: computer), thing = connections.thing(id)
    Sheet(title: thing?.title ?? "") {
      if let thing {
        VStack(alignment: .leading, spacing: 24) {
          Facts(thing.facts)
          if !thing.sessions.isEmpty { Part(Text("Sessions there")) { Switches(connections: connections, lines: thing.sessions) } }
          if thing.note != nil || thing.command != nil {
            VStack(alignment: .leading, spacing: 10) {
              if let note = thing.note { Say(verbatim: note) }
              if let command = thing.command { Typed(command) }
            }
          }
          if let ends = thing.ends {
            Button(ends.words) { if let question = ends.question { connections.question = question } else { unpairs = true } }.buttonStyle(.panel(.danger, isWide: true)).disabled(ends.isBusy)
          }
        }
        .modifier(Asking(connections: connections))
      }
    }
    .modifier(Unpairing(computer: computer, isAsked: $unpairs))
    .onChange(of: thing == nil) { if thing == nil, connections.question == nil { show(nil) } } // it has gone
  }
}

/// "Manage studio from this phone": the number that somebody types there.
struct OwnSheet: View {
  let computer: Computer
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    let connections = phone.connections(of: computer), (number, says, isError, again) = connections.owning
    Sheet(title: connections.manage) {
      Say(verbatim: connections.gives, isLoud: true)
      if let number {
        VStack(alignment: .leading, spacing: 10) {
          Say(verbatim: connections.typeThere, isLoud: true)
          Typed("/slash-rc confirm \(number)")
          Text("In Codex, type a **$** in place of the slash. Or in a terminal there:").style(Theme.second).foregroundStyle(Theme.soft)
          Text(verbatim: "~/.slash-rc/slash-rc confirm \(number)").style(Theme.second, mono: true).foregroundStyle(Theme.ink)
        }
        .onChange(of: number, initial: true) { announce("The number is \(number.spelled).") }
      }
      if isError { Problem(says) } else { Say(verbatim: says) }
      if let again { Button(again) { Task { await connections.number() } }.buttonStyle(.panel(isWide: true)) }
    }
    .staysAwake(number != nil)
    .task { await connections.number() }
    .task(id: connections.isLive) { await connections.follow() }
    .onChange(of: connections.own == nil) { if connections.own == nil { show(nil) } }
    .onDisappear(perform: connections.forgetNumber)
  }
}

/// "Add a connection": another phone, another computer, or a chat app.
struct AddSheet: View {
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    Sheet(title: "Add a connection") {
      if phone.account != nil {
        Part(Text("Another computer")) {
          Say("Is it in your account? Show a number here, and type it there.", isLoud: true)
          Button("Show a number") { show(.number) }.buttonStyle(.panel(isWide: true))
          Say("A new one: type **/\u{2060}slash\u{2060}-\u{2060}rc cloud** in a session there, and scan the code with this phone.", isLoud: true).padding(.top, 6)
          Button("Scan the code") { show(.pair) }.buttonStyle(.panel(isWide: true))
        }
        Part(Text("Another phone")) {
          Say("Sign in on it, then type here the number that it shows.", isLoud: true)
          Button("Add a phone") { show(.phone) }.buttonStyle(.panel(isWide: true))
          Folded("Without signing in on it") { Say("Type **/\u{2060}slash\u{2060}-\u{2060}rc cloud pair** in a session on your computer, then scan the QR code it shows with that phone's camera. Let in only a phone of your own.") }
        }
      } else {
        Part(Text("Another computer")) {
          Say("Type **/\u{2060}slash\u{2060}-\u{2060}rc pair** in a session there, and scan the code with this phone.", isLoud: true)
          Button("Scan the code") { show(.pair) }.buttonStyle(.panel(isWide: true))
        }
        Part(Text("Another phone")) {
          Say("Type **/\u{2060}slash\u{2060}-\u{2060}rc pair** in a session on your computer, then scan the QR code it shows with that phone's camera, on the same Wi-Fi.", isLoud: true)
        }
      }
      Part(Text("A chat app")) {
        Say("Type **/\u{2060}slash\u{2060}-\u{2060}rc slack** in a session on your computer, or teams, gchat, discord or telegram in its place. The first time it says how to set up a bot of your own.", isLoud: true)
      }
      Say("In Codex, type a **$** in place of the slash.")
    }
  }
}

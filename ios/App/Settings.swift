import SlashRCKit
import SwiftUI

/// The session on the screen, the computers this phone is paired with, and the app itself.
struct Settings: View {
  /// The computer whose "Use it away from home" somebody has asked for. They open there.
  let away: Computer?
  let onPair: () -> Void
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.dismiss) private var dismiss
  @State private var stops = false
  @State private var showsLicences = false

  var body: some View {
    VStack(spacing: 0) {
      DemoMark()
      HStack {
        Text("Settings").style(Theme.question, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
        Spacer()
        SignButton("xmark", "Close") { dismiss() }
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      ScrollViewReader { reader in
        ScrollView {
          VStack(alignment: .leading, spacing: 24) {
            if let conversation = phone.conversation, let session = conversation.session {
              Part(Text(verbatim: session.title)) {
                Facts([("Session", session.folder.isEmpty ? session.title : session.folder.inPlace), ("Runs in", session.tool.app)])
                Button("Stop sharing this session") { stops = true }.buttonStyle(.panel(isWide: true)).disabled(!conversation.computer.live)
              }
              .alert("Stop sharing this session?", isPresented: $stops) {
                Button("Stop sharing", role: .destructive) {
                  dismiss()
                  Task { await conversation.stopSharing() }
                }
                Button("Cancel", role: .cancel) {}
              } message: {
                Text(verbatim: "Every phone stops seeing it. \(session.tool.who) keeps working on the computer. Type \(session.tool.command) there to share it again.")
              }
            }
            ForEach(phone.machines) { ComputerPart(computer: $0, isAskedFor: $0 === away) }
            Button("Pair another computer") { if demo.wrappedValue == nil { onPair() } else { demo.wrappedValue = nil } }.buttonStyle(.panel(isWide: true))
            if let bell = phone.bell { BellPart(bell: bell) } else if demo.wrappedValue == nil {
              Part(Text("Notifications")) {
                Linked(before: "This app has none of its own. Your computer can send them through ntfy: ", name: "the README", address: "https://github.com/30h3/slash-rc#readme", after: " says how.")
              }
            }
            if let account = phone.account { AccountPart(account: account) }
            Part(Text("This app")) {
              Facts([("Version", Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")])
              Text("No ads, no analytics, and at home no account.").style(Theme.second).foregroundStyle(Theme.soft)
              ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { papers }
                VStack(alignment: .leading, spacing: 0) { papers }
              }
              .buttonStyle(.panel(.text, style: Theme.second))
              .padding(.leading, -8)
              if showsLicences {
                let pieces = Exact(licences).pieces(1500)
                ForEach(pieces.indices, id: \.self) { Text(verbatim: pieces[$0].plain).style(Theme.note).foregroundStyle(Theme.soft) }
              }
            }
          }
          .padding(.horizontal, Theme.side)
          .padding(.vertical, 20)
          .frame(maxWidth: 544, alignment: .leading)
          .frame(maxWidth: .infinity)
        }
        .onAppear { if let away { reader.scrollTo(AwayPart.id(away), anchor: .center) } }
      }
    }
    .background(Theme.panel)
  }

  @ViewBuilder private var papers: some View {
    Link("Privacy policy", destination: URL(string: "https://slash-rc.ai/privacy")!)
    Button(showsLicences ? "Hide the licences" : "Show the licences") { showsLicences.toggle() }
  }

  /// Of the typeface, and of what reads the plans.
  private var licences: String {
    let typeface = Bundle.main.url(forResource: "FONT-LICENSES", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) }
    return "\(typeface ?? "")\n\nMarked, which reads the plans\n\n\(Markdown.licence)"
  }
}

struct Part<Content: View>: View {
  let title: Text
  @ViewBuilder let content: Content

  init(_ title: Text, @ViewBuilder content: () -> Content) { (self.title, self.content) = (title, content()) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      title.style(Theme.body, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
      content
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Notifications while the app is closed: one switch for all computers.
private struct BellPart: View {
  let bell: Bell
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let isOn = bell.state == .on, layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
    Part(Text("Notifications")) {
      Group {
        Text(verbatim: bell.words)
        ForEach(bell.lines, id: \.self) { Text(verbatim: $0) }
      }
      .style(Theme.second)
      .foregroundStyle(Theme.ink)
      layout {
        if bell.state == .denied { Button("Open Settings", action: openNotificationSettings) } else {
          Button(isOn ? "Turn off" : bell.isBusy ? "Turning on…" : "Turn on") { if isOn { bell.turnOff() } else { Task { await bell.turnOn() } } }
            .accessibilityLabel(isOn ? "Turn off notifications" : "Turn on notifications")
            .disabled(bell.isBusy && !isOn)
          if isOn { Button(bell.isBusy ? "Sending…" : "Send a test") { Task { await bell.test() } }.disabled(bell.isBusy) }
        }
      }
      .buttonStyle(.panel(isWide: true))
      .fixedSize(horizontal: false, vertical: true)
      Linked(before: "\(bell.route) ", name: "Privacy policy", address: "https://slash-rc.ai/privacy")
    }
    .onChange(of: bell.state) { announce(bell.words) }
  }
}

/// Labels, and what is so.
private struct Facts: View {
  let facts: [(String, String)]
  @Environment(\.dynamicTypeSize) private var type

  init(_ facts: [(String, String)]) { self.facts = facts }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(facts, id: \.0) { label, fact in
        Pair(least: 140 * Theme.scale(type), gap: 16) {
          Text(verbatim: label).foregroundStyle(Theme.soft).frame(minWidth: type.isAccessibilitySize ? nil : 92 * Theme.scale(type), alignment: .leading)
          Text(verbatim: fact).foregroundStyle(Theme.ink)
        }
        .style(Theme.second)
        .accessibilityElement(children: .combine)
      }
    }
  }
}

/// "Use it away from home": what it is for, how it stands, and one button. If the computer is in no slash-rc account, the same button puts it into one.
private struct AwayPart: View {
  let computer: Computer
  let away: Phone.Away
  let isAskedFor: Bool
  @Environment(Phone.self) private var phone
  @State private var asks = false
  @AccessibilityFocusState private var isFound: Bool

  static func id(_ computer: Computer) -> String { "away \(computer.id)" }

  private var isOn: Bool { away.state == .on || away.state == .ending }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Away from home").style(Theme.second, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader).accessibilityFocused($isFound)
      Group {
        Text(verbatim: away.words)
        if let account = away.account { Text(verbatim: account) }
      }
      .style(Theme.second)
      .foregroundStyle(Theme.ink)
      if let problem = away.problem { Problem(problem) }
      if away.isFull, let account = phone.account { Link("Open your account's page", destination: account.page).buttonStyle(.panel(isWide: true)) }
      if !isOn || away.account != nil, !away.isUpToComputer { turnOn }
      if isOn {
        Button(label) { if away.isHome { turnOff() } else { asks = true } }
          .buttonStyle(.panel(isWide: true))
          .disabled(!away.isReady)
          .accessibilityLabel(away.state == .on ? "Turn off use away from home" : label)
      }
    }
    .id(Self.id(computer))
    .onChange(of: away.state) { if away.state == .connecting { announce(label) } else if away.problem == nil { announce(away.words) } }
    .task {
      guard isAskedFor else { return }
      try? await Task.sleep(for: .seconds(1)) // the system goes to the top first
      isFound = true
    }
    .alert("Turn it off while you're away?", isPresented: $asks) {
      Button("Turn off", role: .destructive, action: turnOff)
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(verbatim: "This iPhone can't reach \(computer.title) then until you're home again.")
    }
  }

  /// One tap, also for whoever has to sign in for it. If there are two ways to do that, one button for each.
  @ViewBuilder private var turnOn: some View {
    if away.signsIn, away.state != .connecting, let account = phone.account, account.ways.count > 1 {
      Ways(account: account, action: use).disabled(!away.isReady)
    } else {
      Button(away.state == .on ? "Connect it again" : label) { use(.github) }.buttonStyle(.panel(isWide: true)).disabled(!away.isReady)
    }
    if !isOn { Text("Goes through slash-rc Cloud, for every session you share. It's encrypted: the service can't read it.").style(Theme.note).foregroundStyle(Theme.soft) }
    if away.signsIn { Terms() }
  }

  private func use(_ way: Account.Way) { Task { await phone.useAway(computer, with: way) } }

  private var label: String {
    switch away.state {
    case .off: "Use it away from home"
    case .connecting: "Connecting \(computer.title)…"
    case .on: "Turn off"
    case .ending: "Turning off…"
    }
  }

  private func turnOff() { Task { await phone.stopAway(computer) } }
}

/// A computer: how it is reached, which phones it lets in, and the way out.
private struct ComputerPart: View {
  let computer: Computer
  let isAskedFor: Bool
  @Environment(Phone.self) private var phone
  @State private var phones: [Computer.Paired] = []
  @State private var asks = false

  var body: some View {
    let way = phone.front(of: computer) // of two that belong together, the one that counts now
    VStack(alignment: .leading, spacing: 10) {
      ComputerName(computer: computer)
      Connection(computer: way, isCalm: phone.isSpare(way) || phone.isResting(way))
      if let trouble = phone.trouble(of: way) {
        Text(verbatim: trouble).style(Theme.second).foregroundStyle(Theme.ink)
        Remedy(computer: way, removes: false).buttonStyle(.panel(style: Theme.second)) // for that there is the last button
      }
      Facts([
        ("Paired as", computer.pairedAs.isEmpty ? "—" : computer.pairedAs),
        ("Paired on", computer.since?.formatted(date: .numeric, time: .omitted) ?? "—"),
        ("Connection", connection(way)),
      ] + (computer.way == .demo ? [] : [(way.way == .home ? "Address" : "Relay", way.address)]) + [
        ("Version", way.version.isEmpty ? "—" : way.version),
      ])
      if let away = phone.away(of: computer) { AwayPart(computer: computer, away: away, isAskedFor: isAskedFor).padding(.top, 8).padding(.bottom, 14) } // well apart from the way out
      if phones.count > 1 {
        Text("Paired phones").style(Theme.second, bold: true).foregroundStyle(Theme.ink).padding(.top, 4)
        ForEach(phones) { phone in
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: phone.isThis ? "\(phone.name) (this one)" : phone.name).style(Theme.second).foregroundStyle(Theme.ink)
            Text(verbatim: phone.lastSeen.map { "last here \($0.formatted(date: .numeric, time: .shortened))" } ?? "never connected").style(Theme.note).foregroundStyle(Theme.soft)
          }
          .accessibilityElement(children: .combine)
        }
        Text("Lost one? In a terminal on the computer: `~/.slash-rc/slash-rc devices`, then `~/.slash-rc/slash-rc unpair` and its id.")
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
      }
      Button { asks = true } label: {
        let mark = phone.mark(of: computer).map { $0 == Computer.Way.home.words ? "home network" : $0 }
        Text(verbatim: phone.machines.count > 1 ? "Unpair from \(computer.title)\(mark.map { " (\($0))" } ?? "")" : "Unpair this phone")
      }
      .buttonStyle(.panel(.danger, isWide: true))
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: computer.live) { phones = computer.live ? await computer.phones() : [] }
    .alert("Unpair this phone?", isPresented: $asks) {
      Button("Unpair", role: .destructive) { Task { await phone.unpair(computer) } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(verbatim: meaning)
    }
  }

  private func connection(_ way: Computer) -> String {
    switch way.way {
    case .home: "Home network, encrypted"
    case .cloud: "Through slash-rc Cloud, encrypted end to end"
    case .demo: "None: this computer is made up"
    }
  }

  /// Of unpairing.
  private var meaning: String {
    guard phone.hasOtherWay(computer) else { return "It won't see or control your sessions until you pair it again with a new code." }
    let (this, other) = computer.way == .home ? ("on the home network", "through slash-rc Cloud") : ("through slash-rc Cloud", "on the home network")
    return "It won't reach \(computer.title) \(this) until you pair it again with a new code. It still does \(other)."
  }
}

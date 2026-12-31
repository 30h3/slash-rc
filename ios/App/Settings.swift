import SlashRCKit
import SwiftUI

/// Where the session on the screen is open, and the app itself.
struct Settings: View {
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.show) private var show
  @State private var stops = false
  @State private var showsLicences = false

  var body: some View {
    let conversation = phone.conversation, session = conversation?.session
    Sheet(title: session == nil ? "Settings" : "This session") {
      if let conversation, session != nil, !conversation.isGuest { Choices(conversation: conversation) }
      if let conversation, session != nil, conversation.isGuest { Watched(conversation: conversation) } else if let conversation, let session {
        let stopping = phone.connections(of: conversation.computer).stopping(session, on: conversation.computer)
        VStack(alignment: .leading, spacing: 12) {
          Text("Where it is open").style(Theme.body, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
          Places(conversation: conversation)
          Button { stops = true } label: { Text(verbatim: stopping.button) }.buttonStyle(.panel(isWide: true)).disabled(!conversation.computer.live)
          Say(verbatim: "\(session.tool.who) keeps working on the computer.")
        }
        .alert(Text(verbatim: stopping.title), isPresented: $stops) {
          Button("Stop sharing", role: .destructive) {
            show(nil)
            Task { await conversation.stopSharing() }
          }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text(verbatim: stopping.text)
        }
        Part(Text(verbatim: session.title)) {
          Facts([("Computer", [phone.name(of: conversation.computer)]), ("Session", [session.folder.isEmpty ? session.title : session.folder.inPlace]), ("Runs in", [session.tool.app])])
        }
      }
      if let bell = phone.bell { BellPart(bell: bell) } else if demo.wrappedValue == nil {
        Part(Text("Notifications")) {
          Linked(before: "This app has none of its own. Your computer can send them through ntfy: ", name: "the README", address: "https://github.com/30h3/slash-rc#readme", after: " says how.")
        }
      }
      Part(Text("This app")) {
        Facts([("Version", [Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""])])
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

/// Another name and another model, for the session on the screen.
private struct Choices: View {
  let conversation: Conversation
  @Environment(\.show) private var show
  @State private var isAsking = true

  var body: some View {
    let last = conversation.orders.last { $0.what == .model && $0.isUnderway }, model = conversation.menu?.model ?? ""
    if conversation.computer.takesNames {
      VStack(alignment: .leading, spacing: 0) {
        Rule()
        Button { show(.rename) } label: { Listed(name: "Rename session", says: conversation.session?.title, isMark: true) { Chevron() } }.buttonStyle(RowButton())
        if conversation.session?.orders == .ok {
          Button { show(.model) } label: { Listed(name: "Model", says: last?.words ?? (model.isEmpty ? isAsking ? "Asking…" : nil : SessionMenu.title(model)), isMark: true) { Chevron() } }.buttonStyle(RowButton())
        } else if let why = conversation.noOrders { Say(verbatim: why).padding(.top, 10) }
      }
      .task {
        if conversation.session?.orders == .ok { await conversation.loadMenu() }
        isAsking = false
      }
    }
  }
}

/// What not everybody needs, behind a line that opens it.
struct Folded<Content: View>: View {
  let title: LocalizedStringKey
  @ViewBuilder let content: Content
  @Environment(\.accessibilityReduceMotion) private var isCalm
  @State private var isOpen = false

  init(_ title: LocalizedStringKey, @ViewBuilder content: () -> Content) { (self.title, self.content) = (title, content()) }

  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      Button { withAnimation(isCalm ? nil : .easeOut(duration: 0.18)) { isOpen.toggle() } } label: {
        HStack(spacing: 10) {
          Text(title).style(Theme.second).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading)
          Chevron().rotationEffect(.degrees(isOpen ? 90 : 0))
        }
        .frame(minHeight: 44)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityValue(isOpen ? "Open" : "Closed")
      if isOpen { content }
    }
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

/// Labels, and what is so, with a line for each if that is several things.
struct Facts: View {
  let facts: [(String, [String])]
  @Environment(\.dynamicTypeSize) private var type

  init(_ facts: [(String, [String])]) { self.facts = facts }

  private var column: CGFloat { facts.contains { $0.0.count > 12 } ? 108 : 92 } // so that every line begins at the same place

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(facts, id: \.0) { label, fact in
        Pair(least: 140 * Theme.scale(type), gap: 16) {
          Text(verbatim: label).foregroundStyle(Theme.soft).frame(minWidth: type.isAccessibilitySize ? nil : column * Theme.scale(type), alignment: .leading)
          Text(verbatim: fact.joined(separator: "\n")).foregroundStyle(Theme.ink)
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

/// A computer: how it is reached, its use away from home, and the way out.
struct ComputerSheet: View {
  let computer: Computer
  let isAway: Bool
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var asks = false

  var body: some View {
    let way = phone.front(of: computer) // of two that belong together, the one that counts now
    Sheet(title: phone.name(of: computer).isEmpty ? computer.title : phone.name(of: computer)) {
      VStack(alignment: .leading, spacing: 10) {
        Connection(computer: way, isCalm: phone.isSpare(way) || phone.isResting(way))
        if let trouble = phone.trouble(of: way) {
          Text(verbatim: trouble).style(Theme.second).foregroundStyle(Theme.ink)
          Remedy(computer: way, removes: false).buttonStyle(.panel(style: Theme.second)) // for that there is the last button
        }
        Facts([
          ("Paired as", [computer.pairedAs.isEmpty ? "—" : computer.pairedAs]),
          ("Paired on", [computer.since?.formatted(date: .numeric, time: .omitted) ?? "—"]),
          ("Connection", [connection(way)]),
        ] + (computer.way == .demo ? [] : [(way.way == .home ? "Address" : "Relay", [way.address])]) + [
          ("Version", [way.version.isEmpty ? "—" : way.version]),
        ])
      }
      if way.takesNames, way.live { Button("Rename computer") { show(.renameComputer(computer.id)) }.buttonStyle(.panel(isWide: true)) }
      if let away = phone.away(of: computer) { AwayPart(computer: computer, away: away, isAskedFor: isAway) }
      Button("Unpair this phone") { asks = true }.buttonStyle(.panel(.danger, isWide: true)).padding(.top, 8) // well apart
    }
    .modifier(Unpairing(computer: computer, isAsked: $asks))
  }

  private func connection(_ way: Computer) -> String {
    switch way.way {
    case .home: "Home network, encrypted"
    case .cloud: "Through slash-rc Cloud, encrypted end to end"
    case .demo: "None: this computer is made up"
    }
  }
}

/// The question before this phone is unpaired.
struct Unpairing: ViewModifier {
  let computer: Computer
  @Binding var isAsked: Bool
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  func body(content: Content) -> some View {
    content.alert(title, isPresented: $isAsked) {
      Button("Unpair", role: .destructive) {
        show(nil)
        Task { await phone.unpair(computer) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { Text(verbatim: "\(meaning) \(phone.connections(of: computer).closing)".trimmingCharacters(in: .whitespaces)) }
  }

  private var title: String { phone.machines.count > 1 ? "Unpair this phone from \(phone.name(of: computer).cut(40))?" : "Unpair this phone?" }
  private var meaning: String {
    guard phone.hasOtherWay(computer) else { return "It won't see or control \(phone.machines.count > 1 ? "the sessions there" : "your sessions") until you pair it again with a new code." }
    let (this, other) = computer.way == .home ? ("on the home network", "through slash-rc Cloud") : ("through slash-rc Cloud", "on the home network")
    return "It won't reach \(computer.title) \(this) until you pair it again with a new code. It still does \(other)."
  }
}

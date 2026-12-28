import SlashRCKit
import SwiftUI

/// The session on the screen, the computers this phone is paired with, and the app itself.
struct Settings: View {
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
          ForEach(phone.computers) { ComputerPart(computer: $0) }
          Button("Pair another computer") { if demo.wrappedValue == nil { onPair() } else { demo.wrappedValue = nil } }.buttonStyle(.panel(isWide: true))
          if let bell = phone.bell { BellPart(bell: bell) } else if demo.wrappedValue == nil {
            Part(Text("Notifications")) {
              Linked(before: "This app has none of its own. Your computer can send them through ntfy: ", name: "the README", address: "https://github.com/30h3/slash-rc#readme", after: " says how.")
            }
          }
          Part(Text("This app")) {
            Facts([("Version", Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")])
            Text("No accounts, no ads, no analytics.").style(Theme.second).foregroundStyle(Theme.soft)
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

private struct Part<Content: View>: View {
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

/// A computer: how it is reached, which phones it lets in, and the way out.
private struct ComputerPart: View {
  let computer: Computer
  @Environment(Phone.self) private var phone
  @State private var phones: [Computer.Paired] = []
  @State private var asks = false

  var body: some View {
    let isHome = computer.way == .home
    VStack(alignment: .leading, spacing: 10) {
      ComputerName(computer: computer)
      Connection(computer: computer, isCalm: phone.isSpare(computer))
      if let trouble = computer.trouble {
        Text(verbatim: trouble).style(Theme.second).foregroundStyle(Theme.ink)
        Remedy(computer: computer, removes: false).buttonStyle(.panel(style: Theme.second)) // for that there is the last button
      }
      Facts([
        ("Paired as", computer.pairedAs.isEmpty ? "—" : computer.pairedAs),
        ("Paired on", computer.since?.formatted(date: .numeric, time: .omitted) ?? "—"),
        ("Connection", connection),
      ] + (computer.way == .demo ? [] : [(isHome ? "Address" : "Relay", computer.address)]) + [
        ("Version", computer.version.isEmpty ? "—" : computer.version),
      ])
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
        Text(verbatim: phone.computers.count > 1 ? "Unpair from \(computer.title)\(mark.map { " (\($0))" } ?? "")" : "Unpair this phone")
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

  private var connection: String {
    switch computer.way {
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

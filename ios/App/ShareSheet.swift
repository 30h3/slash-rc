import SlashRCKit
import SwiftUI

/// A line about somebody or something, with what can be done about it at its end, or below it if the letters are large.
struct Listed<End: View>: View {
  let name: String
  var says: String?
  var isBold = false
  @ViewBuilder let end: End
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
    layout {
      VStack(alignment: .leading, spacing: 1) {
        Text(verbatim: name).style(Theme.body, bold: isBold).foregroundStyle(Theme.ink)
        if let says { Text(verbatim: says).style(Theme.second).foregroundStyle(Theme.soft) }
      }
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      end
    }
    .padding(.vertical, 10)
    .frame(minHeight: 60)
    .overlay(alignment: .bottom) { Rule() }
  }
}

/// A link to something rarer, in the look of a link.
struct LinkButton: View {
  let words: LocalizedStringKey
  let action: () -> Void
  init(_ words: LocalizedStringKey, action: @escaping () -> Void) { (self.words, self.action) = (words, action) }

  var body: some View {
    Button(action: action) { Text(words).style(Theme.second, bold: true).foregroundStyle(Theme.callWords).frame(minHeight: Theme.hit).contentShape(.rect) }.buttonStyle(RowButton(radius: Theme.control))
  }
}

/// Who may watch a session. Nobody sees anything before a tap on "Share", and from then on they see what comes next, or everything.
struct ShareSheet: View {
  let conversation: Conversation
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @Environment(\.demo) private var demo
  @State private var everything = false
  @State private var busy: Set<String> = []
  @State private var problem: String?
  @State private var naming: Naming?
  @State private var name = ""
  @State private var goesUnnamed = false // they have been asked once

  /// What a name is being asked for: only for the session, or before somebody gets to see it.
  private struct Naming: Equatable { var first: Phone.Candidate? }

  private var place: Place { Place(computer: conversation.computer.id, session: conversation.id) }

  var body: some View {
    let all = phone.candidates(for: place), session = conversation.session
    Sheet(title: "Share this session") {
      Say("They can watch and make suggestions. Nothing they suggest is sent until you say so.")
      if !conversation.computer.takesGuests {
        Say("Sharing goes through slash-rc Cloud. Type **/\u{2060}slash\u{2060}-\u{2060}rc cloud** on your computer.", isLoud: true)
      } else {
        if let session, session.given == nil, !everything {
          VStack(alignment: .leading, spacing: 10) {
            Say(verbatim: "They see this session as “\(session.unnamed)”.")
            Button("Give it a name") { ask(Naming()) }.buttonStyle(.panel(style: Theme.second))
          }
        }
        VStack(alignment: .leading, spacing: 0) {
          Rule()
          Toggle(isOn: $everything) {
            VStack(alignment: .leading, spacing: 1) {
              Text("Include everything so far").style(Theme.body).foregroundStyle(Theme.ink)
              Text(everything ? "On: they see the conversation from its beginning." : "Off: they see only what comes next.").style(Theme.second).foregroundStyle(Theme.soft)
            }
          }
          .tint(Theme.ink)
          .padding(.vertical, 12)
          .overlay(alignment: .bottom) { Rule() }
          ForEach(all) { row($0) }
          if all.isEmpty { Say("Nobody to share with yet.").padding(.vertical, 16) }
        }
        if let problem { Problem(problem) }
        if demo.wrappedValue == nil { account }
      }
    }
    .task {
      await phone.account?.people.look()
      await phone.connections(of: conversation.computer).follow()
    }
    .alert(Text(verbatim: naming?.first == nil ? "Give it a name" : "Give it a name first?"), isPresented: Binding { naming != nil } set: { if !$0 { naming = nil } }, presenting: naming) { asked in
      TextField("Name", text: $name)
      Button(asked.first == nil ? "Save" : "Save and share") { Task { await save(asked.first) } }
      if let first = asked.first {
        Button("Share without a name") {
          goesUnnamed = true
          Task { await share(first) }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { asked in
      Text(verbatim: "Without one, \(asked.first.map { "\($0.handle) sees" } ?? "they see") “\(conversation.session?.unnamed ?? "")”.")
    }
    .onChange(of: conversation.session == nil) { if conversation.session == nil, !conversation.isClearing { show(nil) } }
  }

  @ViewBuilder private func row(_ one: Phone.Candidate) -> some View {
    let isBusy = busy.contains(one.id)
    Listed(name: one.handle, says: one.watches?.words ?? (one.isIn ? nil : "Not let in on this computer yet")) {
      if let watches = one.watches {
        // With the switch the other way it can begin anew for them.
        if everything, !watches.isAll {
          Button(isBusy ? "Sharing…" : "Share all") { act(one) { await share(one) } }.buttonStyle(.panel()).disabled(isBusy)
            .accessibilityLabel(Text(verbatim: "Share everything with \(one.handle)"))
        }
        Button("Stop") { act(one) { await stop(one) } }.buttonStyle(.panel()).disabled(isBusy)
          .accessibilityLabel(Text(verbatim: "Stop sharing with \(one.handle)"))
      } else if one.isIn {
        Button(isBusy ? "Sharing…" : "Share") {
          if conversation.session?.given == nil, !everything, !goesUnnamed { ask(Naming(first: one)) } else { act(one) { await share(one) } }
        }
        .buttonStyle(.panel(.main))
        .disabled(isBusy || !conversation.computer.live)
        .accessibilityLabel(Text(verbatim: "Share with \(one.handle)"))
      } else {
        Button("Let in") { show(.letGuest(one.id)) }.buttonStyle(.panel())
          .accessibilityLabel(Text(verbatim: "Let in \(one.handle)"))
      }
    }
  }

  @ViewBuilder private var account: some View {
    if let account = phone.account {
      if let person = account.person {
        if person.handle == nil {
          Say("To share a session, you need a user name.", isLoud: true)
          Button("Pick a user name") { show(.name) }.buttonStyle(.panel(isWide: true))
        } else { LinkButton("Add someone by user name") { show(.ask) } }
      } else {
        Say("To share a session, sign in to slash-rc Cloud.", isLoud: true)
        if let problem = account.problem { Problem(problem) }
        Ways(account: account) { way in Task { await account.signIn(with: way); await account.people.look() } }
        Terms()
      }
    }
  }

  private func ask(_ what: Naming) { (name, problem, naming) = ("", nil, what) }

  private func act(_ one: Phone.Candidate, _ what: @escaping () async -> Void) {
    guard busy.insert(one.id).inserted else { return }
    problem = nil
    Task {
      await what()
      busy.remove(one.id)
    }
  }

  private func share(_ one: Phone.Candidate) async {
    let said = await phone.share(place, with: one.id, everything: everything)
    problem = said.problem
    if problem == nil { announce("\(one.handle) can watch now.") }
  }

  private func stop(_ one: Phone.Candidate) async {
    problem = (await phone.unshare(place, with: one.id)).problem
    if problem == nil { announce("\(one.handle) can’t watch any more.") }
  }

  private func save(_ first: Phone.Candidate?) async {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { return }
    problem = (await phone.rename(place, to: name)).problem
    if problem == nil, let first { act(first) { await share(first) } }
  }
}

/// Another name for a session or a computer.
struct RenameSheet: View {
  let title: String
  let now: String
  let says: String
  var tool = "Claude Code"
  let hasOwn: Bool // it isn't the one that its tool, or the computer itself, has for it
  let rename: (String) async -> Reply
  @Environment(\.show) private var show
  @State private var name = ""
  @State private var problem: String?
  @State private var isBusy = false
  @FocusState private var isTyping: Bool

  var body: some View {
    Sheet(title: title) {
      VStack(alignment: .leading, spacing: 10) {
        TextField("Name", text: $name).focused($isTyping).field(isFocused: isTyping).submitLabel(.done).onSubmit { save(name) }.accessibilityLabel("Name")
        Say(verbatim: says.replacingOccurrences(of: "Claude Code", with: tool))
        if let problem = name.count > 60 ? "A name can have up to 60 characters." : problem { Problem(problem) }
        HStack(spacing: 8) {
          Button("Cancel") { show(nil) }.buttonStyle(.panel(isWide: true))
          Button(isBusy ? "Saving…" : "Save") { save(name) }.buttonStyle(.panel(.main, isWide: true)).disabled(isBusy || trimmed.isEmpty || name.count > 60)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 4)
        if hasOwn { LinkButton("Use its own name again") { save("") }.disabled(isBusy) }
      }
    }
    .onAppear { (name, isTyping) = (now, true) }
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func save(_ new: String) {
    guard !isBusy, new.isEmpty || (!trimmed.isEmpty && name.count <= 60) else { return }
    isBusy = true
    Task {
      let said = await rename(new.isEmpty ? "" : trimmed)
      (isBusy, problem) = (false, said.problem)
      if problem == nil { show(nil) }
    }
  }
}

/// The models that a session can go on with.
struct ModelSheet: View {
  let conversation: Conversation
  @State private var problem: String?
  @State private var isBusy = false

  var body: some View {
    let menu = conversation.menu, last = conversation.orders.last { $0.what == .model }
    Sheet(title: "Model") {
      if let menu {
        if menu.models.isEmpty { Say("Which model is used here is set by your organization.", isLoud: true) } else {
          VStack(alignment: .leading, spacing: 0) {
            Rule()
            ForEach(menu.models, id: \.self) { name in
              let isUsed = menu.isUsed(name)
              Button { use(name) } label: {
                Listed(name: SessionMenu.title(name), says: isUsed ? "In use now" : nil) { if isUsed { Sign("checkmark").fontWeight(.semibold) } }
              }
              .buttonStyle(RowButton())
              .disabled(isBusy || last?.isUnderway == true || isUsed)
              .accessibilityAddTraits(isUsed ? .isSelected : [])
            }
          }
          if let last, last.isUnderway || last.at > opened { Text(verbatim: last.words).style(Theme.second).foregroundStyle(last.isBad ? Theme.wrong : Theme.ink).onChange(of: last.words, initial: true) { announce(last.words) } }
          if conversation.session?.state == .working { Say("It switches as soon as Claude Code has a moment.") }
          Say(verbatim: SessionMenu.alsoDefault)
        }
      } else if problem == nil { Say("Asking your computer…") }
      if let problem { Problem(problem) }
    }
    .task { problem = (await conversation.loadMenu()).problem }
  }

  @State private var opened = Date.now

  private func use(_ name: String) {
    (isBusy, problem) = (true, nil)
    Task {
      problem = (await conversation.use(model: name)).problem
      isBusy = false
    }
  }
}

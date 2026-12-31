import SlashRCKit
import SwiftUI

/// After a first sign-in: a user name is offered once, where somebody is anyway, and can wait.
struct NameOffer: View {
  let account: Account
  @Environment(\.show) private var show

  var body: some View {
    if account.offersName {
      VStack(alignment: .leading, spacing: 10) {
        Text("Pick a user name").style(Theme.body, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
        Say("It’s what somebody types to share a session with you.")
        HStack(spacing: 8) {
          Button("Later", action: account.later).buttonStyle(.panel())
          Button("Pick one") { show(.name) }.buttonStyle(.panel(.main))
        }
      }
      .padding(Theme.side)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.quiet)
      .overlay(alignment: .bottom) { Rule() }
    }
  }
}

/// The user name of whoever is signed in, and the people they have to do with.
struct PeoplePart: View {
  let account: Account
  @Environment(\.show) private var show

  var body: some View {
    let people = account.people
    if let person = account.person {
      Part(Text("User name")) {
        if let handle = person.handle {
          Listed(name: "@\(handle)", isBold: true) { Button("Change") { show(.name) }.buttonStyle(.panel()).accessibilityLabel("Change your user name") }
        } else {
          Say("It’s what somebody types to share a session with you.")
          Button("Pick a user name") { show(.name) }.buttonStyle(.panel(isWide: true))
        }
      }
      .task(id: person.name) {
        await account.look()
        await people.look()
      }
      if person.handle != nil { Part(Text("People")) { list(people) } }
    }
  }

  @ViewBuilder private func list(_ people: People) -> some View {
    if let trouble = people.trouble {
      Problem(trouble)
      Button("Try again") { Task { await people.look() } }.buttonStyle(.panel())
    }
    if let problem = people.problem { Problem(problem) }
    if !people.isKnown { if people.trouble == nil { Say("Asking the account service.") } } else {
      let isNobody = people.asks.isEmpty && people.connected.isEmpty && people.asked.isEmpty && people.blocked.isEmpty
      if isNobody { Say("Nobody yet. Connect with somebody, and the two of you can share sessions.") } else {
        VStack(alignment: .leading, spacing: 0) {
          Rule()
          ForEach(people.asks) { one in
            Listed(name: one.title, says: "Asks to connect", isBold: true) {
              HStack(spacing: 8) {
                button("Decline", .decline, one, people)
                button("Accept", .accept, one, people, look: .main)
              }
            }
          }
          if !people.asks.isEmpty {
            Say("Accept only whom you know: ask them yourself whether that is their name. Accepting shares nothing yet.").padding(.vertical, 10)
            if people.more > 0 { Say(verbatim: "\(people.more) more ask. If you wait for somebody who isn’t here, ask them by their name.").padding(.bottom, 10) }
            Rule()
          }
          ForEach(people.connected) { one in
            Button { show(.person(one.id)) } label: { Listed(name: one.title, says: one.since.map { "Connected since \($0.brief)" } ?? "Connected") { Chevron() } }.buttonStyle(RowButton())
          }
          ForEach(people.asked) { Listed(name: $0.title, says: "You asked. They have to accept.") { [one = $0] in button("Take back", .cancel, one, people) } }
          ForEach(people.blocked) { Listed(name: $0.title, says: "Blocked") { [one = $0] in button("Unblock", .unblock, one, people) } }
        }
      }
      LinkButton("Add someone by user name") { show(.ask) }
    }
  }

  private func button(_ words: LocalizedStringKey, _ deed: People.Deed, _ one: People.Someone, _ people: People, look: PanelButton.Look = .other) -> some View {
    Button(words) { Task { await people.does(deed, one) } }.buttonStyle(.panel(look)).disabled(people.busy.contains(one.id)).accessibilityHint(Text(verbatim: one.title))
  }
}

/// "Pick a user name", or another one.
struct NameSheet: View {
  let account: Account
  @Environment(\.show) private var show
  @State private var name = ""
  @FocusState private var isTyping: Bool

  var body: some View {
    let had = account.person?.handle
    Sheet(title: had == nil ? "Pick a user name" : "Your user name") {
      Say("It’s what somebody types to share a session with you.", isLoud: true)
      VStack(alignment: .leading, spacing: 10) {
        Text("User name").style(Theme.second).foregroundStyle(Theme.ink).accessibilityHidden(true)
        NameField(name: $name, isTyping: $isTyping, label: "User name", onSubmit: take)
        Say("3 to 20 letters, digits and hyphens. Capital letters count as small ones.")
        if let problem = account.nameProblem ?? account.waitsForName { Problem(problem) }
        HStack(spacing: 8) {
          Button("Cancel") { show(nil) }.buttonStyle(.panel(isWide: true))
          Button(account.isNaming ? "One moment…" : had == nil ? "Take this name" : "Change it", action: take).buttonStyle(.panel(.main, isWide: true)).disabled(account.isNaming || name.isEmpty || account.waitsForName != nil)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 4)
      }
      Say("You can change it, once in 7 days, and have 5 names in 90 days. Nobody can search for it.")
    }
    .task {
      (name, isTyping) = (had ?? "", true)
      await account.look()
    }
  }

  private func take() {
    guard !name.isEmpty else { return }
    Task { if await account.pick(name) {
      announce("Your user name is \(account.person?.handle ?? "").")
      show(nil)
    } }
  }
}

/// A field for a user name: nothing there is corrected or begins with a capital letter.
private struct NameField: View {
  @Binding var name: String
  @FocusState.Binding var isTyping: Bool
  let label: LocalizedStringKey
  let onSubmit: () -> Void

  var body: some View {
    HStack(spacing: 2) {
      Text("@").foregroundStyle(Theme.soft).accessibilityHidden(true)
      TextField("", text: $name)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .keyboardType(.asciiCapable)
        .submitLabel(.done)
        .focused($isTyping)
        .onSubmit(onSubmit)
        .accessibilityLabel(Text(label))
    }
    .field(isFocused: isTyping)
  }
}

/// "Add someone by user name"
struct AskSheet: View {
  let people: People
  @State private var name = ""
  @State private var said: String?
  @FocusState private var isTyping: Bool

  var body: some View {
    let isBusy = people.busy.contains("")
    Sheet(title: "Add someone") {
      VStack(alignment: .leading, spacing: 10) {
        Text("Their user name").style(Theme.second).foregroundStyle(Theme.ink).accessibilityHidden(true)
        NameField(name: $name, isTyping: $isTyping, label: "Their user name", onSubmit: ask)
        Say("Type all of it. Nobody can be searched for here.")
        if let problem = people.problem { Problem(problem) }
        Button(isBusy ? "Asking…" : "Ask to connect", action: ask).buttonStyle(.panel(.main, isWide: true)).disabled(isBusy || name.isEmpty).padding(.top, 4)
      }
      if let said {
        Say(verbatim: said, isLoud: true)
        Say("You don’t hear it if nobody has that name, or if they said no.")
      }
    }
    .onAppear { isTyping = true }
  }

  private func ask() {
    guard !name.isEmpty else { return }
    let who = "@\(Words.handle(name))"
    said = nil
    Task {
      switch await people.ask(name) {
      case .asked: said = "Asked. \(who) has to accept."
      case .connected: said = "You’re connected with \(who)."
      case nil: return
      }
      name = ""
      announce(said!)
    }
  }
}

/// Somebody one is connected with: letting them in, waiting at their computer, and the end of it.
struct PersonSheet: View {
  let people: People
  let one: People.Someone
  @Environment(\.show) private var show
  @State private var asks: People.Deed?

  var body: some View {
    let isBusy = people.busy.contains(one.id), name = one.title
    Sheet(title: name) {
      if let since = one.since { Say(verbatim: "Connected since \(since.brief)") }
      if one.name != nil {
        VStack(alignment: .leading, spacing: 10) {
          Say(verbatim: "To share your sessions with \(name), let them in on your computer once.", isLoud: true)
          Button("Let in with a number") { show(.letGuest(one.id)) }.buttonStyle(.panel(isWide: true))
        }
        VStack(alignment: .leading, spacing: 10) {
          Say(verbatim: "To watch theirs, get a number here and tell it to them.", isLoud: true)
          Button { show(.wait(one.name!)) } label: { Text(verbatim: "Wait at \(name)’s computer") }.buttonStyle(.panel(isWide: true))
        }
      }
      if let problem = people.problem { Problem(problem) }
      VStack(alignment: .leading, spacing: 10) {
        Button("End the connection") { asks = .end }.buttonStyle(.panel(.danger, isWide: true))
        if one.name != nil { Button("Block") { asks = .block }.buttonStyle(.panel(.danger, isWide: true)) }
      }
      .disabled(isBusy)
      .padding(.top, 8)
    }
    .alert(Text(verbatim: asks == .block ? "Block \(name)?" : "End it with \(name)?"), isPresented: Binding { asks != nil } set: { if !$0 { asks = nil } }, presenting: asks) { deed in
      Button(deed == .block ? "Block" : "End it", role: .destructive) { Task { if await people.does(deed, one) { show(nil) } } }
      Button("Cancel", role: .cancel) {}
    } message: { deed in
      Text(deed == .block ? "They can’t ask you again. They aren’t told." : "Neither of you can share with the other any more. What you share with them now ends.")
    }
  }
}

/// The owner's side of letting somebody in: the name is known already, and the number comes from them.
struct LetGuest: View {
  let one: People.Someone
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var letIn: LetIn?
  @State private var number = ""
  @FocusState private var isTyping: Bool

  var body: some View {
    let handle = one.name ?? ""
    Sheet(title: "Let in \(one.title)") {
      if case .done(let went) = letIn?.state { done(went) } else {
        Say(verbatim: "\(handle) opens slash-rc on their phone, picks you under People, and gets a number. Ask them for it, by phone or in person.", isLoud: true)
        VStack(alignment: .leading, spacing: 10) {
          Text("Their number").style(Theme.second).foregroundStyle(Theme.ink).accessibilityHidden(true)
          NumberField(number: $number, isTyping: $isTyping, label: "Their number")
          if let problem = letIn?.problem { Problem(problem) }
          if let trouble = letIn?.trouble { Say(verbatim: trouble) }
          Button(doing) {
            isTyping = false
            Task {
              await letIn?.letIn(number)
              if letIn?.problem != nil { isTyping = true }
            }
          }
          .buttonStyle(.panel(.main, isWide: true))
          .disabled(isBusy || letIn?.reach?.yes.isEmpty != false || number.filter(\.isNumber).count < 6)
        }
        if letIn?.reach?.yes.isEmpty == true { Say("None of your computers that can let in a guest is connected right now.") }
        Say("They come in as a guest. They see nothing until you share a session with them.")
      }
    }
    .onAppear { letIn = letIn ?? LetIn(from: phone, guest: one); isTyping = true }
    .task(id: phone.computers.map(\.live)) { await letIn?.look() }
  }

  private var isBusy: Bool { switch letIn?.state { case .looking, .giving: true; default: false } }
  private var doing: String { isBusy ? "Letting \(one.title) in…" : "Let in" }

  @ViewBuilder private func done(_ went: LetIn.Went) -> some View {
    let isIn = !went.isOn.isEmpty
    VStack(alignment: .leading, spacing: 13) {
      Title(isIn ? "\(one.title) is let in as a guest." : "\(one.title) isn’t in yet")
      if isIn { Say(verbatim: "On \(went.isOn.sorted().listed()).", isLoud: true) } else { Say("They showed the right number, but haven’t come to any of your computers. Try again with a new one.", isLoud: true) }
      if isIn, !went.isNotOn.isEmpty { Say(verbatim: "Not on \(went.isNotOn.sorted().listed()): their phone hasn’t come there.") }
      if !went.away.isEmpty { Say(verbatim: "Not on \(went.away.sorted().listed()): \(went.away.count > 1 ? "they aren’t" : "it isn’t") connected.") }
      ForEach(went.refused, id: \.computer) { Say(verbatim: "Not on \($0.computer.cut(40)): \($0.why)") }
      if isIn, let open = phone.conversation, !open.isGuest { Button("Share a session") { show(.share) }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8) }
      Button("Done") { show(nil) }.buttonStyle(.panel(isWide: true))
    }
    .onAppear { announce(isIn ? "\(one.title) is let in as a guest." : "\(one.title) isn’t in yet") }
  }
}

/// Six digits.
struct NumberField: View {
  @Binding var number: String
  @FocusState.Binding var isTyping: Bool
  let label: LocalizedStringKey

  var body: some View {
    TextField("", text: $number)
      .style(Theme.digits, bold: true, mono: true)
      .keyboardType(.numberPad)
      .focused($isTyping)
      .foregroundStyle(Theme.ink)
      .padding(.horizontal, 14)
      .padding(.vertical, 8)
      .background(Theme.field, in: .rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(isTyping ? Theme.ink : Theme.edge, lineWidth: isTyping ? 2 : 1) }
      .accessibilityLabel(Text(label))
      .onChange(of: number) { number = String(number.filter { $0.isASCII && ($0.isNumber || $0 == " ") }.prefix(9)) }
  }
}

/// The guest's side: the number for one person, who types it.
struct WaitSheet: View {
  let owner: String
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show

  var body: some View {
    let number: String? = if case .number(let n) = phone.door?.state { n } else { nil }
    Sheet(title: "Your number for @\(owner)") {
      switch phone.door?.state {
      case .entering: Say("One moment…", isLoud: true)
      case .over(let why):
        Problem(why)
        Button("Show a new number") { phone.waitAtDoor(isTapped: true) }.buttonStyle(.panel(.main, isWide: true))
      default:
        if case .failed(let why) = phone.before { Problem(why) } else {
          Text(verbatim: number.map { "\($0.prefix(3)) \($0.dropFirst(3))" } ?? "…")
            .style(Theme.digits, bold: true, mono: true)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .foregroundStyle(Theme.ink)
            .accessibilityLabel(Text(verbatim: number?.spelled ?? "No number yet"))
            .onChange(of: number, initial: true) { if let number { announce("Your number is \(number.spelled)") } }
          Say(verbatim: "Tell it only to \(owner), by phone or in person. \(owner) types it in slash-rc.", isLoud: true)
          status(number)
          if let me = phone.account?.person?.handle {
            Folded("At the computer") { Typed("/slash-rc confirm @\(me) \(number ?? "…")") }
          }
        }
      }
      Button("Cancel") { show(nil) }.buttonStyle(.panel(isWide: true))
    }
    .staysAwake(number != nil)
    .task { phone.wantNumber(at: owner) }
  }

  @ViewBuilder private func status(_ number: String?) -> some View {
    let door = phone.door
    if door?.trouble != nil { Say(number == nil ? "No connection right now. There is a number as soon as there is one." : "No connection right now. This number works again as soon as there is one.") }
    else if number == nil { Say("Getting a number…") }
    else if let asleep = door?.asleep { Say(verbatim: asleep) }
    else if let others = door?.others, others != .none { Say(others == .before ? "This is a new number, because somebody has typed others." : "Somebody has typed another number. Tell them this one again.") }
    else { Say(verbatim: "Waiting for \(owner)…") }
  }
}

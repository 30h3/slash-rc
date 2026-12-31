import SlashRCKit
import SwiftUI

/// After a first sign-in: a user name is offered once, where somebody is anyway, and can wait.
struct NameOffer: View {
  let account: Account
  @Environment(\.show) private var show
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    if account.offersName {
      VStack(alignment: .leading, spacing: 10) {
        Text("Pick a user name").style(Theme.body, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
        Say("It’s what somebody types to share a session with you.")
        Both {
          Button("Later", action: account.later).buttonStyle(.panel(isWide: type.isAccessibilitySize))
          Button("Pick one") { show(.name) }.buttonStyle(.panel(.main, isWide: type.isAccessibilitySize))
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
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let people = account.people
    if let person = account.person {
      Part(Text("User name")) {
        if let handle = person.handle {
          Listed(name: "@\(handle)", isBold: true) { Button("Change") { show(.name) }.buttonStyle(.panel()).accessibilityLabel("Change your user name") }
        } else {
          Say("To share a session with somebody, both of you need a user name.")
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
          if !people.asks.isEmpty { Text(people.asks.count == 1 ? "Asks to connect" : "Ask to connect").style(Theme.second).foregroundStyle(Theme.soft).padding(.bottom, 6).accessibilityAddTraits(.isHeader) }
          Rule()
          ForEach(people.asks) { one in
            VStack(alignment: .leading, spacing: 10) {
              HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 1) {
                  Text(verbatim: one.title).style(Theme.body, bold: true).foregroundStyle(Theme.ink)
                  Text(verbatim: one.since.map { "Asked \($0.day)" } ?? "Asks to connect").style(Theme.second).foregroundStyle(Theme.soft)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                if let name = one.name { Button("Report") { show(.report(name)) }.buttonStyle(.panel(.text, style: Theme.second)).accessibilityHint(Text(verbatim: one.title)) }
              }
              Both {
                button("Accept", .accept, one, people, look: .main, isWide: type.isAccessibilitySize)
                button("Decline", .decline, one, people, isWide: type.isAccessibilitySize)
                button("Block", .block, one, people, isWide: type.isAccessibilitySize)
              }
            }
            .padding(.vertical, 12)
            .overlay(alignment: .bottom) { Rule() }
          }
          if !people.asks.isEmpty {
            Say("Accept only whom you know: ask them yourself whether that is their name. Accepting shares nothing yet.").padding(.vertical, 10)
            if people.more > 0 { Say(verbatim: "\(people.more) more ask. If you wait for somebody who isn’t here, ask them by their name.").padding(.bottom, 10) }
            Rule()
          }
          ForEach(people.connected) { one in
            Button { show(.person(one.id)) } label: { Listed(name: one.title, says: one.connected, isMark: true) { Chevron() } }.buttonStyle(RowButton())
          }
          ForEach(people.asked) { Listed(name: $0.title, says: "You asked. They have to accept.") { [one = $0] in button("Take back", .cancel, one, people) } }
          ForEach(people.blocked) { Listed(name: $0.title, says: $0.since.map { "Blocked \($0.day)" } ?? "Blocked") { [one = $0] in button("Unblock", .unblock, one, people) } }
        }
      }
      LinkButton("Add someone by user name") { show(.ask) }
    }
  }

  private func button(_ words: LocalizedStringKey, _ deed: People.Deed, _ one: People.Someone, _ people: People, look: PanelButton.Look = .other, isWide: Bool = false) -> some View {
    Button(words) { Task { await people.does(deed, one) } }.buttonStyle(.panel(look, isWide: isWide)).disabled(people.busy.contains(one.id)).accessibilityHint(Text(verbatim: one.title))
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
        Both {
          Button("Cancel") { show(nil) }.buttonStyle(.panel(isWide: true))
          Button(account.isNaming ? "One moment…" : had == nil ? "Take this name" : "Change it", action: take).buttonStyle(.panel(.main, isWide: true)).disabled(account.isNaming || name.isEmpty || account.waitsForName != nil)
        }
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
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var asks: People.Deed?

  var body: some View {
    let isBusy = people.busy.contains(one.id), name = one.title
    Sheet(title: name) {
      Say(verbatim: one.connected)
      if one.name != nil {
        if phone.machines.contains(where: { phone.front(of: $0).takesGuests }) {
          Part(Text("Share your sessions")) {
            Say(verbatim: "Let their phone in once, by its number. \(one.name!) sees nothing until you share a session.")
            Button { show(.letGuest(one.id)) } label: { Text(verbatim: "Let \(one.name!) in") }.buttonStyle(.panel(isWide: true))
          }
        }
        Part(Text("Watch theirs")) {
          Say(verbatim: "This phone shows a number, and \(one.name!) types it on their side.")
          Button("Show a number") { show(.wait(one.name!)) }.buttonStyle(.panel(isWide: true))
        }
      }
      if let problem = people.problem { Problem(problem) }
      VStack(alignment: .leading, spacing: 10) {
        Button("End connection") { asks = .end }.buttonStyle(.panel(.danger, isWide: true))
        if let name = one.name {
          Both {
            Button("Report") { show(.report(name)) }.buttonStyle(.panel(isWide: true))
            Button("Block") { asks = .block }.buttonStyle(.panel(.danger, isWide: true))
          }
        }
      }
      .disabled(isBusy)
      .padding(.top, 8)
    }
    .alert(Text(verbatim: asks == .block ? "Block \(name)?" : "End the connection with \(name)?"), isPresented: Binding { asks != nil } set: { if !$0 { asks = nil } }, presenting: asks) { deed in
      Button(deed == .block ? "Block" : "End connection", role: .destructive) { Task { if await people.does(deed, one) { show(nil) } } }
      Button("Cancel", role: .cancel) {}
    } message: { deed in
      Text(verbatim: deed == .block ? People.blocking : "Neither of you can share with the other any more, and what you two share now ends.")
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
    Sheet(title: "Let in \(handle)") {
      if case .done(let went) = letIn?.state { done(went) } else {
        Say(verbatim: "\(handle) opens slash-rc on their phone, taps you under People, and then “Show a number”. Ask them for it yourself, by phone or in person.", isLoud: true)
        VStack(alignment: .leading, spacing: 10) {
          Text(verbatim: "Number on \(handle)’s phone").style(Theme.second).foregroundStyle(Theme.ink).accessibilityHidden(true)
          NumberField(number: $number, isTyping: $isTyping, label: "Number on their phone")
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
  private var doing: String { isBusy ? "Letting \(one.name ?? "") in…" : "Let in" }

  @ViewBuilder private func done(_ went: LetIn.Went) -> some View {
    let isIn = !went.isOn.isEmpty
    VStack(alignment: .leading, spacing: 13) {
      Title(isIn ? "\(one.name ?? "") is in" : "\(one.name ?? "") isn’t in yet")
      if isIn { Say(verbatim: "As a guest, on \(went.isOn.sorted().listed()). They see nothing until you share a session with them.", isLoud: true) } else { Say("It was the right number, but that phone hasn’t come to any of your computers. Ask for a new one, and type that.", isLoud: true) }
      if isIn, !went.isNotOn.isEmpty { Say(verbatim: "Not on \(went.isNotOn.sorted().listed()): their phone hasn’t come there.") }
      if !went.away.isEmpty { Say(verbatim: "Not on \(went.away.sorted().listed()): not connected right now.") }
      ForEach(went.refused, id: \.computer) { Say(verbatim: "Not on \($0.computer.cut(40)): \($0.why)") }
      if isIn, let open = phone.conversation, !open.isGuest { Button("Share the session") { show(.share) }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8) }
      Button("Done") { show(nil) }.buttonStyle(.panel(isWide: true))
    }
    .onAppear { announce(isIn ? "\(one.name ?? "") is in" : "\(one.name ?? "") isn’t in yet") }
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
    Sheet(title: "Your number for \(owner)") {
      switch phone.door?.state {
      case .entering: Say("One moment…", isLoud: true)
      case .over(let why):
        Problem(why)
        Button("New number") { phone.waitAtDoor(isTapped: true) }.buttonStyle(.panel(.main, isWide: true))
      default:
        if case .failed(let why) = phone.before { Problem(why) } else {
          Text(verbatim: number.map { "\($0.prefix(3)) \($0.dropFirst(3))" } ?? "…")
            .style(Theme.digits, bold: true, mono: true)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .foregroundStyle(Theme.ink)
            .accessibilityLabel(Text(verbatim: number?.spelled ?? "No number yet"))
            .onChange(of: number, initial: true) { if let number { announce("Your number is \(number.spelled)") } }
          Say(verbatim: "Tell it only to \(owner), by phone or in person.", isLoud: true)
          status(number)
          if let me = phone.account?.person?.handle {
            Say(verbatim: "\(owner) opens you, @\(me), under People, taps “Let \(me) in”, and types it there. You then see what \(owner) shares with you, and nothing else.")
            Folded("On a computer") { Typed("/slash-rc confirm @\(me) \(number ?? "…")") }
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
    else { Say(verbatim: "Waiting for \(owner)… Good for 10 minutes.") }
  }
}

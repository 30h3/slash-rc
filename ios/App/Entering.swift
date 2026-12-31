import SlashRCKit
import SwiftUI

extension View {
  /// A phone that sleeps doesn't answer, and whoever has typed its number hears that only after 25 seconds. So it stays awake while it shows one.
  func staysAwake(_ isWanted: Bool) -> some View {
    onChange(of: isWanted, initial: true) { UIApplication.shared.isIdleTimerDisabled = isWanted }.onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
  }
}

extension String {
  /// Digit by digit, for whoever listens.
  var spelled: String { map(String.init).joined(separator: " ") }
}

struct Title: View {
  let words: String
  init(_ words: String) { self.words = words }

  var body: some View { Text(verbatim: words).style(Theme.title, bold: true).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader) }
}

/// Whose account it is.
struct Whose: View {
  let person: Account.Person
  let account: Account
  var hasOut = true

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Say(verbatim: "You're signed in as \(person.words).")
      if hasOut { Button("Sign out") { Task { await account.signOut() } }.buttonStyle(.panel(.text, style: Theme.second)).padding(.leading, -8).disabled(account.doing != nil) }
    }
  }
}

/// This phone wants in: a number that somebody types on a computer or a phone that is in already. Nothing but what stands on the page, without a frame.
struct Entering: View {
  /// Back to where the app was.
  let onBack: () -> Void
  @Environment(Phone.self) private var phone

  var body: some View {
    let hasComputers = !phone.computers.isEmpty
    VStack(alignment: .leading, spacing: 13) {
      if let account = phone.account {
        if let door = phone.door { at(door, account, hasComputers) } else {
          switch phone.before {
          case .asking:
            Title(account.doing == .signingIn ? "Signing in…" : "One moment…")
            Say("Asking the account service.")
          case .noComputer: none(account, hasComputers)
          case .failed(let why):
            Title(account.person == nil ? "You're not signed in" : "This phone isn't in yet")
            Problem(why)
            if account.person == nil { ways(account) } else { Button("Try again") { want() }.buttonStyle(.panel(.main, isWide: true)) }
            back
          case nil: // they have closed what they sign in with, or haven't begun
            Title("Sign in first")
            Say("This phone shows a number then. Type it on the computer, and it's here too.", isLoud: true)
            ways(account)
            Terms()
            back
          }
        }
      }
    }
    .staysAwake(number != nil)
  }

  private var number: String? { if case .number(let n) = phone.door?.state { n } else { nil } }
  private var back: some View { Button("Back", action: onBack).buttonStyle(.panel(isWide: true)) }
  private func want(_ way: Account.Way? = nil) { Task { await phone.wantNumber(with: way) } }
  private func ways(_ account: Account, only: [Account.Way]? = nil) -> some View { Ways(account: account, only: only, isMain: only == nil) { want($0) } }

  @ViewBuilder private func none(_ account: Account, _ hasComputers: Bool) -> some View {
    let others = account.ways.filter { $0 != account.person?.by }
    Title("No computer is in \(account.person?.name.cut(40) ?? "your")'s account yet")
    Say("On your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc cloud** in a session. Then scan the QR code that it shows.", isLoud: true)
    Say("In Codex, type a **$** in place of the slash.")
    Linked(before: "No slash-rc yet? It's free, for Claude Code, Codex, OpenCode and other AI tools. ", name: "Get it on GitHub", address: "https://github.com/30h3/slash-rc")
    Button("Look again") { want() }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8)
    back
    if !others.isEmpty {
      Rule().padding(.vertical, 6)
      Say(verbatim: "Signed up with \(others.map(\.name).listed("or"))? Sign in with that: these are two accounts.", isLoud: true)
      ways(account, only: others)
    }
    if let person = account.person { Whose(person: person, account: account) }
    if account.person != nil {
      Rule().padding(.vertical, 6)
      Say("**Does somebody want to share a session with you?** That needs no computer of your own.", isLoud: true)
      PeoplePart(account: account)
    }
  }

  @ViewBuilder private func at(_ door: Door, _ account: Account, _ hasComputers: Bool) -> some View {
    switch door.state {
    case .opening, .number: digits(door, account, hasComputers)
    case .entering(let from):
      Title("Let in by \(from.cut(40))")
      Say("Connecting to your computers…")
    case .isIn(let got):
      Title("This phone is in")
      Say(verbatim: got.words.first + got.words.rest, isLoud: true)
    case .over(let why):
      Title("This phone isn't in yet")
      Problem(why)
      if account.person == nil { ways(account) } else { Button("Show a new number") { phone.waitAtDoor(isTapped: true) }.buttonStyle(.panel(.main, isWide: true)) }
      back
    }
  }

  @ViewBuilder private func digits(_ door: Door, _ account: Account, _ hasComputers: Bool) -> some View {
    let number = number
    Title("Let this phone in")
    Say(verbatim: hasComputers ? "Type this number once: on the computer that you want here too, or on a phone that has it." : "Type this number once, on a computer or phone that's in already.", isLoud: true)
    Text(verbatim: number.map { "\($0.prefix(3)) \($0.dropFirst(3))" } ?? "…")
      .style(Theme.digits, bold: true, mono: true)
      .lineLimit(1)
      .minimumScaleFactor(0.5)
      .foregroundStyle(Theme.ink)
      .accessibilityLabel(Text(verbatim: number?.spelled ?? "No number yet"))
      .onChange(of: number, initial: true) { if let number { announce("Type this number on a device that is in already: \(number.spelled)") } }
    status(door, number, account)
    Rule().padding(.vertical, 6)
    Part(Text("On your computer")) {
      Say("In any session:")
      Typed("/slash-rc confirm \(number ?? "…")")
      Say("In Codex, type a **$** in place of the slash. Or in a terminal:")
      Text(verbatim: "~/.slash-rc/slash-rc confirm \(number ?? "…")").style(Theme.second, mono: true).foregroundStyle(Theme.soft)
    }
    Rule().padding(.vertical, 6)
    Part(Text("On another phone")) { Say("In slash-rc there, tap **Connections** and the button at the end of the page, then **Add a phone**.") }
    Rule().padding(.vertical, 6)
    Button("New number") { phone.waitAtDoor(isTapped: true) }.buttonStyle(.panel(isWide: true)).disabled(number == nil)
    back
    if let person = account.person { Whose(person: person, account: account) }
  }

  /// What there is to say about the number.
  @ViewBuilder private func status(_ door: Door, _ number: String?, _ account: Account) -> some View {
    if door.trouble != nil {
      Say(number == nil ? "No connection right now. There is a number as soon as there is one." : "No connection right now. This number works again as soon as there is one.")
    } else if let asleep = door.asleep, number != nil { Say(verbatim: asleep) } else if door.others == .none { Say(number == nil ? "Getting a number…" : "Good for 10 minutes.") } else if number == nil {
      Say("Somebody has typed other numbers, so this phone takes a new one. That takes a few seconds.")
    } else {
      Linked(
        before: "\(door.others == .before ? "This is a new number, because somebody has typed others." : "Somebody has typed another number. If that was you, look again.") If it wasn't you, somebody else is signed in to \(account.person?.name.cut(40) ?? "your")'s account: sign out everywhere else on ",
        name: "its page", address: account.page.absoluteString, after: ".")
    }
  }
}

/// "Add a phone": the number that the new one shows is typed here.
struct AddPhone: View {
  @Environment(Phone.self) private var phone
  @Environment(\.show) private var show
  @State private var letIn: LetIn?
  @State private var number = ""
  @FocusState private var isTyping: Bool

  var body: some View {
    Sheet(title: "Add a phone") {
      if let account = phone.account {
        if let person = account.person { form(account, person) } else {
          Say("Sign in here first, and on the new phone as well. It then waits in your account, and shows a number.", isLoud: true)
          if let problem = account.problem { Problem(problem) }
          Ways(account: account, isMain: true) { way in Task { await account.signIn(with: way) } }
          Terms()
        }
      }
    }
    .onAppear {
      phone.account?.places += 1
      letIn = letIn ?? LetIn(from: phone)
    }
    .onDisappear { phone.account?.places -= 1 }
    .task(id: phone.computers.map(\.live)) { await letIn?.look() }
  }

  @ViewBuilder private func form(_ account: Account, _ person: Account.Person) -> some View {
    if case .done(let went) = letIn?.state { done(went) } else {
      let way = person.by.map { ", with \($0.name)" } ?? ""
      (Text("Open slash-rc on the new phone and sign in as ") + Text(verbatim: person.name.cut(40)).bold() + Text(verbatim: way) + Text(". Then type the number that it shows.")).style(Theme.body).foregroundStyle(Theme.ink)
      VStack(alignment: .leading, spacing: 10) {
        Text("Number on the new phone").style(Theme.second).foregroundStyle(Theme.ink).accessibilityHidden(true)
        TextField("", text: $number)
          .style(Theme.digits, bold: true, mono: true)
          .keyboardType(.numberPad)
          .focused($isTyping)
          .foregroundStyle(Theme.ink)
          .padding(.horizontal, 14)
          .padding(.vertical, 8)
          .background(Theme.field, in: .rect(cornerRadius: Theme.control))
          .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(isTyping ? Theme.ink : Theme.edge, lineWidth: isTyping ? 2 : 1) }
          .accessibilityLabel("Number on the new phone")
          .onChange(of: number) { number = String(number.filter { $0.isASCII && ($0.isNumber || $0 == " ") }.prefix(9)) }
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
        .disabled(isBusy || letIn?.reach?.yes.isEmpty != false || number.filter(\.isNumber).isEmpty)
      }
      can
    }
  }

  private var isBusy: Bool { switch letIn?.state { case .looking, .giving: true; default: false } }
  private var doing: String {
    switch letIn?.state {
    case .looking: "Looking for that phone…"
    case .giving(let to): "Letting \(to.cut(40)) in…"
    default: "Let it in"
    }
  }

  @ViewBuilder private var can: some View {
    if let reach = letIn?.reach {
      VStack(alignment: .leading, spacing: 10) {
        if reach.yes.isEmpty { Say("None of your computers that this phone may let another one in on is connected right now.") } else { Say(first: "Only a phone of your own.", " It can then \(Words.canDo(reach.yes.named)).") }
        if !reach.away.isEmpty { Say(verbatim: "\(reach.away.named) \(reach.away.count > 1 ? "aren't" : "isn't") connected right now, so the new phone doesn't get in there.") }
        if !reach.no.isEmpty { Say(verbatim: "This phone may let nobody in on \(reach.no.named).") }
      }
      .task { if !reach.yes.isEmpty { isTyping = true } }
    } else { Say("Asking your computers…") }
  }

  @ViewBuilder private func done(_ went: LetIn.Went) -> some View {
    let who = went.phone.cut(40), isIn = !went.isOn.isEmpty
    VStack(alignment: .leading, spacing: 13) {
      Title(isIn ? "\(who) is in" : "\(who) isn't in yet")
      Say(verbatim: isIn ? "It's on \(went.isOn.named) now. To undo that, tap it under Connections, and remove it." : "It showed the right number, but it hasn't come to any of your computers.", isLoud: true)
      if isIn, !went.isNotOn.isEmpty { Say(verbatim: "It hasn't come to \(went.isNotOn.named). If it was in there before, that's why. Otherwise get a new number there, and type that.") }
      if !went.away.isEmpty { Say(verbatim: "\(went.away.named) \(went.away.count > 1 ? "weren't" : "wasn't") connected. Once \(went.away.count > 1 ? "they are" : "it is"), let the phone in there with a new number.") }
      ForEach(went.refused, id: \.computer) { Say(verbatim: "Not on \($0.computer.cut(40)): \($0.why)") }
      Button("Done") { show(nil) }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8)
      Button("Add another phone") { (letIn, number) = (LetIn(from: phone), ""); Task { await letIn?.look() } }.buttonStyle(.panel(isWide: true))
    }
    .onAppear { announce(isIn ? "\(who) is in" : "\(who) isn't in yet") }
  }
}

private extension Array where Element == String {
  var named: String { sorted().map { $0.cut(40) }.listed() }
}

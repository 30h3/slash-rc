import SlashRCKit
import SwiftUI

/// Pairing with a computer, by the code that it shows. `onClose`: this phone has a computer already, and this lies over its sessions.
struct PairScreen: View {
  let onClose: (() -> Void)?
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @Environment(\.dynamicTypeSize) private var type
  @State private var code = ""
  @State private var problem: String?
  @State private var isScanning = false
  @State private var position = ScrollPosition(edge: .top)

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Mark()
        Spacer()
        if let onClose {
          SignButton("xmark", "Close") {
            phone.stopPairing()
            onClose()
          }
        }
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      ScrollView {
        VStack(alignment: .leading, spacing: 13) {
          switch phone.pairing {
          case nil: if onClose == nil, phone.account != nil { start(problem ?? phone.trouble) } else { how(problem ?? phone.trouble) }
          case .failed(let why, again: false, _): if onClose == nil, phone.account != nil { start(why) } else { how(why) }
          case .failed(let why, again: true, let isBlocked):
            title("Couldn't pair this phone")
            Problem(why)
            if isBlocked { Button("Open Settings", action: openSettings).buttonStyle(.panel(isWide: true)) }
            Button("Try again") { phone.pair(code) }.buttonStyle(.panel(.main, isWide: true))
            Button("Use another code", action: phone.stopPairing).buttonStyle(.panel(isWide: true))
          case .talking, .again:
            title("Pairing…")
            Text(phone.pairing == .again ? "The connection was lost. Trying again: you'll get a new number." : "Talking to your computer.")
            Button("Cancel", action: phone.stopPairing).buttonStyle(.panel(isWide: true)).padding(.top, 8)
          case .number(let digits, _): number(digits)
          case .asks(let words): asks(words)
          }
        }
        .style(Theme.body)
        .foregroundStyle(Theme.soft)
        .padding(.horizontal, Theme.side)
        .padding(.vertical, 24)
        .frame(maxWidth: 480 + 2 * Theme.side, alignment: .leading)
        .frame(maxWidth: .infinity)
      }
      .scrollPosition($position)
      .scrollBounceBehavior(.basedOnSize)
      .overlay(alignment: .top) { if onClose != nil { Notices(top: 8) } }
    }
    .background(Theme.paper)
    .fullScreenCover(isPresented: $isScanning) { ScanScreen(onCode: use) { isScanning = false } }
    .onChange(of: phone.pairing) { old, new in
      position.scrollTo(edge: .top)
      switch new {
      case .asks(let words): announce("Add this computer to your account? \(words)")
      case .number(let digits, _): announce("Type this number on your computer: \(digits.map(String.init).joined(separator: " "))")
      case nil where !old.isOver && phone.computers.contains { $0.live || $0.status.state == .connecting }: onClose?()
      default: break
      }
    }
  }

  private func use(_ text: String) {
    isScanning = false
    problem = nil
    position.scrollTo(edge: .top) // where it says what is wrong
    guard Phone.isCode(text) else { return problem = "This isn't a slash-rc code. Copy the whole link, up to its last character." }
    code = text
    phone.pair(text)
  }

  private func title(_ words: LocalizedStringKey) -> some View {
    Text(words).style(Theme.title, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
  }

  /// The signs in "/slash-rc" that can't be seen keep a line from ending inside it.
  @ViewBuilder private func how(_ problem: String?) -> some View {
    title(onClose == nil ? "This phone isn't paired" : "Pair another computer")
    if let problem { Problem(problem) }
    Text("On your computer, type **/\u{2060}slash\u{2060}-\u{2060}rc pair** in a session, then scan the QR code it shows. The phone has to be on the same Wi-Fi.").foregroundStyle(Theme.ink)
    Text("In Codex, type a **$** in place of the slash.")
    Text(verbatim: Words.elsewhere) + Text(" For a session on a server, type **/\u{2060}slash\u{2060}-\u{2060}rc** there: it says what works.")
    Button("Scan the code") { isScanning = true }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8)
    paste
    Rule().padding(.top, 12)
    github
    if onClose == nil { Button("Try it without a computer") { demo.wrappedValue = .demo() }.buttonStyle(.panel(isWide: true)) }
  }

  /// The computer is in no slash-rc account.
  @ViewBuilder private func asks(_ words: String) -> some View {
    if let account = phone.account {
      Title("Add this computer to \(account.person.map { "\($0.name.cut(40))'s" } ?? "your") account?")
      Text(verbatim: words).style(Theme.digits, bold: true).foregroundStyle(Theme.ink)
      Say("Add it only if you have just typed **/\u{2060}slash\u{2060}-\u{2060}rc cloud** on a computer of yours, and it shows the same two words under the code.", isLoud: true)
      if account.person != nil { Button("Add it") { phone.add() }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8) } else { Ways(account: account, isMain: true) { phone.add(with: $0) } }
      Button("No", action: phone.stopPairing).buttonStyle(.panel(isWide: true))
      Say(verbatim: "\(account.person.map { "You're signed in as \($0.words). " } ?? "")Next, this phone shows a number, and you type it on the computer. You don't need the computer's browser for any of it.")
      if account.person == nil { Terms() }
    }
  }

  /// Nothing is paired yet: signing in comes first, and the way by a computer's code below it.
  @ViewBuilder private func start(_ problem: String?) -> some View {
    if let account = phone.account {
      if phone.door != nil && phone.door?.guest == nil || phone.before != nil { Entering(onBack: phone.stopWaiting) } else {
        Title("All your computers on this phone")
        if let problem { Problem(problem) }
        if account.person != nil {
          Say("Let this phone in once. From then on it finds your computers by itself, on any network.", isLoud: true)
          Button("Show a number") { Task { await phone.wantNumber() } }.buttonStyle(.panel(.main, isWide: true))
        } else {
          Say("Sign in, then let this phone in once. From then on it finds your computers by itself, on any network.", isLoud: true)
          Ways(account: account, isMain: true) { way in Task { await phone.wantNumber(with: way) } }
          Terms()
        }
        Rule().padding(.vertical, 8)
        Say("**Is there a code on your computer's screen?** Scan it instead. To get one, type **/\u{2060}slash\u{2060}-\u{2060}rc cloud** in a session there.", isLoud: true)
        Button("Scan the code") { isScanning = true }.buttonStyle(.panel(isWide: true))
        Button("Try it without a computer") { demo.wrappedValue = .demo() }.buttonStyle(.panel(isWide: true))
        Folded("Other ways") {
          paste
          Say("Without an account, on the same Wi-Fi: type **/\u{2060}slash\u{2060}-\u{2060}rc pair** in a session on your computer, and scan its code.")
          Say("In Codex, type a **$** in place of the slash.")
          github
        }
        // The way out of the account. There is no Connections page without a computer.
        if account.person != nil || account.gone != nil || account.problem != nil {
          if account.person != nil { NameOffer(account: account) }
          PeoplePart(account: account).padding(.top, 16)
          AccountPart(account: account).padding(.top, 16)
        }
      }
    }
  }

  private var github: some View {
    Linked(before: "No slash-rc yet? It's free, for Claude Code, Codex, OpenCode and other AI tools. ", name: "Get it on GitHub", address: "https://github.com/30h3/slash-rc")
  }

  @ViewBuilder private var paste: some View {
    let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
    layout {
      PasteButton(payloadType: String.self) { use($0.first ?? "") }
        .buttonBorderShape(.roundedRectangle(radius: Theme.control))
        .labelStyle(.titleAndIcon)
        .tint(Theme.computer)
      Text("Or copy the pairing link there, and paste it here.").style(Theme.second)
    }
    .padding(.top, 4)
  }

  @ViewBuilder private func number(_ digits: String) -> some View {
    title("Let this phone in")
    Text("Type this number on your computer. It shows that this phone, and nobody in between, scanned the code.")
    Text(verbatim: "\(digits.prefix(3)) \(digits.dropFirst(3))")
      .style(Theme.digits, bold: true, mono: true)
      .lineLimit(1)
      .minimumScaleFactor(0.5)
      .foregroundStyle(Theme.ink)
      .accessibilityLabel(Text(verbatim: digits.map(String.init).joined(separator: " ")))
    Text("In the session where you typed /\u{2060}slash\u{2060}-\u{2060}rc cloud:")
    Command(text: Exact("/slash-rc confirm \(digits)"))
      .padding(.horizontal, 14)
      .padding(.vertical, 12)
      .background(Theme.computer, in: .rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
    Text("In Codex, type a **$** in place of the slash. Or in another terminal:")
    Text(verbatim: "~/.slash-rc/slash-rc confirm \(digits)").style(Theme.second, mono: true).foregroundStyle(Theme.ink)
    Text("Waiting for your computer…")
    Button("Cancel", action: phone.stopPairing).buttonStyle(.panel(isWide: true)).padding(.top, 8)
  }
}

private extension Phone.Pairing? {
  /// There is nothing going on that could end well.
  var isOver: Bool { if case .talking = self { false } else if case .again = self { false } else if case .number = self { false } else { true } }
}

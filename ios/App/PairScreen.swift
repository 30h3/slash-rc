import SlashRCKit
import SwiftUI

/// Pairing with a computer, by the code that it shows. `onClose`: this phone has a computer already, and this lies over its sessions.
struct PairScreen: View {
  let onClose: (() -> Void)?
  @Environment(Phone.self) private var phone
  @State private var code = ""
  @State private var problem: String?
  @State private var isScanning = false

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
          case nil: how(problem ?? phone.trouble)
          case .failed(let why, again: false, _): how(why)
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
          }
        }
        .style(Theme.body)
        .foregroundStyle(Theme.soft)
        .tint(Theme.callWords)
        .padding(.horizontal, Theme.side)
        .padding(.vertical, 24)
        .frame(maxWidth: 480 + 2 * Theme.side, alignment: .leading)
        .frame(maxWidth: .infinity)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Theme.paper)
    .fullScreenCover(isPresented: $isScanning) { ScanScreen(onCode: use) { isScanning = false } }
    .onChange(of: phone.pairing) { old, new in
      switch new {
      case .number(let digits, _): announce("Type this number on your computer: \(digits.map(String.init).joined(separator: " "))")
      case nil where !old.isOver && phone.computers.contains { $0.live || $0.status.state == .connecting }: onClose?()
      default: break
      }
    }
  }

  private func use(_ text: String) {
    isScanning = false
    guard Phone.isCode(text) else { return problem = "That isn't a pairing link. Copy the whole link, up to its last character." }
    (code, problem) = (text, nil)
    phone.pair(text)
  }

  private func title(_ words: LocalizedStringKey) -> some View {
    Text(words).style(Theme.title, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private func how(_ problem: String?) -> some View {
    title(onClose == nil ? "This phone isn't paired" : "Pair another computer")
    if let problem { Problem(problem) }
    Text("On your computer, type **/slash-rc pair** in a session, then scan the QR code it shows. The phone has to be on the same Wi-Fi.").foregroundStyle(Theme.ink)
    Text("To reach it from anywhere, type **/slash-rc cloud pair**.").foregroundStyle(Theme.ink)
    Text("In Codex, type a **$** in place of the slash.")
    Button("Scan the code") { isScanning = true }.buttonStyle(.panel(.main, isWide: true)).padding(.top, 8)
    HStack(spacing: 12) {
      PasteButton(payloadType: String.self) { use($0.first ?? "") }
        .buttonBorderShape(.roundedRectangle(radius: Theme.control))
        .labelStyle(.titleAndIcon)
        .tint(Theme.computer)
      Text("Or copy the pairing link there, and paste it here.").style(Theme.second)
    }
    .padding(.top, 4)
    Rule().padding(.top, 12)
    Text("No slash-rc yet? It's free, for Claude Code, Codex, OpenCode and other AI tools. [Get it on GitHub](https://github.com/30h3/slash-rc)").style(Theme.second)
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
    Text("In the session where you typed /slash-rc cloud:")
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

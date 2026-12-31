import SlashRCKit
import SwiftUI
import UIKit

/// "Report ada", where somebody else's sessions are.
struct ReportButton: View {
  let name: String
  @Environment(\.show) private var show

  var body: some View {
    Button { show(.report(name)) } label: { Text(verbatim: "Report \(name)") }.buttonStyle(.panel(isWide: true))
  }
}

/// A mail about somebody, which whoever reports them sends themselves, and blocking them as well.
struct ReportSheet: View {
  let name: String
  @Environment(Phone.self) private var phone
  @Environment(\.demo) private var demo
  @State private var hasNoMail = false
  @State private var isCopied = false
  @State private var asks = false

  var body: some View {
    let account = phone.account, me = account?.person?.handle
    Sheet(title: "Report @\(name)") {
      if demo.wrappedValue != nil { Say(verbatim: "\(name) is made up. This only shows how it works.", isLoud: true) }
      Say(verbatim: Report.why, isLoud: true)
      VStack(alignment: .leading, spacing: 10) {
        Button("Write a mail") {
          let mail = Report(of: name, from: me).mail
          Task { hasNoMail = !(await UIApplication.shared.open(mail)) }
        }
        .buttonStyle(.panel(.main, isWide: true))
        Say("It opens with the user names filled in. Nothing is sent until you send it.")
        if hasNoMail { Problem(Report.noMail) }
      }
      VStack(alignment: .leading, spacing: 10) {
        Say(verbatim: Report.otherwise)
        Text(verbatim: Report.address).style(Theme.body, bold: true).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.5).textSelection(.enabled) // in one line: its hyphen isn't one of a line's end
        Button(isCopied ? "Copied" : "Copy the address") {
          UIPasteboard.general.string = Report.address
          isCopied = true
          announce("Copied")
        }
        .buttonStyle(.panel(isWide: true))
      }
      if let people = account?.people, me != nil { block(people) } else if demo.wrappedValue == nil, account != nil {
        Say(verbatim: "To block \(name) as well, sign in to your account, under Connections.")
      }
    }
    .task { if me != nil { await account?.people.look() } }
  }

  @ViewBuilder private func block(_ people: People) -> some View {
    Part(Text(verbatim: "Block @\(name) as well")) {
      if people.isBlocked(name) { Say(verbatim: "@\(name) is blocked.", isLoud: true) } else {
        Say(verbatim: People.blocking)
        if let problem = people.problem { Problem(problem) }
        Button("Block") { asks = true }.buttonStyle(.panel(.danger, isWide: true)).disabled(people.busy.contains(people.named(name).id))
      }
    }
    .alert(Text(verbatim: "Block @\(name)?"), isPresented: $asks) {
      Button("Block", role: .destructive) {
        Task { if await people.does(.block, people.named(name)) { announce("@\(name) is blocked.") } }
      }
      Button("Cancel", role: .cancel) {}
    } message: { Text(verbatim: People.blocking) }
  }
}

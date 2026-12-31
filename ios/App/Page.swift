import SlashRCKit
import SwiftUI

/// What lies over the lists and the sessions, one at a time.
enum Opened: Identifiable, Equatable {
  case settings, add, pair, number, phone
  /// Of the session on the screen: who may watch it, another name, another model.
  case share, rename, model
  case renameComputer(Computer.ID)
  /// One's own user name, and asking somebody by theirs.
  case name, ask
  /// Somebody one is connected with, by the id of the connection. `letGuest`: with the number that they have. `wait`: with one of this phone's, at the door of whoever has this user name.
  case person(String), letGuest(String), wait(String)
  /// Somebody who was let in at a computer of one's own, and somebody else's computer.
  case guest(Computer.ID, String), visited(Computer.ID)
  /// Telling slash-rc about whoever has this user name.
  case report(String)
  /// `isAway`: somebody has asked for "Use it away from home" there.
  case computer(Computer.ID, isAway: Bool)
  /// A phone or a chat app that is connected to that computer.
  case thing(Computer.ID, String)
  /// "Manage studio from this phone"
  case own(Computer.ID)

  var id: String { "\(self)" }
}

/// Puts a page over what is there, or in place of the one that is, or takes it away.
struct Show {
  var page: Binding<Opened?> = .constant(nil)
  @MainActor func callAsFunction(_ new: Opened?) { page.wrappedValue = new }
}

extension EnvironmentValues {
  @Entry var show = Show()
}

/// How such a page looks: a title, a cross, and what it is about.
struct Sheet<Content: View>: View {
  let title: String
  @ViewBuilder let content: Content
  @Environment(\.show) private var show

  var body: some View {
    VStack(spacing: 0) {
      DemoMark()
      HStack(spacing: 8) {
        Text(verbatim: title).style(Theme.question, bold: true).foregroundStyle(Theme.ink).lineLimit(2).accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        SignButton("xmark", "Close") { show(nil) }
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      ScrollView {
        VStack(alignment: .leading, spacing: 24) { content }
          .padding(.horizontal, Theme.side)
          .padding(.vertical, 20)
          .frame(maxWidth: 544, alignment: .leading)
          .frame(maxWidth: .infinity)
      }
      .scrollBounceBehavior(.basedOnSize)
      .overlay(alignment: .top) { Notices(top: 8) }
    }
    .background(Theme.panel)
  }
}

/// Words of a page: the loud ones in ink, the rest softer.
struct Say: View {
  private let words: Text
  private let isLoud: Bool

  init(_ words: LocalizedStringKey, isLoud: Bool = false) { (self.words, self.isLoud) = (Text(words), isLoud) }
  init(first: String, _ words: String) { (self.words, isLoud) = (Text(verbatim: first).bold() + Text(verbatim: words), false) }
  init(verbatim words: String, isLoud: Bool = false) { (self.words, self.isLoud) = (Text(verbatim: words), isLoud) }

  var body: some View { words.style(isLoud ? Theme.body : Theme.second).foregroundStyle(isLoud ? Theme.ink : Theme.soft).fixedSize(horizontal: false, vertical: true) }
}

/// What is to be typed at the computer.
struct Typed: View {
  let text: String
  init(_ text: String) { self.text = text }

  var body: some View {
    Command(text: Exact(text))
      .padding(.horizontal, 14)
      .padding(.vertical, 12)
      .background(Theme.computer, in: .rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.computerRule) }
  }
}

import SlashRCKit
import SwiftUI

/// What somebody who watches would like the session to have. It looks like a request, but for its edge: nothing waits for this.
struct SuggestionCard: View {
  let one: Suggestion
  let count: Int
  let conversation: Conversation
  @Environment(\.room) private var room
  @Environment(\.tall) private var tall
  @Environment(\.dynamicTypeSize) private var type
  @State private var from = Suggestion.From.them
  @State private var warning: String?
  @State private var problem: String?
  @State private var isAsking = false // what that command is
  @State private var settling = Settling()

  /// All that a tap goes by, but for what somebody chooses here.
  private var says: [String?] { [one.id, one.text, conversation.runs(one) ? "runs" : "is sent", isAsking ? "asks" : nil, warning, problem] }

  var body: some View {
    let isLow = room.isLow, runs = conversation.runs(one)
    VStack(alignment: .leading, spacing: 12) {
      Hug(most: isLow ? .infinity : tall * 0.4) {
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            words(runs)
            if isLow { choice(runs); buttons(runs) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize)
      }
      if !isLow { choice(runs); buttons(runs) }
    }
    .padding(14)
    .background(Theme.panel, in: .rect(cornerRadius: Theme.card))
    .overlay { RoundedRectangle(cornerRadius: Theme.card).strokeBorder(Theme.ink, lineWidth: 1.5) }
    .onChange(of: says, initial: true) { settling.see(says) }
    .onAppear { announce("\(one.user) suggests: \(one.text.cut(200))") }
    .task(id: one.id) {
      guard runs else { return }
      isAsking = true
      problem = (await conversation.loadMenu()).problem
      isAsking = false
      warning = conversation.menu?.commands.first { $0.name == one.command }?.warning
    }
  }

  @ViewBuilder private func words(_ runs: Bool) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        Text(runs ? "Run this in the session?" : "Send this to the session?").style(Theme.question, bold: true).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
        if count > 1 { Text(verbatim: "1 of \(count)").style(Theme.second).foregroundStyle(Theme.soft).fixedSize() }
      }
      Text(verbatim: "\(one.user) suggests").style(Theme.second).foregroundStyle(Theme.soft)
    }
    Text(verbatim: one.marked ?? one.text).style(Theme.body, mono: runs).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
    if one.marked != nil { Label { Say("Characters that can’t be seen are marked. They’re taken out before it’s sent.") } icon: { Sign("exclamationmark.triangle", Theme.wrong) } }
    if isAsking { Say("Asking your computer about this command…") }
    if let warning { Say(verbatim: warning, isLoud: true) }
    if let problem { Problem(problem) }
  }

  /// Whose words these are for the session.
  @ViewBuilder private func choice(_ runs: Bool) -> some View {
    if runs { Say("Commands run as yours.") } else {
      VStack(alignment: .leading, spacing: 8) {
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        let shape = RoundedRectangle(cornerRadius: Theme.control)
        layout {
          half(.them, "From \(one.user)")
          half(.me, "From me")
        }
        .fixedSize(horizontal: false, vertical: true)
        .clipShape(shape)
        .overlay { shape.strokeBorder(Theme.edge).allowsHitTesting(false) }
        Say(verbatim: from == .them ? "\(conversation.tool.who) is told that \(one.user) wrote it and you sent it on." : "It goes as if you had typed it.")
      }
    }
  }

  private func half(_ which: Suggestion.From, _ words: String) -> some View {
    Button { from = which } label: {
      HStack(spacing: 6) {
        if from == which { Sign("checkmark").imageScale(.small).fontWeight(.semibold) }
        Text(verbatim: words).style(Theme.body, bold: from == which).multilineTextAlignment(.center)
      }
      .foregroundStyle(from == which ? Theme.ink : Theme.soft)
      .padding(.horizontal, 8)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: Theme.hit, maxHeight: .infinity)
      .background(from == which ? Theme.said : .clear)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(from == which ? .isSelected : [])
  }

  private func buttons(_ runs: Bool) -> some View {
    let says = says
    return Both {
      Button("Dismiss") { act(says) { await conversation.dismiss(one) } }.buttonStyle(.panel(isWide: true))
      Button(runs ? "Run" : "Send") { act(says) { await conversation.accept(one, from: from, knows: warning != nil) } }.buttonStyle(.panel(.main, isWide: true)).disabled(isAsking)
    }
    .disabled(!conversation.ready || conversation.isDeciding(one))
  }

  /// A tap that comes as it appears, or as it changes, was meant for what was there before.
  private func act(_ seen: [String?], _ what: @escaping () async -> Reply) {
    guard settling.counts(on: seen) else { return }
    problem = nil
    Task {
      switch await what() {
      case .done: break
      case .asks(let words): warning = words
      case .failed(let words): problem = words
      }
    }
  }
}

/// The session's commands, above the box while somebody types "/". A tap runs one.
struct Commands: View {
  let conversation: Conversation
  let typed: String
  let hasMore: Bool
  let onRun: (SessionMenu.Command) -> Void
  let problem: String?
  @Environment(\.tall) private var tall
  @State private var trouble: String?
  @State private var settling = Settling() // the list can change under a finger as the computer answers

  var body: some View {
    let isBusy = conversation.session?.state != .idle, all = conversation.menu?.commands(for: typed) ?? [], says = (conversation.menu?.commands ?? []).map { "\($0.name) \($0.warning ?? "")" }
    VStack(alignment: .leading, spacing: 0) {
      Rule()
      if let problem = problem ?? trouble { Problem(problem).padding(.vertical, 8) }
      if hasMore { line("A command goes without anything after it from here. Like this it is a message.") } else if isBusy { line("Commands can run when the session is ready.") }
      if conversation.menu == nil { if trouble == nil { line("Asking your computer…") } } else if all.isEmpty {
        line(conversation.menu?.note == nil ? "No such command here. You can send it as a message all the same." : conversation.menu!.note!)
      } else {
        Hug(most: tall * 0.32) {
          ScrollView {
            VStack(alignment: .leading, spacing: 0) {
              ForEach(all) { command in
                Button { if settling.counts(on: says) { onRun(command) } } label: {
                  VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: "/\(command.name)").style(Theme.body).foregroundStyle(isBusy ? Theme.off : Theme.ink)
                    Text(verbatim: command.words).style(Theme.second).foregroundStyle(isBusy ? Theme.off : Theme.soft).lineLimit(2)
                  }
                  .multilineTextAlignment(.leading)
                  .frame(maxWidth: .infinity, minHeight: Theme.hit, alignment: .leading)
                  .padding(.vertical, 7)
                  .padding(.horizontal, 2)
                  .overlay(alignment: .bottom) { if command != all.last { Rule() } }
                }
                .buttonStyle(RowButton())
                .disabled(isBusy || !conversation.ready)
                .accessibilityElement(children: .combine)
              }
            }
          }
          .scrollBounceBehavior(.basedOnSize)
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Commands")
    .onChange(of: says, initial: true) { settling.see(says) }
    .task { trouble = (await conversation.loadMenu()).problem }
  }

  private func line(_ words: String) -> some View { Text(verbatim: words).style(Theme.second).foregroundStyle(Theme.soft).fixedSize(horizontal: false, vertical: true).padding(.vertical, 10).padding(.horizontal, 2) }
}

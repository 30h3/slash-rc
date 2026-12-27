import SlashRCKit
import SwiftUI

/// Calls of tools, one after another, in one box: how many and the latest. It opens to every one of them and what came out.
struct Steps: View {
  let calls: [Record]
  let conversation: Conversation
  @Binding var opened: Set<String>
  let place: Reading

  var body: some View {
    VStack(spacing: 0) {
      if calls.count == 1 { Step(call: calls[0], conversation: conversation, place: place, isOpen: isOpen(calls[0].id)) } else {
        let all = isOpen("steps-\(calls[0].id)"), failed = calls.count { $0.sign == .failed }, isRunning = calls.contains { $0.sign == .running }
        StepRow(
          sign: isRunning ? .running : failed > 0 ? .failed : .done, count: calls.count, call: all.wrappedValue ? nil : calls.last,
          state: isRunning ? "Running" : failed > 0 ? "\(failed) failed" : "", isOpen: all)
        if all.wrappedValue {
          ForEach(calls) { call in
            Rule()
            Step(call: call, conversation: conversation, place: place, isOpen: isOpen(call.id))
          }
        }
      }
    }
    .clipShape(.rect(cornerRadius: Theme.control))
    .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.rule) }
  }

  private func isOpen(_ id: String) -> Binding<Bool> {
    Binding { opened.contains(id) } set: {
      place.hold()
      if $0 { opened.insert(id) } else { opened.remove(id) }
    }
  }
}

private struct StepRow: View {
  let sign: Record.Sign
  var count = 1
  let call: Record?
  let state: String
  @Binding var isOpen: Bool

  var body: some View {
    Button { isOpen.toggle() } label: {
      HStack(spacing: 8) {
        Group {
          switch sign {
          case .running: Dot(kind: .busy)
          case .done: Sign("checkmark", Theme.well)
          case .failed: Sign("xmark", Theme.wrong)
          case .stopped: Sign("stop", Theme.soft)
          }
        }
        .fontWeight(.bold)
        .frame(minWidth: 18)
        if count > 1 { Text(verbatim: "\(count) steps").style(Theme.second, bold: true).layoutPriority(1) }
        if let call {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: call.name.inPlace).style(Theme.second, bold: true).layoutPriority(1)
            Text(verbatim: call.summary.inPlace).style(Theme.second, mono: true)
          }
        }
        Spacer(minLength: 0)
        if !state.isEmpty { Text(verbatim: state).style(Theme.note).foregroundStyle(sign == .failed ? Theme.wrong : Theme.soft).layoutPriority(1) }
        Sign("chevron.right", Theme.soft).imageScale(.small).fontWeight(.semibold).rotationEffect(.degrees(isOpen ? 90 : 0))
      }
      .lineLimit(1)
      .font(Theme.second.font())
      .foregroundStyle(Theme.ink)
      .padding(.horizontal, 12)
      .frame(minHeight: Theme.hit)
    }
    .buttonStyle(RowButton())
    .accessibilityElement(children: .combine)
    .accessibilityValue(isOpen ? "Open" : "Closed")
  }
}

private struct Step: View {
  let call: Record
  let conversation: Conversation
  let place: Reading
  @Binding var isOpen: Bool
  @State private var whole: String?
  @State private var isLoading = false

  var body: some View {
    StepRow(sign: call.sign, call: call, state: call.became, isOpen: $isOpen)
    if isOpen {
      Hug(most: 340) {
        ScrollView {
          Command(text: Exact(whole ?? call.output), style: Theme.second).padding(.horizontal, 14).padding(.vertical, 10)
        }
        .scrollBounceBehavior(.basedOnSize)
      }
      .background(Theme.computer)
      if call.hasMore, whole == nil {
        Button("Show all output") {
          isLoading = true
          Task {
            let output = await conversation.output(of: call)
            place.hold()
            (whole, isLoading) = (output, false)
          }
        }
        .buttonStyle(.panel(style: Theme.second))
        .disabled(isLoading)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
}

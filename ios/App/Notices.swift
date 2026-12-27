import SlashRCKit
import SwiftUI

/// What the app has to say for a moment. A notice lies over the page, so a tap puts it away, and opens the session it is about.
struct Notices: View {
  @Binding var covered: CGFloat // how far down
  @Environment(Phone.self) private var phone
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    VStack(spacing: 8) {
      ForEach(phone.toasts) { toast in
        Button {
          phone.dismiss(toast)
          if let place = toast.place { phone.place = place }
        } label: {
          HStack(alignment: .firstTextBaseline, spacing: 10) {
            if toast.isError { Sign("exclamationmark.triangle", Theme.wrong) }
            VStack(alignment: .leading, spacing: 1) {
              Text(verbatim: toast.title).style(Theme.body, bold: true)
              if !toast.text.isEmpty { Text(verbatim: toast.text).style(Theme.second) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          .foregroundStyle(Theme.ink)
          .multilineTextAlignment(.leading)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .background(Theme.panel, in: .rect(cornerRadius: Theme.control))
          .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(toast.isError ? Theme.wrong : Theme.ink, lineWidth: 1.5) }
        }
        .buttonStyle(RowButton(radius: Theme.control))
        .accessibilityElement(children: .combine)
        .accessibilityHint(toast.place == nil ? "Puts this away" : "Opens the session")
        .transition(still ? .opacity : .opacity.combined(with: .offset(y: -6)))
        .onAppear { announce("\(toast.title). \(toast.text)") }
      }
    }
    .onGeometryChange(for: CGFloat.self) { [isEmpty = phone.toasts.isEmpty] in isEmpty ? 0 : $0.frame(in: .global).maxY } action: { covered = $0 }
    .frame(maxWidth: 480)
    .padding(.horizontal, 12)
    .padding(.top, 68)
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    .animation(.easeOut(duration: 0.26), value: phone.toasts)
  }
}

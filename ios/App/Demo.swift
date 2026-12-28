import SlashRCKit
import SwiftUI

extension EnvironmentValues {
  /// The phone that the demo shows in place of this one. Setting it begins the demo, and nil ends it.
  @Entry var demo: Binding<Phone?> = .constant(nil)
}

/// On top of every screen of the demo: that it is one, and the way out.
struct DemoMark: View {
  @Environment(\.demo) private var demo

  var body: some View {
    if demo.wrappedValue != nil {
      HStack(spacing: 8) {
        Text("**Demo.** Nothing here is real.").style(Theme.second).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading)
        Button("Leave") { demo.wrappedValue = nil }.buttonStyle(.panel(.text, style: Theme.second)).accessibilityLabel("Leave the demo")
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 8)
      .background(Theme.said)
      .dynamicTypeSize(...DynamicTypeSize.accessibility1) // as the bar below it
    }
  }
}

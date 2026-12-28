import SlashRCKit
import SwiftUI

@main
struct SlashRCApp: App {
  @UIApplicationDelegateAdaptor private var delegate: Delegate
  @State private var demo: Phone?
  @State private var isLow = false // a phone held sideways, with its keyboard open: that leaves room for the box and little else
  @Environment(\.scenePhase) private var phase

  private var phone: Phone { delegate.phone }

  var body: some Scene {
    WindowGroup {
      VStack(spacing: 0) {
        if !isLow { DemoMark() }
        Home().id(demo == nil)
      }
      .onGeometryChange(for: Bool.self) { $0.size.height < 250 } action: { isLow = $0 }
      .environment(demo ?? phone)
      .environment(\.demo, Binding { demo } set: { new in
        demo?.end()
        demo = new
      })
      .onAppear(perform: phone.start)
      .onChange(of: phone.calls) { // a real session needs somebody
        demo?.end()
        demo = nil
      }
    }
    .onChange(of: phase) {
      Cover.set(phase == .background)
      switch phase {
      case .active: phone.setVisible(true)
      case .background:
        phone.setVisible(false)
        finish { try? await Task.sleep(for: .seconds(3)) } // until the computers have heard that nobody is looking any more
      default: break
      }
    }
  }
}

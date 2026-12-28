import SlashRCKit
import SwiftUI

@main
struct SlashRCApp: App {
  /// The computer lists it as "iPhone app": the same iPhone can be paired with its browser too, which says "iPhone web".
  @State private var phone = Phone(name: "\(UIDevice.current.model) app", keys: Sealed(Keychain(service: "ai.slash-rc.app"), with: .libraryDirectory.appending(path: "seal")))
  @State private var demo: Phone?
  @State private var isLow = false // a phone held sideways, with its keyboard open: that leaves room for the box and little else
  @Environment(\.scenePhase) private var phase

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

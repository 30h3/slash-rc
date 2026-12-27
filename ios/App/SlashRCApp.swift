import SlashRCKit
import SwiftUI

@main
struct SlashRCApp: App {
  @State private var phone = Phone(name: UIDevice.current.name, keys: Sealed(Keychain(service: "ai.slash-rc.app"), with: .libraryDirectory.appending(path: "seal")))
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      Home().environment(phone).onAppear(perform: phone.start)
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

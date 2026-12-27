import SlashRCKit
import SwiftUI

@main
struct SlashRCApp: App {
  @State private var phone: Phone = {
    let keys = Keychain(service: "ai.slash-rc.app")
    try? keys.forget(unless: .libraryDirectory.appending(path: "installed")) // while the phone is locked it can't, and the next start will
    return Phone(name: UIDevice.current.name, keys: keys)
  }()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      Home().environment(phone).onAppear(perform: phone.start)
    }
    .onChange(of: phase) {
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

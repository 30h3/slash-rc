import SwiftUI
import UIKit

// What only the phone's own system can do.

/// The app's page in Settings, where the camera and the local network can be allowed.
func openSettings() {
  UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!)
}

/// Lets the app work on for a moment after it has left the screen.
func finish(_ work: @escaping () async -> Void) {
  let id = UIApplication.shared.beginBackgroundTask()
  Task {
    await work()
    UIApplication.shared.endBackgroundTask(id)
  }
}

/// The swipe from the left edge goes back a screen. The system turns it off along with its bar.
struct SwipeBack: UIViewControllerRepresentable {
  func makeUIViewController(context: Context) -> Holder { Holder() }
  func updateUIViewController(_ holder: Holder, context: Context) {}

  final class Holder: UIViewController, UIGestureRecognizerDelegate {
    override func didMove(toParent parent: UIViewController?) {
      super.didMove(toParent: parent)
      navigationController?.interactivePopGestureRecognizer?.delegate = self
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool { navigationController.map { $0.viewControllers.count > 1 } ?? false }
  }
}

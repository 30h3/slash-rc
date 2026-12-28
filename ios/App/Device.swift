import SafariServices
import SwiftUI
import UIKit

// What only the phone's own system can do.

/// The app's page in Settings, where the camera and the local network can be allowed.
func openSettings() {
  UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!)
}

/// The one below it, for its notifications.
func openNotificationSettings() {
  UIApplication.shared.open(URL(string: UIApplication.openNotificationSettingsURLString)!)
}

/// Lets the app work on for a moment after it has left the screen.
func finish(_ work: @escaping () async -> Void) {
  let id = UIApplication.shared.beginBackgroundTask()
  Task {
    await work()
    UIApplication.shared.endBackgroundTask(id)
  }
}

/// iOS keeps a picture of an app's last screen on the phone's disk, for the list of open apps. Conversations are only ever in memory, so
/// this lies over everything before it takes one: it looks as the app does while it starts.
@MainActor
enum Cover {
  private static var window: UIWindow?

  static func set(_ isOn: Bool) {
    guard isOn, let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return window = nil }
    let cover = UIWindow(windowScene: scene)
    cover.windowLevel = .alert + 1
    cover.rootViewController = UIHostingController(rootView: Theme.paper.ignoresSafeArea())
    cover.isHidden = false
    window = cover
  }
}

/// A page on the web, in the system's own browser over the app's screens. That loads it, and the app learns nothing of what is on it.
struct Browser: UIViewControllerRepresentable {
  let url: URL // `https`: for some others the system would end the app
  let onDone: () -> Void

  func makeCoordinator() -> Coordinator { Coordinator(onDone) }
  func makeUIViewController(context: Context) -> SFSafariViewController {
    let browser = SFSafariViewController(url: url)
    // Apple withdrew both colours with iOS 26. On 27 the bar has those of the page.
    (browser.preferredBarTintColor, browser.preferredControlTintColor, browser.delegate) = (Theme.forSystem(Theme.paper), Theme.forSystem(Theme.ink), context.coordinator)
    return browser
  }
  func updateUIViewController(_ browser: SFSafariViewController, context: Context) {}

  final class Coordinator: NSObject, SFSafariViewControllerDelegate {
    private let onDone: () -> Void
    init(_ onDone: @escaping () -> Void) { self.onDone = onDone }
    func safariViewControllerDidFinish(_ browser: SFSafariViewController) { onDone() }
  }
}

/// Says when a finger comes down, wherever that is on the app's screens. It takes part in nothing.
struct Fingers: UIViewRepresentable {
  let onTouch: () -> Void

  func makeUIView(context: Context) -> Watch { Watch() }
  func updateUIView(_ watch: Watch, context: Context) { watch.finger.onTouch = onTouch }

  final class Watch: UIView {
    let finger = Finger()

    override func willMove(toWindow window: UIWindow?) {
      super.willMove(toWindow: window)
      finger.view?.removeGestureRecognizer(finger)
      window?.addGestureRecognizer(finger)
    }
  }

  final class Finger: UIGestureRecognizer {
    var onTouch = {}

    init() {
      super.init(target: nil, action: nil)
      (cancelsTouchesInView, delaysTouchesEnded) = (false, false)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      onTouch()
      state = .failed
    }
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

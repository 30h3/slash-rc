import SlashRCKit
import SwiftUI
import UserNotifications

/// What is there for as long as the app is: the phone's model, and what iOS and Apple do for its notifications. An app that was built without a
/// push service has none, and then nothing of that runs. The same goes for the slash-rc account and its service.
final class Delegate: NSObject, UIApplicationDelegate {
  /// The computer lists it as "iPhone app": the same iPhone can be paired with its browser too, which says "iPhone web".
  private(set) lazy var phone = Phone(
    name: "\(UIDevice.current.model) app",
    keys: Sealed(Keychain(service: "ai.slash-rc.app"), with: .libraryDirectory.appending(path: "seal")),
    bell: PushService(host: Self.built("PushHost"), key: Self.built("PushKey")).map { Bell($0, self, isDevelopment: Self.isDevelopment) },
    account: Account(Self.built("AccountService"), app: Self.built("CloudApp"), SignIn(), ways: Self.built("AppleSignIn") == "YES" ? [.apple, .github] : [.github]))

  private static func built(_ name: String) -> String { Bundle.main.object(forInfoDictionaryKey: name) as? String ?? "" }

  private static var isDevelopment: Bool {
    #if targetEnvironment(simulator)
    true
    #else
    PushService.isDevelopment(profile: Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) })
    #endif
  }

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    if phone.bell != nil { UNUserNotificationCenter.current().delegate = self } // later, and iOS wouldn't say which notification has opened the app
    Tray.empty()
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { phone.bell?.arrived(token) }
  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { phone.bell?.refused(error.localizedDescription) }
}

extension Delegate: Bell.System {
  func isAllowed() async -> Bool? {
    switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
    case .notDetermined: nil
    case .denied: false
    default: true
    }
  }

  func ask() async { _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) }

  func register() {
    #if targetEnvironment(simulator)
    phone.bell?.arrived(Data(repeating: 0xab, count: 32)) // Apple hears nothing of a simulated iPhone, and tests ring it themselves
    #else
    UIApplication.shared.registerForRemoteNotifications()
    #endif
  }

  func unregister() { UIApplication.shared.unregisterForRemoteNotifications() }
  func clear() { UNUserNotificationCenter.current().removeAllDeliveredNotifications() }
}

extension Delegate: UNUserNotificationCenterDelegate {
  // iOS promises no thread for these, and wants its answer on the main one: with `async` in place of `done` it would come on another.
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    let mark = Self.mark(notification), news = Bell.News(notification.request.content.body)
    nonisolated(unsafe) let done = done
    Task { @MainActor in done(phone.bell?.shows(mark, about: news) == true ? [.banner, .list, .sound] : []) }
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let mark = Self.mark(response.notification), came = response.notification.date, news = Bell.News(response.notification.request.content.body)
    nonisolated(unsafe) let done = done
    Task { @MainActor in
      phone.answer(mark, from: came, about: news)
      done()
    }
  }

  /// Which computer one is from.
  private nonisolated static func mark(_ notification: UNNotification) -> String { notification.request.content.userInfo["at"] as? String ?? "" }
}

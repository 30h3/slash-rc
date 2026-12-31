import AuthenticationServices
import SlashRCKit
import SwiftUI

/// What iOS shows somebody who signs in: a window of its browser, or Apple's own sheet. There is one at a time, and iOS closes what nobody holds.
final class SignIn: NSObject, Account.System {
  private var window: ASWebAuthenticationSession?
  private var sheet: ASAuthorizationController?
  private var waits: CheckedContinuation<String, any Error>?

  /// Not a private window: whoever is signed in at GitHub in Safari only has to say yes. iOS asks first, and names the site.
  func open(_ page: URL) async throws -> URL {
    let back = Account.back, way: ASWebAuthenticationSession.Callback = back.scheme == "https" ? .https(host: back.host() ?? "", path: back.path()) : .customScheme(back.scheme ?? "")
    let came = try await shown {
      let window = ASWebAuthenticationSession(url: page, callback: way) { @Sendable came, error in
        Task { @MainActor in self.ends(came?.absoluteString, error, isClosed: (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin) }
      }
      window.presentationContextProvider = self
      self.window = window
      if !window.start() { ends(nil, nil, isClosed: false) }
    }
    guard let address = URL(string: came) else { throw URLError(.badURL) }
    return address
  }

  /// Without a name and without an address: nobody here has a use for them.
  func askApple(nonce: String) async throws -> String {
    try await shown {
      let request = ASAuthorizationAppleIDProvider().createRequest()
      request.nonce = nonce
      let sheet = ASAuthorizationController(authorizationRequests: [request])
      (sheet.delegate, sheet.presentationContextProvider) = (self, self)
      self.sheet = sheet
      sheet.performRequests()
    }
  }

  private func shown(_ show: () -> Void) async throws -> String {
    defer { (window, sheet) = (nil, nil) }
    return try await withCheckedThrowingContinuation {
      waits = $0
      show()
    }
  }

  private func ends(_ came: String?, _ error: (any Error)?, isClosed: Bool) {
    let next = waits
    waits = nil
    if let came { next?.resume(returning: came) } else { next?.resume(throwing: isClosed ? Account.Closed() : error ?? URLError(.unknown)) }
  }

  private var front: UIWindow { UIApplication.shared.connectedScenes.lazy.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? UIWindow() }
}

extension SignIn: ASWebAuthenticationPresentationContextProviding {
  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { front }
}

extension SignIn: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { front }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
    ends((authorization.credential as? ASAuthorizationAppleIDCredential)?.authorizationCode.map { String(decoding: $0, as: UTF8.self) }, nil, isClosed: false)
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: any Error) {
    ends(nil, error, isClosed: (error as? ASAuthorizationError)?.code == .canceled)
  }
}

/// The ways to sign in, one button each. Apple's stands first and is no smaller than the other, as its rules want it.
struct Ways: View {
  let account: Account
  var only: [Account.Way]?
  var isMain = false // what somebody most likely wants here
  let action: (Account.Way) -> Void
  @Environment(\.colorScheme) private var scheme
  @ScaledMetric(relativeTo: .body) private var apple = 38.0 // the letters in Apple's button go by its height. At 78 its words fill a small iPhone

  var body: some View {
    let isBusy = account.doing == .signingIn
    ForEach(only ?? account.ways, id: \.self) { way in
      if way == .apple { AppleButton(isDark: scheme == .dark) { action(way) }.frame(height: min(max(52, apple), 78)).disabled(isBusy).id(scheme) } else {
        Button(isBusy ? "Signing in…" : "Continue with GitHub") { action(way) }.buttonStyle(.panel(isMain ? .main : .other, isWide: true)).disabled(isBusy)
      }
    }
  }
}

private struct AppleButton: UIViewRepresentable {
  let isDark: Bool
  let action: () -> Void

  func makeUIView(context: Context) -> ASAuthorizationAppleIDButton {
    let button = ASAuthorizationAppleIDButton(authorizationButtonType: .continue, authorizationButtonStyle: isDark ? .white : .black)
    button.cornerRadius = Theme.control
    button.addAction(UIAction { _ in action() }, for: .touchUpInside)
    return button
  }

  func updateUIView(_ button: ASAuthorizationAppleIDButton, context: Context) { button.isEnabled = context.environment.isEnabled }
}

/// What the account service's own page says to whoever signs in there. From here nobody sees that page.
struct Terms: View {
  var body: some View {
    Say("**The account can't open your sessions.** Only your own devices can.")
    Linked([("By signing in you agree to the ", nil), ("terms", "https://slash-rc.ai/terms"), (". What we keep is on the ", nil), ("privacy page", "https://slash-rc.ai/privacy"), (".", nil)])
  }
}

/// The slash-rc account: one for the app, for all computers. Who is signed in, and the ways out of it.
struct AccountPart: View {
  let account: Account
  @State private var asks = false

  var body: some View {
    Part(Text("Your account")) {
      Group {
        if let person = account.person {
          Text(verbatim: "Signed in as \(person.words).")
          Text("Signing out here unpairs nothing, and your computers stay in the account.")
          Linked(before: "Your computers are listed on ", name: "your account's page", address: account.page.absoluteString, after: ", where you can also remove one.")
        } else {
          if account.gone != nil { Text("Your account is deleted. Your computers stop using Cloud within minutes, or within three days if they can't reach us.") }
          switch account.gone?.by {
          case .github: Linked(before: "GitHub still lists slash-rc Cloud among the apps that you let in. You can ", name: "take it off there", address: "https://github.com/settings/applications", after: ".")
          case .apple: Linked(before: "Apple still lists slash-rc among the apps that you use with your Apple Account. You can take it off there: ", name: "Apple says how", address: "https://support.apple.com/en-us/102571", after: ".")
          case nil: EmptyView()
          }
          if account.gone == nil { Text("Signed in, this phone can let in another one by a number, and add a computer by its code. At home, slash-rc works without an account.") }
        }
      }
      .style(Theme.second)
      .foregroundStyle(Theme.ink)
      if let problem = account.problem { Problem(problem) }
      if account.person == nil {
        Ways(account: account) { way in Task { await account.signIn(with: way) } }
        Terms()
      } else {
        let isBusy = account.doing != nil
        Button("Sign out") { Task { await account.signOut() } }.buttonStyle(.panel(isWide: true)).disabled(isBusy).padding(.top, 8)
        Button(account.doing == .deleting ? "Deleting…" : "Delete account") { asks = true }.buttonStyle(.panel(.danger, isWide: true)).disabled(isBusy).padding(.top, 8)
      }
    }
    .onAppear { account.places += 1 }
    .onDisappear { account.places -= 1 }
    .onChange(of: account.person) { announce(account.person.map { "Signed in as \($0.words)." } ?? (account.gone == nil ? "Signed out." : "Your account is deleted.")) }
    .alert("Delete your account?", isPresented: $asks) {
      Button("Delete it", role: .destructive) { Task { await account.delete() } }
      Button("Keep it", role: .cancel) {}
    } message: {
      Text("Your computers stop using Cloud within minutes, or within three days if they can't reach us. At home everything goes on.\n\nAll that your account's page shows goes at once, and you're signed out everywhere. Fingerprints that only we can make stay. For 90 days: of your user names, so that nobody passes for you, and you can't have them back in that time either; and of you, with the days on which you picked them. With whoever has blocked you or said no to you: of you, so that this holds if you sign up again. For up to 30 days Cloudflare can still bring back earlier states of our database.")
    }
  }
}

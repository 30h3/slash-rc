import Foundation
import Testing
@testable import SlashRCKit

/// Nobody is there: whatever it opens is closed at once.
@MainActor private final class Nobody: Account.System {
  func open(_ page: URL) async throws -> URL { throw Account.Closed() }
  func askApple(nonce: String) async throws -> String { throw Account.Closed() }
}

// What goes between the app, a computer and the account service is in ios/test/account.test.mjs.
@Suite("the slash-rc account") @MainActor struct AccountTests {
  private let at = "https://account.example.org", token = String(repeating: "A", count: 43)

  private func started(with entry: JSON?) throws -> Account {
    let keys = MemoryKeys(), account = try #require(Account(at, app: "https://app.example.org", Nobody())), phone = Phone(name: "Phone", keys: keys, account: account)
    if let entry { keys.save(Data(entry.bytes), as: Account.entry) }
    phone.start()
    return account
  }

  @Test("the challenge is the one of RFC 7636, appendix B") func challenge() {
    #expect(Account.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
  }

  @Test("what was kept is somebody's sign-in only if all of it is there") func kept() throws {
    let whole: JSON = ["v": 1, "at": .text(at), "token": .text(token), "name": "octocat", "by": "github"]
    #expect(try started(with: whole).person == Account.Person(name: "octocat", by: .github))
    #expect(try started(with: whole.with("by", "somebody new")).person?.words == "octocat")
    for (name, value) in [("at", "https://account.example.org.example.com"), ("token", "short"), ("name", nil), ("token", nil), ("at", nil)] as [(String, JSON?)] {
      #expect(try started(with: whole.with(name, value ?? .null)).person == nil, "\(name)")
    }
    #expect(try started(with: nil).person == nil)
  }

  @Test("where a computer sends somebody to sign in holds until it says something else, and isn't kept") func signIn() throws {
    let said = Cloud(["on": false, "mine": false, "state": "off", "text": "Not yet.", "signIn": .text(at)])!
    #expect(said.signIn == at && said.kept.signIn == "" && said.json["signIn"].isNull)
  }
}

import Testing
@testable import SlashRCKit

/// The code of a computer that is in no account yet: it has a third part. The values are those of docs/cloud/protocol.md and of test/names.test.mjs.
@MainActor
@Suite("Codes")
struct PairCodeTests {
  static let app = "https://app.example.org", code = "#c=1.rrrrrrrrrrrrrrrrrrrrrr.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

  @Test("what a computer in no account is called, and what brings it into one, are as the paper has them")
  func third() throws {
    let code = try #require(PairCode("\(Self.app)/\(Self.code).h9-Fh4Aa")), key = try #require(code.computer)
    #expect(code.claim == "cf4jdVewBlYP9R3hZvSpEB5aP8oXz2-qttvvCYCYGSg")
    #expect(Account.challenge(for: code.claim) == "2ElCwoMh5DiWaMOi5K4rk8HnEyf2S28uu0Mx26G5rRE")
    #expect(Words.computer(key) == "modern telescope")
    let plain = try #require(PairCode("\(Self.app)/\(Self.code)"))
    #expect(plain.computer == nil && plain.id == code.id && plain.room == code.room)
  }

  @Test("a computer has the words here that it has always had", arguments: [
    ("AAAHBwcH", "agile accordion"), ("__8HBwcH", "zippy zebra"), ("A0UHBwcH", "amber falcon"), ("Af4HBwcH", "airy wombat"), ("gEAHBwcH", "marble eagle"), ("11qYAYKx", "subtle hammock"),
  ])
  func words(key: String, words: String) { #expect(Words.computer(key) == words) }

  @Test("a third part that isn't eight characters is left out, as in the web app", arguments: [".h9-Fh4A", ".h9-Fh4Aah", ".h9-Fh4A%", "."])
  func odd(end: String) throws { #expect(try #require(PairCode("\(Self.app)/\(Self.code)\(end)")).computer == nil) }

  @Test("a code that came without an address belongs to this app, and can't bring another one along")
  func fragment() {
    #expect(PairCode(Self.code, of: Self.app)?.origin == Self.app)
    for text in ["https://app.example.net/\(Self.code)", "@app.example.net/\(Self.code)", ".example.net/\(Self.code)", "\(Self.code) https://app.example.net/\(Self.code)", "\(Self.code)\n", ""] {
      #expect(PairCode(text, of: Self.app) == nil, "\(text)")
    }
  }
}

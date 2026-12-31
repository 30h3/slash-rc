import Foundation

/// Telling slash-rc about somebody: a mail that the person writes and sends themselves, in the app that they have for that. This app sends nothing.
public struct Report: Sendable, Equatable {
  public static let address = "hello@slash-rc.ai"
  /// Why it has to be told. Nobody but the two sides can read a session.
  public static let why = "Tell us what happened, and we’ll look into it and answer you. We can’t read sessions or suggestions, so we know only what you write."
  public static let otherwise = "No mail on this phone? Write to this address from anywhere, and say whom it is about."
  public static let noMail = "This iPhone couldn’t open an app for mail. Copy the address, and write from wherever you have mail."

  /// Their user name, and the one of whoever reports them, if they are signed in.
  public let whom: String
  public let from: String?

  public init(of whom: String, from: String?) { (self.whom, self.from) = (whom.asUser, from) }

  public var subject: String { "Report: @\(whom)" }
  public var body: String {
    """
    I want to report @\(whom).
    \(from.map { "My user name: @\($0)" } ?? "My user name, if I have one: ")

    What happened, and when:


    """
  }

  /// What opens the mail, filled in.
  public var mail: URL {
    func coded(_ words: String) -> String { words.replacingOccurrences(of: "\n", with: "\r\n").addingPercentEncoding(withAllowedCharacters: .alphanumerics)! }
    return URL(string: "mailto:\(Self.address)?subject=\(coded(subject))&body=\(coded(body))")!
  }
}

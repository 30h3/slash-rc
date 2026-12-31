import CryptoKit
import Foundation

/// The server that passes notifications on to Apple, as this app was built with it: where it is, and the key that addresses are sealed for.
/// docs/push.md has the format, and test/support/push-phone.mjs makes the same in another language.
public struct PushService: Sendable, Equatable {
  public let host: String
  package let line: String // the key as push/keys.mjs says it: its number, a dot, and 65 bytes
  private let number: UInt8
  private let point: Bytes

  /// Nil if the app was built without one of the two, or with something else in its place: then it has no notifications.
  public init?(host: String, key line: String) {
    guard host.wholeMatch(of: /[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/) != nil, let m = line.wholeMatch(of: /([0-9]{1,3})\.([A-Za-z0-9_\-]+)/) else { return nil }
    guard let number = UInt8(m.1), let point = Bytes(b64u: String(m.2)), (try? P256.KeyAgreement.PublicKey(x963Representation: point)) != nil else { return nil }
    (self.host, self.line, self.number, self.point) = (host, line, number, point)
  }

  /// An address for one computer, by the key that this one signs with. It can ring this phone with it, and nobody else can, and it can't tell where
  /// that goes. `mark` comes back with each notification. `isDevelopment`: Apple has a place of its own for apps from Xcode. `asGuest`: it is somebody else's
  /// computer. It gets an address of the second kind, which can only say that somebody shares a session, and which nobody can turn into one of the first.
  func address(for computer: Bytes, asGuest: Bool, token: Bytes, mark: Bytes, isDevelopment: Bool, at now: Date, own: P256.KeyAgreement.PrivateKey = .init()) throws -> String {
    let phones = own.publicKey.x963Representation, theirs = try P256.KeyAgreement.PublicKey(x963Representation: point)
    let kind = asGuest ? 2 : 1
    let bits = try own.sharedSecretFromKeyAgreement(with: theirs)
      .hkdfDerivedSymmetricKey(using: SHA256.self, salt: phones + point, sharedInfo: Data("slash-rc push \(kind)".utf8), outputByteCount: 44).withUnsafeBytes(Bytes.init)
    let day = UInt16(clamping: Int(now.timeIntervalSince1970 / 86400) - 20454) // from the first of 2026 on. A phone's clock can be before that
    let said = [isDevelopment ? 1 : 0, UInt8(day >> 8), UInt8(day & 255)] + SHA256.hash(data: computer).prefix(16) + mark + token
    let box = try AES.GCM.seal(said, using: SymmetricKey(data: bits[..<32]), nonce: AES.GCM.Nonce(data: bits[32...]))
    return "https://\(host)/\(kind)/\((Bytes([number]) + phones + box.ciphertext + box.tag).b64u)"
  }

  /// Whether an app is one from Xcode, by the profile that it was signed with: a file in it, with a property list between other things. One from the
  /// App Store or TestFlight has no such file.
  public static func isDevelopment(profile: Data?) -> Bool {
    guard let profile, let from = profile.range(of: Data("<plist".utf8)), let to = profile.range(of: Data("</plist>".utf8), in: from.upperBound..<profile.endIndex) else { return false }
    let list = try? PropertyListSerialization.propertyList(from: profile[from.lowerBound..<to.upperBound], format: nil) as? [String: Any]
    return (list?["Entitlements"] as? [String: Any])?["aps-environment"] as? String == "development"
  }
}

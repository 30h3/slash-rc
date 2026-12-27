import CryptoKit
import Foundation

/// The phone's half of the sealed link at home (lib/seal.mjs has the other): ChaCha20-Poly1305 under a key that both ends
/// have, bound to a label that says what a blob is for.
package enum Seal {
  package static func close(_ value: JSON, for label: String, with key: Bytes) throws -> String {
    Bytes(try ChaChaPoly.seal(value.bytes, using: SymmetricKey(data: key), authenticating: Data(label.utf8)).combined).b64u
  }

  /// The value; nil when the blob is malformed, under another key, for another label, or altered.
  package static func open(_ blob: some StringProtocol, for label: String, with key: Bytes) -> JSON? {
    guard let sealed = Bytes(b64u: String(blob)), let box = try? ChaChaPoly.SealedBox(combined: sealed),
      let plain = try? ChaChaPoly.open(box, using: SymmetricKey(data: key), authenticating: Data(label.utf8))
    else { return nil }
    return try? JSON(Bytes(plain))
  }
}

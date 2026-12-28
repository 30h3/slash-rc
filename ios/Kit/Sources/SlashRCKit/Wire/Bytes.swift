import Foundation

package typealias Bytes = [UInt8]

package extension Bytes {
  /// As text that fits in a link or in JSON: base64url without padding.
  var b64u: String {
    Data(self).base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "")
  }

  init?(b64u text: String) {
    guard !text.contains(where: { "+/=".contains($0) }) else { return nil }
    let standard = text.replacing("-", with: "+").replacing("_", with: "/")
    guard let data = Data(base64Encoded: standard + String(repeating: "=", count: (4 - standard.utf8.count % 4) % 4)) else { return nil }
    self.init(data)
  }

  /// A 32-byte key as text, in the one spelling a relay takes.
  init?(key text: String?) {
    guard let text, let bytes = Bytes(b64u: text), bytes.count == 32, bytes.b64u == text else { return nil }
    self = bytes
  }

  static func random(_ count: Int) -> Bytes {
    (0..<count).map { _ in UInt8.random(in: .min ... .max) }
  }
}

package func randomId(_ count: Int = 12) -> String { Bytes.random(count).b64u }

import Foundation

package extension DoorRun {
  /// Six digits, each of the million numbers as likely as any other. `random`: gives as many bytes as it is asked for.
  static func number(_ random: (Int) -> Bytes) -> String {
    while true {
      let n = random(4).reduce(0) { $0 << 8 | Int($1) }
      if n < 4_294_000_000 { return String(String(1_000_000 + n % 1_000_000).dropFirst()) }
    }
  }

  /// The name of a door or of a visit, in the one spelling that there is of it.
  static func place(_ text: String?) -> Bytes? {
    guard let text, let bytes = Bytes(b64u: text), bytes.count == 16, bytes.b64u == text else { return nil }
    return bytes
  }
}

package extension String {
  /// What a phone or a computer is called, as both ends say it and hear it: spaces, and whatever doesn't show, become one space for every run of them, those
  /// at either end go, and the first 40 characters stay, counted in UTF-16. Half of one goes, too.
  var atDoor: String {
    var seen = UnicodeScalarView(), isApart = false
    for scalar in unicodeScalars {
      if scalar.properties.isWhitespace || [.control, .format, .privateUse, .surrogate, .unassigned].contains(scalar.properties.generalCategory) { isApart = true; continue }
      if isApart, !seen.isEmpty { seen.append(" ") }
      seen.append(scalar)
      isApart = false
    }
    let units = String(seen).utf16.prefix(40)
    return String(units) ?? String(units.dropLast()) ?? ""
  }
}

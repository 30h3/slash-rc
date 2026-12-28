import CoreText
import Foundation
@testable import SlashRCKit
import Testing

/// Looked up in the text as it is laid out: the string alone doesn't tell.
@Suite("in which order the letters stand") struct OrderTests {
  /// Where each character of `what` stands in a line that says `text`, counted from the left.
  private func places(of what: String, in text: String, rightToLeft: Bool = false) throws -> [CGFloat] {
    var direction = rightToLeft ? CTWritingDirection.rightToLeft : .natural
    let style = withUnsafePointer(to: &direction) {
      CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .baseWritingDirection, valueSize: MemoryLayout<CTWritingDirection>.size, value: $0)], 1)
    }
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
      NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName("Menlo" as CFString, 14, nil),
      NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style,
    ]))
    var at: [Int: CGFloat] = [:]
    for run in try #require(CTLineGetGlyphRuns(line) as? [CTRun]) {
      let count = CTRunGetGlyphCount(run), all = CFRange(location: 0, length: count)
      var indices = [CFIndex](repeating: 0, count: count), points = [CGPoint](repeating: .zero, count: count)
      CTRunGetStringIndices(run, all, &indices)
      CTRunGetPositions(run, all, &points)
      for (i, p) in zip(indices, points) { at[i] = p.x }
    }
    let range = (text as NSString).range(of: what)
    try #require(range.location != NSNotFound)
    return try (range.location..<NSMaxRange(range)).map { try #require(at[$0]) }
  }

  private func isInOrder(_ xs: [CGFloat]) -> Bool { zip(xs, xs.dropFirst()).allSatisfy { $0 < $1 } }

  private static let turned = ["cat א > ב", "א 1 > 2 ב", "/home/dev/אב/12", "ש/x", "rm -rf ب /ت", "tool_א(1, 2)", "٣ < ٤"]

  @Test("left to themselves, these would be shown another way", arguments: turned) func turnedRound(_ text: String) throws {
    #expect(!isInOrder(try places(of: text, in: text)), "nothing to test with")
  }

  @Test("what a tool sent stands as it is", arguments: turned) func inPlace(_ text: String) throws {
    for right in [false, true] {
      #expect(isInOrder(try places(of: text, in: text.inPlace, rightToLeft: right)))
      #expect(isInOrder(try places(of: text, in: Exact(text).inPlace.plain, rightToLeft: right)))
    }
    for piece in Exact("\(text)\n\(text)").pieces(1500, inPlace: true) {
      for line in piece.plain.split(separator: "\n") { #expect(isInOrder(try places(of: text, in: String(line)))) }
    }
  }

  @Test("so it does between other words, beside a name in Hebrew, which runs from right to left", arguments: turned) func between(_ text: String) throws {
    let name = "בדיקה", all = "\(text.inPlace) in \(name.apart), \(text.inPlace), 1 > 2"
    let first = try places(of: text, in: all), session = try places(of: name, in: all), rest = try places(of: ", 1 > 2", in: all)
    #expect(isInOrder(first))
    #expect(isInOrder(session.reversed()))
    #expect(isInOrder(rest))
    #expect(first.last! < session.min()! && session.max()! < rest[0])
  }

  @Test("a sign hidden in a name turns nothing round") func signs() throws {
    for sign in ["\u{202C}", "\u{2069}", "\u{202E}", "\u{2067}", "\u{200F}"] {
      #expect(isInOrder(try places(of: "a א 1 > 2 ב", in: "a\(sign) א 1 > 2 ב".inPlace)))
      #expect(isInOrder(try places(of: ", 1 > 2", in: "\("א\(sign)".apart), 1 > 2")))
    }
  }

  @Test("a screen reader gets none of these signs") func spoken() {
    #expect(Exact("cat א > ב").inPlace.spoken == "cat א > ב")
    #expect(Exact("אבג").apart.spoken == "אבג")
  }
}

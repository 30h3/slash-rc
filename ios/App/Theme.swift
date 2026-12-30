import SwiftUI

/// The look, in one place. DESIGN.md says how it is used. The colours are those of web/look.css under the same names, the day's value
/// first and then the night's, and test/look.test.mjs compares the two files.
///
/// Nonisolated, because SwiftUI asks for colours on a thread of its own while something moves.
nonisolated enum Theme {
  // Paper: the phone's side.
  static let paper = pair(0xFFFEFB, 0x1A1B19)
  static let panel = pair(0xFFFEFB, 0x242522)
  static let quiet = pair(0xF3F1EA, 0x2B2C29)
  static let said = pair(0xECEAE2, 0x34352F)
  static let field = pair(0xFFFFFF, 0x121311)
  static let rule = pair(0xDEDCD2, 0x3A3B36, clear: ink)
  static let edge = pair(0x7F8077, 0x83847B, clear: ink)
  // Ink: words, and what you do.
  static let ink = pair(0x1B1B19, 0xF3F1EA)
  static let inkOver = pair(0x3A3A34, 0xFFFFFF)
  static let onInk = pair(0xFFFEFB, 0x1B1B19)
  static let soft = pair(0x595952, 0xB3B4AA, clear: ink)
  static let hint = pair(0x6B6B63, 0x9C9D93, clear: ink)
  static let off = pair(0x7A7A71, 0x8A8B81, clear: ink)
  // Graphite: what is on the computer, or would run there.
  static let computer = pair(0x20211F, 0x0E0F0D)
  static let computerRule = pair(0x20211F, 0x3A3B36)
  static let onComputer = pair(0xF3F1EA, 0xF3F1EA)
  static let computerSoft = pair(0xB9BAB2, 0xA5A69C, clear: onComputer)
  static let added = pair(0x8FCAA3, 0x8FCAA3)
  static let removed = pair(0xF98AA6, 0xF98AA6)
  // Vermilion: this needs you.
  static let call = pair(0xE84B14, 0xE84B14)
  static let callWords = pair(0xAB3516, 0xFF9A73)
  static let focus = pair(0xAB3516, 0xFFB491)
  // Green: connected, or done.
  static let well = pair(0x2F7A4A, 0x8FCAA3)
  static let wellDot = pair(0x3C8C57, 0x6DB586)
  // Crimson: it went wrong, or could.
  static let wrong = pair(0xA50E45, 0xF98AA6)
  static let wrongGround = pair(0xFBE9EE, 0x3A1F27)

  /// A size of letters: one of the web app's on an iPhone, where its 16 is the system's 17. It follows the size that the phone is set to.
  struct Style: Sendable {
    let size: CGFloat
    let like: Font.TextStyle
    let tracking: CGFloat // in parts of the size
    let leading: CGFloat // from one line to the next, in parts of the size

    fileprivate init(_ size: CGFloat, like: Font.TextStyle, tracking: CGFloat = 0, leading: CGFloat = 1.45) {
      (self.size, self.like, self.tracking, self.leading) = (size * 17 / 16, like, tracking, leading)
    }

    /// From one line to the next.
    func line(_ type: DynamicTypeSize) -> CGFloat { leading * size * Theme.scale(type) }

    /// Between two lines, on top of what the typeface has.
    func gap(mono: Bool, _ type: DynamicTypeSize) -> CGFloat { (leading - (mono ? 1.19 : 1.3)) * size * Theme.scale(type) }

    /// Commands, files and output are in the phone's own monospace, which has every character.
    func font(bold: Bool = false, mono: Bool = false) -> Font {
      mono ? .system(like, design: .monospaced, weight: bold ? .bold : .regular) : .custom("PanelReference-\(bold ? "Bold" : "Regular")", size: size, relativeTo: like)
    }

    /// The typeface has no italics, so its letters are slanted, as browsers do it.
    func slanted(bold: Bool, _ type: DynamicTypeSize) -> Font {
      var slant = CGAffineTransform(a: 1, b: 0, c: 0.21, d: 1, tx: 0, ty: 0)
      return Font(CTFontCreateWithName("PanelReference-\(bold ? "Bold" : "Regular")" as CFString, size * Theme.scale(type), &slant))
    }
  }

  static let title = Style(28, like: .title, tracking: -0.04, leading: 1.3)
  static let question = Style(21, like: .title2, tracking: -0.03, leading: 1.3)
  static let name = Style(18, like: .title3, tracking: -0.025, leading: 1.3)
  static let body = Style(16, like: .body, tracking: -0.012)
  static let second = Style(14, like: .subheadline)
  static let note = Style(13, like: .footnote)
  static let digits = Style(32, like: .largeTitle, leading: 1.3) // of a number to type
  static let sign = Font.system(.title3, weight: .semibold) // of one that can be tapped
  static let chevron = Font.system(.footnote, weight: .semibold)
  static func sign(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font { .system(size: size, weight: weight) } // of one that fits a button

  // The shapes: small marks, controls and commands, and a card.
  static let small: CGFloat = 4
  static let control: CGFloat = 8
  static let card: CGFloat = 13

  static let side: CGFloat = 16
  static let hit: CGFloat = 44 // the least a finger needs
  static let widest: CGFloat = 780 // of anything to read

  /// One of these colours for a screen of the system's own.
  static func forSystem(_ color: Color) -> UIColor { UIColor(color) }

  /// How much larger than usual the letters are: for signs beside them, and to tell how much room there is.
  static func scale(_ size: DynamicTypeSize) -> CGFloat {
    let body: [CGFloat] = [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53]
    return body[DynamicTypeSize.allCases.firstIndex(of: size) ?? 3] / 17
  }

  /// `clear`: what it turns into for somebody who has asked for more contrast.
  private static func pair(_ day: Int, _ night: Int, clear: Color? = nil) -> Color {
    Color(UIColor { traits in
      if traits.accessibilityContrast == .high, let clear { return UIColor(clear).resolvedColor(with: traits) }
      let hex = traits.userInterfaceStyle == .dark ? night : day
      return UIColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    })
  }
}

private struct Styled: ViewModifier {
  let style: Theme.Style
  let bold: Bool
  let mono: Bool
  @Environment(\.legibilityWeight) private var weight // the phone's setting for bold text
  @Environment(\.dynamicTypeSize) private var type

  func body(content: Content) -> some View {
    content
      .font(style.font(bold: bold || weight == .bold, mono: mono))
      .tracking(mono ? 0 : style.size * style.tracking)
      .lineSpacing(style.gap(mono: mono, type))
  }
}

extension View {
  func style(_ style: Theme.Style, bold: Bool = false, mono: Bool = false) -> some View { modifier(Styled(style: style, bold: bold, mono: mono)) }
}

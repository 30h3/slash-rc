import SwiftUI

/// A button's four looks. `main` is filled with ink: what somebody most likely wants. `text` is for the rarer things.
struct PanelButton: ButtonStyle {
  enum Look { case main, other, danger, text }

  var look = Look.other
  var style = Theme.body
  var isWide = false // it takes the room there is, and in a row the height of the others
  var height = Theme.hit
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control), pressed = configuration.isPressed
    configuration.label
      .underline(look == .text, color: isEnabled ? Theme.edge : Theme.rule)
      .style(style, bold: look != .text)
      .multilineTextAlignment(.center)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, look == .text ? 8 : 12)
      .padding(.vertical, 6)
      .frame(maxWidth: isWide ? .infinity : nil, minHeight: isWide ? 52 : height, maxHeight: isWide ? .infinity : nil)
      .foregroundStyle(words)
      .background(pressed ? over : ground, in: shape)
      .overlay { shape.strokeBorder(edge) }
      .contentShape(shape)
  }

  private var words: Color {
    guard isEnabled else { return Theme.off }
    return switch look {
    case .main: Theme.onInk
    case .other: Theme.ink
    case .danger: Theme.wrong
    case .text: Theme.soft
    }
  }

  private var ground: Color { look == .main ? (isEnabled ? Theme.ink : Theme.said) : .clear }

  private var over: Color {
    switch look {
    case .main: Theme.inkOver
    case .other: Theme.said
    case .danger: Theme.wrongGround
    case .text: .clear
    }
  }

  private var edge: Color {
    switch look {
    case .main, .text: .clear
    case .other: isEnabled ? Theme.edge : Theme.rule
    case .danger: isEnabled ? Theme.wrong : Theme.rule
    }
  }
}

extension ButtonStyle where Self == PanelButton {
  static func panel(_ look: PanelButton.Look = .other, style: Theme.Style = Theme.body, isWide: Bool = false, height: CGFloat = Theme.hit) -> PanelButton {
    PanelButton(look: look, style: style, isWide: isWide, height: height)
  }
}

/// A row that can be tapped as a whole.
struct RowButton: ButtonStyle {
  var radius: CGFloat = 0

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .contentShape(.rect)
      .background(configuration.isPressed ? Theme.quiet : .clear, in: .rect(cornerRadius: radius))
  }
}

struct Rule: View {
  var color = Theme.rule
  var body: some View { color.frame(height: 1).accessibilityHidden(true) }
}

/// A sign that can be tapped, with a name for whoever can't see it.
struct SignButton: View {
  let sign: String
  let name: String
  let action: () -> Void

  init(_ sign: String, _ name: String, action: @escaping () -> Void) { (self.sign, self.name, self.action) = (sign, name, action) }

  var body: some View {
    Button(action: action) {
      Image(systemName: sign)
        .font(Theme.sign)
        .rotationEffect(.degrees(sign == "ellipsis" ? 90 : 0))
        .frame(minWidth: Theme.hit, minHeight: Theme.hit)
    }
    .buttonStyle(RowButton(radius: Theme.control))
    .foregroundStyle(Theme.ink)
    .accessibilityLabel(name)
    .accessibilityShowsLargeContentViewer { Label(name, systemImage: sign) }
  }
}

/// A sign beside words, which say the same.
struct Dot: View {
  enum Kind { case ring, trying, well, busy, call }

  let kind: Kind
  var color = Theme.soft // of a ring
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let size = 9.5 * Theme.scale(type)
    Group {
      switch kind {
      case .ring: Circle().strokeBorder(color, lineWidth: 2)
      case .trying: pulse(Circle().strokeBorder(color, lineWidth: 2))
      case .well: Circle().fill(Theme.wellDot)
      case .busy: pulse(Circle().fill(Theme.ink))
      case .call: Slash().fill(Theme.call).frame(height: size * 5 / 3)
      }
    }
    .frame(width: size, height: kind == .call ? size * 5 / 3 : size)
    .accessibilityHidden(true)
  }

  @ViewBuilder private func pulse(_ sign: some View) -> some View {
    if still { sign } else { sign.phaseAnimator([1, 0.3]) { $0.opacity($1) } animation: { _ in .easeInOut(duration: 0.8) } }
  }
}

/// The slash of the mark: this needs you.
private nonisolated struct Slash: Shape {
  func path(in r: CGRect) -> Path {
    Path { p in
      p.addLines([CGPoint(x: r.minX + r.width * 0.52, y: r.minY), CGPoint(x: r.maxX, y: r.minY), CGPoint(x: r.minX + r.width * 0.48, y: r.maxY), CGPoint(x: r.minX, y: r.maxY)])
      p.closeSubpath()
    }
  }
}

/// A sign of the system's before words that say the same.
struct Sign: View {
  let name: String
  let color: Color

  init(_ name: String, _ color: Color = Theme.ink) { (self.name, self.color) = (name, color) }

  var body: some View { Image(systemName: name).foregroundStyle(color).accessibilityHidden(true) }
}

/// Words of the app's own with links in them.
struct Linked: View {
  private let parts: [(words: String, address: String?)]

  init(_ parts: [(String, String?)]) { self.parts = parts }
  init(before: String, name: String, address: String, after: String = "") { parts = [(before, nil), (name, address), (after, nil)] }

  var body: some View {
    let all = parts.reduce(into: AttributedString()) { all, part in
      var words = AttributedString(part.words)
      if let address = part.address { (words.link, words.underlineStyle) = (URL(string: address), .single) }
      all += words
    }
    Text(all).style(Theme.second).foregroundStyle(Theme.soft).tint(Theme.callWords)
  }
}

/// Something that went wrong, in words.
struct Problem: View {
  let words: String
  init(_ words: String) { self.words = words }

  var body: some View {
    Text(verbatim: words)
      .style(Theme.second)
      .foregroundStyle(Theme.ink)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 12)
      .padding(.vertical, 10)
      .background(Theme.wrongGround, in: .rect(cornerRadius: Theme.control))
      .overlay { RoundedRectangle(cornerRadius: Theme.control).strokeBorder(Theme.wrong) }
      .onChange(of: words, initial: true) { announce(words) }
  }
}

/// For somebody who listens to the screen: what has just changed.
func announce(_ words: String) {
  AccessibilityNotification.Announcement(words).post()
}

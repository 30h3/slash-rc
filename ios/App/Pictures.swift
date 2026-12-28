import ImageIO
import SlashRCKit
import SwiftUI

/// What lies over a session's screen.
@Observable
final class Looking {
  enum Open: Hashable {
    case pictures([Picture], at: String, in: String) // one of them, and the others beside it. `in`: the row or the message that they are in
    case film(SentFile, URL)
    case text(SentFile, URL)
  }

  /// As large as the screen.
  var open: Open?
  /// A file, on the system's own screen for that.
  var file: URL?
  /// A page on the web, in the system's own browser.
  var page: Page?
  struct Page: Identifiable { let id: URL }
  /// How often one of those has slid away again.
  var pagesClosed = 0
  /// One of the system's own screens to choose pictures, or what it says about the camera.
  var isChoosing = false
  /// When somebody did something last: a finger came down, a letter was typed, or the app was left.
  @ObservationIgnored var touched = ContinuousClock.now
  @ObservationIgnored private var fetches: [String: Fetch] = [:]

  var isOpen: Bool { open != nil || file != nil || page != nil }
  var isCovered: Bool { isOpen || isChoosing }
  func close() { (open, file, page) = (nil, nil, nil) }

  /// Whether somebody only waits, since then. If they have the screen read to them there is no telling, so that is no longer than a moment.
  func isIdle(since then: ContinuousClock.Instant) -> Bool {
    guard !isCovered else { return false }
    return UIAccessibility.isVoiceOverRunning ? then.duration(to: .now) < .seconds(4) : touched < then + .seconds(0.5) // that was the tap itself, or the second half of a double one
  }

  /// How far a file is on its way here. It goes on while something else is looked at.
  func fetch(_ file: SentFile) -> Fetch {
    if let one = fetches[file.id] { return one }
    let one = Fetch()
    fetches[file.id] = one
    return one
  }
}

extension EnvironmentValues {
  /// Where pictures grow from when they open.
  @Entry var album: Namespace.ID?
  /// How high the whole screen is, whatever lies over it.
  @Entry var tall: CGFloat = 800
}

/// The pictures of a message: one alone in its own shape, and several as squares. How high they are doesn't depend on what they show, so
/// nothing below them moves when that comes in. A tap opens one large.
struct Pictures: View {
  let pictures: [Picture]
  let place: String // which message
  let conversation: Conversation

  var body: some View {
    let many = pictures.count
    Flow {
      ForEach(pictures) { Thumb(picture: $0, all: pictures, place: place, look: .high(many == 1 ? 160 : many == 2 ? 128 : 84, isSquare: many > 1), conversation: conversation) }
    }
  }
}

/// What steps have looked at or made, in one low row that runs on sideways. The newest end shows.
struct Strip: View {
  let pictures: [Picture]
  let place: String // which steps
  let conversation: Conversation
  @State private var isInSight = false
  @Environment(Looking.self) private var looking

  var body: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 6) {
        ForEach(pictures) { Thumb(picture: $0, all: pictures, place: place, look: .high(64, isSquare: false), isNear: isInSight, conversation: conversation) }
      }
    }
    .defaultScrollAnchor(.trailing, for: .initialOffset)
    .defaultScrollAnchor(.trailing, for: .sizeChanges)
    .defaultScrollAnchor(.leading, for: .alignment)
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    .frame(height: 64)
    .onScrollVisibilityChange(threshold: 0.01) { isInSight = $0 }
    // For somebody who listens to the screen it is one thing, and opens with the newest. The others are beside that.
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: pictures.count == 1 ? "A picture from these steps" : "\(pictures.count) pictures from these steps"))
    .accessibilityHint("Opens it here")
    .accessibilityAddTraits(.isButton)
    .accessibilityAction { looking.open = .pictures(pictures, at: pictures.last?.id ?? "", in: place) }
  }
}

/// One picture in the conversation. A tap shows it large.
struct Thumb: View {
  let picture: Picture
  let all: [Picture] // those beside it
  let place: String
  let look: Still.Look
  var isNear = true
  let conversation: Conversation
  @State private var problem: LinkError?
  @Environment(Looking.self) private var looking
  @Environment(\.album) private var album

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control), isGone = problem?.code == "gone"
    Button { looking.open = .pictures(all, at: picture.id, in: place) } label: {
      Still(picture: picture, look: look, isNear: isNear, conversation: conversation, problem: $problem)
        .overlay(alignment: .bottomLeading) { if problem?.code == "large", let size = picture.size { Tag(words: Words.bytes(size)) } }
        .clipShape(shape)
        .contentShape(shape)
        .overlay { shape.strokeBorder(Theme.edge) }
    }
    .buttonStyle(.plain)
    .disabled(isGone)
    .modifier(Source(id: "\(place) \(picture.id)", album: album))
    .accessibilityLabel(Text(verbatim: label(isGone)))
    .accessibilityAddTraits(.isImage)
  }

  private func label(_ isGone: Bool) -> String {
    let one = all.count == 1 ? "Picture" : "Picture \((all.firstIndex { $0.id == picture.id } ?? 0) + 1) of \(all.count)"
    return [one, picture.name, isGone ? "not there any more" : ""].filter { !$0.isEmpty }.joined(separator: ", ")
  }
}

/// One as wide as there is room, and several as squares: two or four in two columns, any other number in three.
struct Spread<Content: View>: View {
  let many: Int
  @ViewBuilder let content: (Still.Look) -> Content

  var body: some View {
    if many == 1 { content(.wide) } else { Columns(many: many == 2 || many == 4 ? 2 : 3, widest: 240) { content(.square) } }
  }
}

/// What a picture shows, or how a film begins, in a place that stays as large as it is, whatever comes in. It comes from the computer once somebody sees
/// that place. What has no room there is cut off on the right and at the bottom: a page says what it is at its top left.
struct Still: View {
  enum Look {
    case high(CGFloat, isSquare: Bool)
    case wide // alone, in its own shape and as wide as there is room
    case square // as wide as its place in a row
  }

  let picture: Picture // or a film
  let look: Look
  let isNear: Bool // the row that it is in can be seen
  let conversation: Conversation
  @Binding var problem: LinkError?
  @State private var image: UIImage?
  @State private var size: Picture.Size? // the one that this shows
  @State private var isInSight = false
  @Environment(\.tall) private var tall
  @Environment(\.accessibilityReduceMotion) private var still

  init(picture: Picture, look: Look, isNear: Bool = true, conversation: Conversation, problem: Binding<LinkError?>) {
    (self.picture, self.look, self.isNear, self.conversation, _problem) = (picture, look, isNear, conversation, problem)
    let small = conversation.known(picture).small.flatMap(UIImage.init(data:))
    _image = State(initialValue: small)
    _size = State(initialValue: small.map { _ in .small })
  }

  var body: some View {
    ground
      .overlay(alignment: .topLeading) { if let image { drawn(image) } else if picture.isPicture { empty } }
      .onScrollVisibilityChange(threshold: 0.01) { isInSight = $0 }
      .task(id: isInSight && isNear && conversation.ready, load) // a long conversation may have many
  }

  private var wanted: Picture.Size { if case .high = look { .small } else { .middle } }
  private var isGone: Bool { problem?.code == "gone" }
  /// One that is higher would be a stripe. It shows how it begins.
  private static let slimmest = 0.45

  /// Of a wide one it has to be certain before that is here, or what is below it would move.
  private var ratio: Double {
    if case .wide = look { return picture.extent?.ratio ?? 4 / 3 }
    return picture.extent?.ratio ?? image.map { $0.size.width / $0.size.height } ?? 1
  }

  /// As large as it stays, whatever comes in.
  @ViewBuilder private var ground: some View {
    switch look {
    case .high(let height, let isSquare):
      let wide = isSquare ? height : height * min(max(ratio, Self.slimmest), 1.6)
      Theme.quiet.frame(minWidth: 0, idealWidth: wide, maxWidth: wide, minHeight: height, maxHeight: height)
    case .wide: Shaped(ratio: min(max(ratio, Self.slimmest), 8), most: tall * 0.6, widest: picture.extent.map { max(CGFloat($0.width), Theme.hit) } ?? .infinity) { Theme.quiet } // never too small for a finger
    case .square: Shaped(ratio: 1) { Theme.quiet }
    }
  }

  @ViewBuilder private func drawn(_ image: UIImage) -> some View {
    let one = Image(uiImage: image).resizable()
    if case .wide = look, picture.extent == nil { one.scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity) } else { one.scaledToFill() }
  }

  @ViewBuilder private var empty: some View {
    let isLow = if case .high(let height, _) = look { height < 80 } else { false }
    VStack(spacing: 6) {
      Sign("photo", Theme.soft).font(Theme.sign)
      if isGone, !isLow { Text("Not there any more").style(Theme.note).foregroundStyle(Theme.soft).multilineTextAlignment(.center).dynamicTypeSize(...DynamicTypeSize.xxLarge) }
    }
    .padding(8)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  @Sendable private func load() async {
    guard isInSight, isNear else { return await rest() }
    guard conversation.ready, !isGone else { return }
    if size != wanted {
      if wanted == .middle, size == nil { await show(.small) } // that is there at once
      guard picture.isPicture || size != nil else { return } // the computer couldn't make one of this film
      await show(wanted)
    }
    // One that moves does so where it is large enough to see it, and only while somebody does.
    guard wanted == .middle, !still, let film = conversation.known(picture).moving else { return }
    for await frame in frames(of: film) { image = UIImage(cgImage: frame) }
  }

  private func show(_ size: Picture.Size) async {
    do {
      guard let shown = await (try conversation.look(at: picture, size, isAsked: false)).image(longest: size == .small ? 480 : 1200), !Task.isCancelled else { return }
      (image, self.size, problem) = (UIImage(cgImage: shown), size, nil)
    } catch is CancellationError {} catch { problem = error as? LinkError }
  }

  /// Out of sight the small one is enough: a long conversation would fill the phone's memory otherwise.
  private func rest() async {
    guard size == .middle, let small = conversation.known(picture).small.flatMap(UIImage.init(data:)) else { return }
    (image, size) = (small, .small)
  }
}

/// A few words on a picture, on a ground of their own.
struct Tag: View {
  let words: String

  var body: some View {
    Text(verbatim: words)
      .style(Theme.note)
      .monospacedDigit()
      .foregroundStyle(Theme.ink)
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(Theme.quiet, in: .rect(cornerRadius: Theme.small))
      .padding(6)
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)
  }
}

/// What a GIF shows, one picture after the other, for as long as somebody asks.
func frames(of file: Data) -> AsyncStream<CGImage> {
  AsyncStream(bufferingPolicy: .bufferingNewest(1)) { stream in
    let isOver = CGAnimateImageDataWithBlock(file as CFData, nil) { _, frame, stop in
      if case .terminated = stream.yield(frame) { stop.pointee = true }
    } != 0
    if isOver { stream.finish() }
  }
}

/// Where a picture comes from when it opens, and goes back to.
struct Source: ViewModifier {
  let id: String
  let album: Namespace.ID?

  func body(content: Content) -> some View {
    if let album { content.matchedTransitionSource(id: id, in: album) } else { content }
  }
}

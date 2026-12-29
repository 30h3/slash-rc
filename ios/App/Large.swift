import SlashRCKit
import SwiftUI

/// Pictures on the whole screen, one at a time. Two fingers or a double tap make one larger, and the next one is beside it. The cross, a pull down and
/// the way back close it.
struct Large: View {
  let pictures: [Picture]
  let place: String
  let album: Namespace.ID
  let conversation: Conversation
  @State private var at: String?
  @State private var coming: [String: Coming] = [:]
  @Environment(\.dismiss) private var dismiss
  @Environment(\.room) private var room

  init(_ pictures: [Picture], at: String, in place: String, album: Namespace.ID, conversation: Conversation) {
    (self.pictures, self.place, self.album, self.conversation) = (pictures, place, album, conversation)
    _at = State(initialValue: at)
  }

  var body: some View {
    let i = pictures.firstIndex { $0.id == at } ?? 0, now = pictures[i], count = pictures.count > 1 ? "\(i + 1) of \(pictures.count)" : ""
    let it = coming[now.id] ?? Coming(), says = it.says(conversation), hasFoot = !count.isEmpty && !room.isLow
    VStack(spacing: 0) {
      ViewerBar(title: now.name.isEmpty ? "Picture" : now.name, count: room.isLow ? count : "", file: it.file) { dismiss() }
      GeometryReader { space in
        ScrollView(.horizontal) {
          LazyHStack(spacing: 0) {
            ForEach(pictures) { picture in
              Page(picture: picture, isHere: picture.id == now.id, edges: space.safeAreaInsets, conversation: conversation, coming: Binding { coming[picture.id] ?? Coming() } set: { coming[picture.id] = $0 })
                .containerRelativeFrame([.horizontal, .vertical])
            }
          }
          .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $at)
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .background(Theme.quiet)
        .ignoresSafeArea(edges: [.horizontal, .bottom])
      }
      .overlay(alignment: .bottom) { if !hasFoot, !says.isEmpty { foot(says, it) } }
      if hasFoot { foot([count, says].filter { !$0.isEmpty }.joined(separator: " · "), it) }
    }
    .onChange(of: says) { if !says.isEmpty { announce(says) } }
    .background(Theme.paper)
    .toolbarVisibility(.hidden, for: .navigationBar)
    .accessibilityAction(.escape) { dismiss() }
    .navigationTransition(.zoom(sourceID: "\(place) \(now.id)", in: album)) // it goes back to where the one stands that is open by then
  }

  /// Below the picture: which one it is, and what is still to come or went wrong.
  private func foot(_ words: String, _ it: Coming) -> some View {
    Text(verbatim: it.problem.isEmpty && conversation.ready ? [words, it.far].filter { !$0.isEmpty }.joined(separator: " ") : words)
      .style(Theme.second)
      .foregroundStyle(it.problem.isEmpty ? Theme.soft : Theme.wrong)
      .monospacedDigit()
      .multilineTextAlignment(.center)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.vertical, 10)
      .padding(.horizontal, Theme.side)
      .frame(maxWidth: .infinity)
      .background { Theme.quiet.ignoresSafeArea() }
      .accessibilityLabel(Text(verbatim: words)) // nobody wants to hear how far it is all the time
  }
}

/// How a picture is coming along that somebody looks at.
private struct Coming {
  /// "0.4 of 1.2 MB", once it takes longer than a moment.
  var far = ""
  var isSlow = false
  var problem = ""
  /// All of it is here, to pass it on.
  var file: URL?

  @MainActor func says(_ conversation: Conversation) -> String {
    if !problem.isEmpty { return problem }
    return !isSlow ? "" : conversation.ready ? "Loading…" : Words.waits
  }
}

/// The top of whatever is as large as the screen: what it is, the way to pass it on or to keep it, and the way back.
struct ViewerBar: View {
  let title: String
  var count = "" // "2 of 5"
  let file: URL? // nil until it is there
  let onClose: () -> Void

  var body: some View {
    HStack(spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(verbatim: title).style(Theme.name, bold: true).foregroundStyle(Theme.ink).truncationMode(.middle)
        if !count.isEmpty { Text(verbatim: count).style(Theme.second).foregroundStyle(Theme.soft).monospacedDigit().layoutPriority(1) }
      }
      .lineLimit(1)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      share
      SignButton("xmark", "Close", action: onClose).keyboardShortcut(.cancelAction)
    }
    .padding(.leading, Theme.side)
    .padding(.trailing, 4)
    .bar()
  }

  @ViewBuilder private var share: some View {
    let sign = "square.and.arrow.up", name = "Share or save"
    if let file {
      ShareLink(item: file) { Image(systemName: sign).font(Theme.sign).frame(minWidth: Theme.hit, minHeight: Theme.hit) }
        .buttonStyle(RowButton(radius: Theme.control))
        .foregroundStyle(Theme.ink)
        .accessibilityLabel(name)
        .accessibilityShowsLargeContentViewer { Label(name, systemImage: sign) }
    } else {
      Image(systemName: sign).font(Theme.sign).foregroundStyle(Theme.off).frame(minWidth: Theme.hit, minHeight: Theme.hit).accessibilityLabel(Text(verbatim: "\(name): not yet"))
    }
  }
}

private struct Page: View {
  let picture: Picture
  let isHere: Bool // the one that is in sight
  let edges: EdgeInsets // where the phone's corners are, and the line to swipe up from
  let conversation: Conversation
  @Binding var coming: Coming
  @State private var image: UIImage?
  @State private var extent: Extent?
  @State private var isWhole = false
  @Environment(\.accessibilityReduceMotion) private var still

  /// Of one with more bytes there is one of 1200 pixels first, which comes much sooner through Cloud.
  private static let large = 1_000_000

  init(picture: Picture, isHere: Bool, edges: EdgeInsets, conversation: Conversation, coming: Binding<Coming>) {
    (self.picture, self.isHere, self.edges, self.conversation, _coming) = (picture, isHere, edges, conversation, coming)
    let small = conversation.known(picture).small.flatMap(UIImage.init(data:))
    _image = State(initialValue: small)
    _extent = State(initialValue: picture.extent ?? small.map { Extent(width: Int($0.size.width * 4), height: Int($0.size.height * 4)) }) // it is only a small one of it
  }

  var body: some View {
    ZStack {
      if let image, let extent { Zoom(image: image, extent: extent, isHere: isHere, edges: edges, name: picture.name) } else if coming.problem.isEmpty { ProgressView().tint(Theme.soft) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task(id: isHere, load)
  }

  @Sendable private func load() async {
    guard isHere else { return }
    do {
      if !isWhole {
        coming = Coming()
        let patience = Task { if await elapsed(.seconds(0.4)) { coming.isSlow = true } }
        defer {
          patience.cancel()
          coming.isSlow = false
        }
        try await bring()
      }
      guard !still, let film = conversation.known(picture).moving else { return }
      for await frame in frames(of: film) { image = UIImage(cgImage: frame) }
    } catch is CancellationError {} catch { if !Task.isCancelled { coming.problem = (error as? LinkError)?.message ?? "Something went wrong. Open it again." } }
  }

  /// What is here already stays on the screen until all of it is.
  private func bring() async throws {
    let known = conversation.known(picture), first = known.has(.middle) ? known : (picture.size ?? 0) > Self.large ? try await conversation.look(at: picture, .middle) : nil
    if let shown = await first?.image(longest: 1600) { image = UIImage(cgImage: shown) }
    let all = try await conversation.look(at: picture, .whole) { got in if let size = picture.size { coming.far = Words.soFar(got, of: size) } }
    guard let shown = await all.image() else { return coming.problem = "This phone can't show it." }
    (image, isWhole) = (UIImage(cgImage: shown), true)
    if picture.extent == nil { extent = Extent(width: shown.width, height: shown.height) }
    coming.file = try? conversation.file(of: all)
  }
}

/// A picture that two fingers make larger and move.
private struct Zoom: UIViewRepresentable {
  let image: UIImage
  let extent: Extent
  let isHere: Bool
  let edges: EdgeInsets
  let name: String

  func makeUIView(context: Context) -> ZoomView { ZoomView() }

  func updateUIView(_ view: ZoomView, context: Context) {
    view.show(image, extent, name, edges)
    if !isHere { view.rest() }
  }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
  private let picture = UIImageView()
  private var whole = CGSize.zero // of the picture, with each of its pixels as large as one of the screen's
  private var fitted = CGRect.zero // the room that it was laid out for

  /// A pixel of its own is never larger than two of the screen's.
  private static let largest: CGFloat = 2

  init() {
    super.init(frame: .zero)
    delegate = self
    (showsHorizontalScrollIndicator, showsVerticalScrollIndicator, contentInsetAdjustmentBehavior) = (false, false, .never)
    picture.isAccessibilityElement = true
    picture.accessibilityTraits = [.image, .supportsZoom]
    addSubview(picture)
    let twice = UITapGestureRecognizer(target: self, action: #selector(tappedTwice))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }
  required init?(coder: NSCoder) { nil }

  /// `edges`: a picture that is as large as the screen goes on there, but all of it fits in between.
  func show(_ image: UIImage, _ extent: Extent, _ name: String, _ edges: EdgeInsets) {
    if picture.image !== image { picture.image = image }
    contentInset = UIEdgeInsets(top: 0, left: edges.leading, bottom: edges.bottom, right: edges.trailing)
    picture.accessibilityLabel = name.isEmpty ? "Picture" : "Picture, \(name)"
    let points = max(1, traitCollection.displayScale), size = CGSize(width: CGFloat(extent.width) / points, height: CGFloat(extent.height) / points)
    guard size != whole else { return }
    zoomScale = 1
    (whole, fitted, contentSize) = (size, .zero, size)
    picture.frame = CGRect(origin: .zero, size: size)
    setNeedsLayout()
  }

  /// All of it, as at first.
  func rest() { if zoomScale != minimumZoomScale { zoomScale = minimumZoomScale } }

  override func layoutSubviews() {
    super.layoutSubviews()
    let room = CGRect(origin: .zero, size: bounds.size).inset(by: contentInset)
    guard whole.width > 0, whole.height > 0, room.width > 0, room.height > 0 else { return }
    if room != fitted { fit(room) }
    picture.center = CGPoint(x: max(contentSize.width, room.width) / 2, y: max(contentSize.height, room.height) / 2)
  }

  /// Everything is in sight, as long as nobody has made it larger.
  private func fit(_ room: CGRect) {
    let isUntouched = fitted == .zero || isAtRest, all = min(room.width / whole.width, room.height / whole.height, Self.largest)
    fitted = room
    (minimumZoomScale, maximumZoomScale) = (all, Self.largest)
    zoomScale = isUntouched ? all : min(max(zoomScale, all), Self.largest)
    if isUntouched { contentOffset = CGPoint(x: -room.minX, y: 0) }
  }

  private var isAtRest: Bool { zoomScale <= minimumZoomScale * 1.001 }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }
  func scrollViewDidZoom(_ scrollView: UIScrollView) { setNeedsLayout() }

  /// Larger around the finger, or back to all of it.
  @objc private func tappedTwice(_ tap: UITapGestureRecognizer) {
    let isStill = UIAccessibility.isReduceMotionEnabled, point = tap.location(in: picture)
    guard isAtRest else { return setZoomScale(minimumZoomScale, animated: !isStill) }
    let to = min(Self.largest, max(bounds.width / whole.width, bounds.height / whole.height, minimumZoomScale * 2.5)), size = CGSize(width: bounds.width / to, height: bounds.height / to)
    zoom(to: CGRect(origin: CGPoint(x: point.x - size.width / 2, y: point.y - size.height / 2), size: size), animated: !isStill)
  }

  // For somebody who listens to the screen, and still sees something of it.
  override func accessibilityZoomIn(at point: CGPoint) -> Bool { step(1.5) }
  override func accessibilityZoomOut(at point: CGPoint) -> Bool { step(1 / 1.5) }

  private func step(_ by: CGFloat) -> Bool {
    let to = min(max(zoomScale * by, minimumZoomScale), maximumZoomScale)
    guard abs(to - zoomScale) > 0.001 else { return false }
    setZoomScale(to, animated: false)
    return true
  }
}

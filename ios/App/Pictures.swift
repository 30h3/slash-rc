import SlashRCKit
import SwiftUI

/// What lies over a session's screen.
@Observable
final class Looking {
  /// The picture that is open, as large as the screen.
  var picture: Picture?
  /// One of the system's own screens to choose pictures, or what it says about the camera.
  var isChoosing = false
}

extension EnvironmentValues {
  /// Where pictures grow from when they open.
  @Entry var album: Namespace.ID?
}

/// The pictures of a message: one alone in its own shape, and several as squares. How high they are doesn't depend on what they show, so
/// nothing below them moves when that comes in. A tap opens one large.
struct Pictures: View {
  let pictures: [Picture]
  let conversation: Conversation

  var body: some View {
    let many = pictures.count
    Flow {
      ForEach(pictures.indices, id: \.self) { i in
        One(picture: pictures[i], name: many == 1 ? "Picture" : "Picture \(i + 1) of \(many)", height: many == 1 ? 160 : many == 2 ? 128 : 84, isSquare: many > 1, conversation: conversation)
      }
    }
  }
}

private struct One: View {
  let picture: Picture
  let name: String
  let height: CGFloat
  let isSquare: Bool
  let conversation: Conversation
  @State private var image: UIImage?
  @State private var isGone = false
  @State private var isInSight = false
  @Environment(Looking.self) private var looking
  @Environment(\.album) private var album

  init(picture: Picture, name: String, height: CGFloat, isSquare: Bool, conversation: Conversation) {
    (self.picture, self.name, self.height, self.isSquare, self.conversation) = (picture, name, height, isSquare, conversation)
    _image = State(initialValue: conversation.known(picture).small.flatMap(UIImage.init(data:)))
  }

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control), shown = isSquare ? 1 : image.map { $0.size.width / $0.size.height } ?? 1
    let wide = height * min(max(shown, 0.45), 1.6)
    Button { looking.picture = picture } label: {
      Theme.quiet
        .frame(minWidth: 0, idealWidth: wide, maxWidth: wide, minHeight: height, maxHeight: height)
        .overlay {
          if let image { Image(uiImage: image).resizable().scaledToFill() } else {
            VStack(spacing: 6) {
              Sign("photo", Theme.soft).font(Theme.sign)
              if isGone { Text("Not there any more").style(Theme.note).foregroundStyle(Theme.soft).multilineTextAlignment(.center).dynamicTypeSize(...DynamicTypeSize.xxLarge) }
            }
            .padding(8)
          }
        }
        .clipShape(shape)
        .contentShape(shape)
        .overlay { shape.strokeBorder(Theme.edge) }
    }
    .buttonStyle(.plain)
    .disabled(isGone)
    .modifier(Source(id: picture.id, album: album))
    .accessibilityLabel(Text(verbatim: isGone ? "\(name), not there any more" : name))
    .accessibilityAddTraits(.isImage)
    .onScrollVisibilityChange(threshold: 0.01) { isInSight = $0 }
    .task(id: isInSight && conversation.ready) { // a long conversation may have many
      guard image == nil, isInSight, conversation.ready else { return }
      do { image = try await conversation.look(at: picture).small.flatMap(UIImage.init(data:)) } catch { isGone = (error as? LinkError)?.code == "gone" }
    }
  }
}

/// Where a picture comes from when it opens, and goes back to.
private struct Source: ViewModifier {
  let id: String
  let album: Namespace.ID?

  func body(content: Content) -> some View {
    if let album { content.matchedTransitionSource(id: id, in: album) } else { content }
  }
}

/// One picture on the whole screen. A tap or the way back closes it.
struct Large: View {
  let picture: Picture
  let conversation: Conversation
  @Environment(\.dismiss) private var dismiss
  @State private var image: UIImage?
  @State private var isWhole = false
  @State private var problem: String?

  init(picture: Picture, conversation: Conversation) {
    (self.picture, self.conversation) = (picture, conversation)
    _image = State(initialValue: conversation.known(picture).small.flatMap(UIImage.init(data:)))
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text("Picture").style(Theme.name, bold: true).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
        Spacer()
        SignButton("xmark", "Close") { dismiss() }
      }
      .padding(.leading, Theme.side)
      .padding(.trailing, 4)
      .bar()
      ZStack {
        Theme.quiet.ignoresSafeArea()
        if let image { Image(uiImage: image).resizable().scaledToFit().accessibilityLabel("Picture") }
        if let problem { Problem(problem).padding(Theme.side).frame(maxHeight: .infinity, alignment: .bottom) } else if !isWhole { ProgressView().tint(Theme.soft) }
      }
      .contentShape(.rect)
      .onTapGesture { dismiss() }
    }
    .background(Theme.paper)
    .toolbarVisibility(.hidden, for: .navigationBar)
    .accessibilityAction(.escape) { dismiss() }
    .task(id: conversation.ready) {
      guard !isWhole else { return }
      problem = nil
      do {
        if let shown = await (try conversation.look(at: picture, whole: true)).image() { (image, isWhole) = (UIImage(cgImage: shown), true) } else { problem = "This phone can't show it." }
      } catch { problem = (error as? LinkError)?.message ?? "Something went wrong. Open it again." }
    }
  }
}

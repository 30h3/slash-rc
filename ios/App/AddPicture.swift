import AVFoundation
import PhotosUI
import SlashRCKit
import SwiftUI

/// The button in the message box, at its left: pictures from the library, the camera, a file or the clipboard. The choosing is done on the system's own
/// screens, so the app sees only what somebody took there.
struct AddPicture: View {
  let conversation: Conversation
  let side: CGFloat // of the button at the other end
  @State private var isChoosing = false
  @State private var isShooting = false
  @State private var isRefused = false
  @State private var isBrowsing = false
  @State private var chosen: [PhotosPickerItem] = []
  @State private var about = "" // what they had seen when they went to choose
  @Environment(Looking.self) private var looking
  @Environment(Phone.self) private var phone

  var body: some View {
    let isFull = conversation.spare < 1, isOver = isChoosing || isShooting || isRefused || isBrowsing
    Menu {
      Button("Photos", systemImage: "photo.on.rectangle") { choose { isChoosing = true } }
      if UIImagePickerController.isSourceTypeAvailable(.camera) {
        Button("Camera", systemImage: "camera") { choose { if await AVCaptureDevice.requestAccess(for: .video) { isShooting = true } else { isRefused = true } } }
      }
      Button("Files", systemImage: "folder") { choose { isBrowsing = true } }
      PasteButton(payloadType: Pasted.self) { conversation.add($0.map { one in { one.file } }) }
    } label: {
      Image(systemName: "plus").font(Theme.sign(side * 0.45, .medium)).foregroundStyle(isFull ? Theme.off : Theme.soft).frame(width: side + 12).frame(maxHeight: .infinity).contentShape(.rect)
    }
    .disabled(isFull)
    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    .accessibilityLabel("Add a picture")
    .accessibilityShowsLargeContentViewer { Label("Add a picture", systemImage: "plus") }
    .photosPicker(isPresented: $isChoosing, selection: $chosen, maxSelectionCount: max(1, conversation.spare), selectionBehavior: .ordered, matching: .images)
    .onChange(of: chosen) {
      guard !chosen.isEmpty else { return }
      conversation.add(chosen.map { item in { try await item.loadTransferable(type: Data.self) ?? Data() } }, about: about)
      chosen = []
    }
    .fileImporter(isPresented: $isBrowsing, allowedContentTypes: [.image], allowsMultipleSelection: true) { files in
      conversation.add(((try? files.get()) ?? []).map { file in
        {
          let isLent = file.startAccessingSecurityScopedResource()
          defer { if isLent { file.stopAccessingSecurityScopedResource() } }
          return try Data(contentsOf: file)
        }
      }, about: about)
    }
    .fullScreenCover(isPresented: $isShooting) { Shutter { shot in conversation.add([{ shot.jpegData(compressionQuality: 0.95) ?? Data() }], about: about) }.ignoresSafeArea() }
    .alert("slash-rc may not use the camera", isPresented: $isRefused) {
      Button("Open Settings", action: openSettings)
      Button("Cancel", role: .cancel) {}
    } message: { Text("Allow it in Settings, or choose a picture that you have.") }
    .onChange(of: phone.calls) { (isChoosing, isShooting, isRefused, isBrowsing) = (false, false, false, false) } // as the large picture
    .task(id: isOver) {
      if isOver { return looking.isChoosing = true }
      guard looking.isChoosing, await elapsed(.seconds(0.6)) else { return } // until it has slid away
      looking.isChoosing = false
    }
    .onDisappear { looking.isChoosing = false }
  }

  private func choose(_ how: @escaping () async -> Void) {
    about = conversation.subject
    Task { await how() }
  }
}

/// A picture from the clipboard, in whatever form it has there.
private struct Pasted: Transferable {
  let file: Data
  static var transferRepresentation: some TransferRepresentation { DataRepresentation(importedContentType: .image) { Pasted(file: $0) } }
}

/// The system's camera, until there is a picture or somebody has had enough of it.
private struct Shutter: UIViewControllerRepresentable {
  let onShot: (UIImage) -> Void
  @Environment(\.dismiss) private var dismiss

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.delegate = context.coordinator
    return camera
  }
  func updateUIViewController(_ camera: UIImagePickerController, context: Context) {}
  func makeCoordinator() -> Finger { Finger(self) }

  final class Finger: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let shutter: Shutter
    init(_ shutter: Shutter) { self.shutter = shutter }

    func imagePickerController(_ camera: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      if let shot = info[.originalImage] as? UIImage { shutter.onShot(shot) }
      shutter.dismiss()
    }
    func imagePickerControllerDidCancel(_ camera: UIImagePickerController) { shutter.dismiss() }
  }
}

/// The pictures that go along with what is written, in the box above the words. Each can be looked at, and taken out again.
struct Chosen: View {
  let conversation: Conversation
  @Environment(\.room) private var room

  var body: some View {
    let pictures = conversation.pictures, words = pictures.count == 1 ? "A picture goes along." : "\(pictures.count) pictures go along."
    Group {
      if room.isTiny {
        Text(verbatim: words)
          .style(Theme.second)
          .foregroundStyle(Theme.soft)
          .dynamicTypeSize(...DynamicTypeSize.accessibility1)
          .padding(.horizontal, 14)
          .padding(.top, 8)
      } else {
        ScrollView(.horizontal) {
          HStack(spacing: 8) {
            ForEach(pictures.indices, id: \.self) { i in ChosenOne(picture: pictures[i], name: pictures.count == 1 ? "the picture" : "picture \(i + 1) of \(pictures.count)", conversation: conversation) }
          }
        }
        .contentMargins(.horizontal, 10, for: .scrollContent)
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .padding(.top, 10)
      }
    }
    .onChange(of: pictures.count, initial: true) { announce(words) }
  }
}

private struct ChosenOne: View {
  let picture: Picture
  let name: String
  let conversation: Conversation
  @Environment(Looking.self) private var looking
  @Environment(\.album) private var album

  var body: some View {
    Button { looking.open = .pictures(conversation.pictures.filter { $0.whole != nil }, at: picture.id, in: "box") } label: { Tile(picture: picture, size: 72) }
      .buttonStyle(.plain)
      .modifier(Source(id: "box \(picture.id)", album: album))
      .disabled(picture.whole == nil)
      .accessibilityLabel(Text(verbatim: picture.whole == nil ? "Getting \(name) ready" : "Look at \(name)"))
      .overlay(alignment: .topTrailing) {
        Button { conversation.takeOut(picture) } label: {
          Image(systemName: "xmark")
            .font(Theme.sign(11))
            .foregroundStyle(Theme.onInk)
            .frame(width: 24, height: 24)
            .background(Theme.ink, in: .circle)
            .overlay { Circle().strokeBorder(Theme.paper, lineWidth: 1.5) }
            .padding(4 + 6)
            .frame(width: Theme.hit, height: Theme.hit, alignment: .topTrailing)
            .contentShape(.rect(bottomLeadingRadius: Theme.hit)) // round, and a little further out: the middle of the picture is for looking at it
        }
        .offset(x: 6, y: -6)
        .accessibilityLabel(Text(verbatim: "Take out \(name)"))
      }
  }
}

/// A square of it, to recognise it by.
struct Tile: View {
  let picture: Picture
  let size: CGFloat

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control)
    Theme.quiet
      .frame(width: size, height: size)
      .overlay(alignment: .topLeading) { if let small = picture.small.flatMap(UIImage.init(data:)) { Image(uiImage: small).resizable().scaledToFill() } }
      .overlay { if picture.small == nil { ProgressView().tint(Theme.soft) } }
      .clipShape(shape)
      .contentShape(shape)
      .overlay { shape.strokeBorder(Theme.edge) }
      .accessibilityElement()
      .accessibilityAddTraits(.isImage)
  }
}

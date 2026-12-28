import AVKit
import SlashRCKit
import SwiftUI

/// What the tool shows somebody, where it did: pictures and films, then a row for every other file or for its page, and below them what it said about
/// them.
struct Sent: View {
  let shown: Shown
  let place: String // which record
  let conversation: Conversation
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let scenes = shown.scenes, pictures = scenes.filter { $0.kind == .picture }.map(\.picture)
    VStack(alignment: .leading, spacing: 8) {
      if !scenes.isEmpty {
        Spread(many: scenes.count) { look in
          ForEach(scenes) { file in
            if file.kind == .film { FilmTile(file: file, look: look, isAlone: scenes.count == 1, conversation: conversation) } else {
              Thumb(picture: file.picture, all: pictures, place: place, look: look, conversation: conversation)
            }
          }
        }
      }
      ForEach(shown.files) { FileRow(file: $0, conversation: conversation) }
      if let page = shown.page { PageRow(page: page) }
      if !shown.more.isEmpty { Text(verbatim: shown.more).style(Theme.note).foregroundStyle(Theme.soft) }
      if !shown.caption.isEmpty {
        Stack(pieces: Exact(shown.caption).pieces(type.most), style: Theme.body) { Text(verbatim: $0.plain).style(Theme.body).fixedSize(horizontal: false, vertical: true) }.foregroundStyle(Theme.ink)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

// MARK: - On its way here

/// A film or a file comes only once somebody asks for it, says how far it is, and stops as soon as they have had enough.
@Observable
final class Fetch {
  /// How many bytes of it are here, once it takes longer than a moment.
  var got: Int? { isSlow ? count : nil }
  private(set) var problem = ""
  /// All of it is here, and waits for their next tap: they were doing something else by then.
  private(set) var isLoaded = false
  private var count = 0
  private var isSlow = false
  @ObservationIgnored private var task: Task<Void, Never>?

  deinit { task?.cancel() }

  func tap(_ file: SentFile, in conversation: Conversation, _ looking: Looking, then open: @escaping (URL) -> Void) {
    guard task == nil else { return isSlow ? stop() : () } // the second half of a double tap doesn't stop it
    (problem, isLoaded, count) = ("", false, 0)
    if let here = conversation.fetched(file) { return open(here) }
    let began = ContinuousClock.now, asked = conversation.current?.id
    task = Task { [weak self, weak looking] in
      let patience = Task { if await elapsed(.seconds(0.3)) { self?.isSlow = true } }
      defer { patience.cancel() }
      do {
        let place = try await conversation.fetch(file) { self?.count = $0 }
        guard !Task.isCancelled else { return }
        self?.stop()
        // Nothing comes up over what somebody does by now, nor over a request that they haven't seen yet.
        if looking?.isIdle(since: began) == true, conversation.current?.id == asked { return open(place) }
        self?.isLoaded = true
        announce("\(file.name) is here.")
      } catch {
        guard !Task.isCancelled else { return }
        self?.stop()
        self?.problem = (error as? LinkError)?.message ?? "Something went wrong. Try again."
      }
    }
  }

  private func stop() {
    task?.cancel()
    (task, isSlow) = (nil, false)
  }

  /// "PDF · 1.2 MB", and while it comes "0.4 of 1.2 MB".
  func about(_ file: SentFile, in conversation: Conversation) -> String {
    guard let got else { return isLoaded ? "\(file.about) · loaded" : file.about }
    return conversation.ready ? Words.soFar(got, of: file.size ?? got) : Words.waits
  }

  /// From 0 to 1.
  func far(_ file: SentFile) -> Double? { got.map { min(1, Double($0) / Double(max(1, file.size ?? 1))) } }
}

private extension View {
  /// What somebody hears who listens to the screen. `does`: what a tap does as long as nothing is on its way.
  func says(_ file: SentFile, _ fetch: Fetch, in conversation: Conversation, does: String) -> some View {
    let far = fetch.far(file), about = far == nil || !conversation.ready ? fetch.about(file, in: conversation) : "loading"
    return accessibilityLabel(Text(verbatim: [file.name, about, fetch.problem, file.gone].filter { !$0.isEmpty }.joined(separator: ", ")))
      .accessibilityValue(Text(verbatim: far.map { "\(Int($0 * 100)) percent" } ?? ""))
      .accessibilityHint(far != nil ? "Stops it" : file.gone.isEmpty ? does : "")
      .accessibilityAddTraits(far == nil ? [] : .updatesFrequently)
  }
}

/// How much of it is here, along its lower edge.
private struct HowFar: View {
  let far: Double?

  var body: some View {
    if let far { GeometryReader { space in Theme.ink.frame(width: max(6, space.size.width * far), height: 3).frame(maxHeight: .infinity, alignment: .bottom) } }
  }
}

// MARK: - Rows

/// A file or a page: a sign, what it is called, and below that what it is. At its end stands what a tap does.
private struct RowFace: View {
  var sign: String?
  let title: String
  let about: String
  var trouble = "" // what is in the way
  var isWrong = false // … and nobody expected it
  var end: String?
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    HStack(spacing: 12) {
      if let sign, !type.isAccessibilitySize { Sign(sign, Theme.soft).font(Theme.sign).frame(width: 28 * Theme.scale(type)) } // letters of that size need the room
      VStack(alignment: .leading, spacing: 1) {
        Text(verbatim: title).style(Theme.body).foregroundStyle(isEnabled ? Theme.ink : Theme.soft).lineLimit(type.isAccessibilitySize ? 3 : 1).truncationMode(.middle)
        Text(verbatim: about).style(Theme.note).foregroundStyle(Theme.soft).monospacedDigit()
        if !trouble.isEmpty { Text(verbatim: trouble).style(Theme.note).foregroundStyle(isWrong ? Theme.wrong : Theme.soft).padding(.top, 2) }
      }
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      if let end { Sign(end, Theme.soft).font(Theme.second.font()).fontWeight(.medium) }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 9)
    .frame(minHeight: 56)
  }
}

private struct RowGround: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: Theme.control)
    configuration.label.background(configuration.isPressed ? Theme.said : Theme.quiet).clipShape(shape).contentShape(shape).overlay { shape.strokeBorder(Theme.edge) }
  }
}

/// Any file that isn't a picture or a film. A text opens in the app, and the system shows whatever else it can.
private struct FileRow: View {
  let file: SentFile
  let conversation: Conversation
  @Environment(Looking.self) private var looking

  var body: some View {
    let fetch = looking.fetch(file)
    Button { fetch.tap(file, in: conversation, looking, then: open) } label: {
      RowFace(
        sign: "doc", title: file.name, about: fetch.about(file, in: conversation), trouble: fetch.problem.isEmpty ? file.gone : fetch.problem, isWrong: !fetch.problem.isEmpty,
        end: fetch.got != nil ? "stop.fill" : file.gone.isEmpty ? "chevron.right" : nil
      )
      .overlay { HowFar(far: fetch.far(file)) }
    }
    .buttonStyle(RowGround())
    .disabled(!file.gone.isEmpty)
    .says(file, fetch, in: conversation, does: "Opens it here")
  }

  private func open(_ url: URL) { if file.words(at: url) == nil { looking.file = url } else { looking.open = .text(file, url) } }
}

/// A page that the tool has published. An artifact opens over the conversation.
private struct PageRow: View {
  let page: Shown.Page
  @State private var isOpen = false
  @AccessibilityFocusState private var isRead: Bool // aloud
  @Environment(Looking.self) private var looking
  @Environment(\.openURL) private var openURL

  var body: some View {
    Button(action: open) { RowFace(sign: "macwindow", title: page.title, about: page.about, end: page.isArtifact ? "chevron.right" : "arrow.up.right") }
      .buttonStyle(RowGround())
      .accessibilityLabel(Text(verbatim: "\(page.title), \(page.about)"))
      .accessibilityHint(page.isArtifact ? "Opens it here" : "Opens it outside of this app")
      .accessibilityRemoveTraits(.isButton)
      .accessibilityAddTraits(.isLink)
      .accessibilityFocused($isRead)
      .onChange(of: looking.pagesClosed) { if isOpen { (isOpen, isRead) = (false, true) } } // back to where somebody was who listens to the screen
  }

  private func open() {
    guard page.isArtifact else { return openURL(page.url) }
    isOpen = true
    looking.page = Looking.Page(id: page.url)
  }
}

// MARK: - Films

/// A film, before it plays: how it begins, if the computer could make a picture of that, and below it what a file's row says.
private struct FilmTile: View {
  let file: SentFile
  let look: Still.Look
  let isAlone: Bool
  let conversation: Conversation
  @State private var trouble: LinkError? // with that picture. Nobody has to know
  @Environment(Looking.self) private var looking

  var body: some View {
    let fetch = looking.fetch(file)
    VStack(alignment: .leading, spacing: 6) {
      Button { fetch.tap(file, in: conversation, looking) { looking.open = .film(file, $0) } } label: {
        Group {
          if isAlone {
            Under {
              scene(fetch)
              VStack(spacing: 0) {
                Rule()
                RowFace(title: file.name, about: fetch.about(file, in: conversation), trouble: fetch.problem, isWrong: true)
              }
            }
          } else { scene(fetch).overlay(alignment: .bottomLeading) { corner(fetch) } }
        }
        .overlay { HowFar(far: fetch.far(file)) }
      }
      .buttonStyle(RowGround())
      .says(file, fetch, in: conversation, does: "Plays it")
      if !isAlone, !fetch.problem.isEmpty { Text(verbatim: fetch.problem).style(Theme.note).foregroundStyle(Theme.wrong).accessibilityHidden(true) }
    }
  }

  /// In the corner of a small one stands how large it is, or how far. Where that would touch the sign, the sign is enough.
  private func corner(_ fetch: Fetch) -> some View {
    ViewThatFits {
      if let got = fetch.got, let size = file.size { tag(Words.soFar(got, of: size)) }
      tag(fetch.far(file).map { "\(Int($0 * 100)) %" } ?? file.size.map(Words.bytes) ?? "Film")
      Color.clear.frame(width: 1, height: 1)
    }
  }

  private func tag(_ words: String) -> some View {
    let tag = Tag(words: words).padding(.top, -6).fixedSize()
    return VStack(alignment: .leading, spacing: 0) { // the sign is in the middle: as much as there is below it is above
      tag.hidden()
      Color.clear.frame(width: 1, height: Self.sign)
      tag
    }
  }

  private static let sign: CGFloat = 52

  private func scene(_ fetch: Fetch) -> some View {
    Group { if file.extent != nil { Still(picture: file.picture, look: look, conversation: conversation, problem: $trouble) } else { Shaped(ratio: isAlone ? 16 / 9 : 1, most: isAlone ? 220 : .infinity) { Color.clear } } }
      .overlay {
        Image(systemName: fetch.got == nil ? "play.fill" : "stop.fill")
          .font(Theme.sign(20))
          .foregroundStyle(Theme.onInk)
          .frame(width: Self.sign, height: Self.sign)
          .background { Circle().fill(Theme.ink).strokeBorder(Theme.onInk, lineWidth: 1.5) } // to be seen on whatever it shows
      }
  }
}

/// A film on the whole screen.
struct Film: View {
  let file: SentFile
  let url: URL
  @State private var player: AVPlayer?
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(spacing: 0) {
      ViewerBar(title: file.name, file: url) { dismiss() }
      ZStack {
        Theme.quiet.ignoresSafeArea()
        if let player { VideoPlayer(player: player).ignoresSafeArea(edges: .horizontal) }
        if let problem { Problem(problem).padding(Theme.side) }
      }
    }
    .background(Theme.paper)
    .toolbarVisibility(.hidden, for: .navigationBar)
    .accessibilityAction(.escape) { dismiss() }
    .task {
      let film = AVURLAsset(url: url)
      guard (try? await film.load(.isPlayable)) == true else { return problem = "This phone can't play it. Another app may: share it from here." }
      // With sound it is meant to be heard, also if the phone is set to silent. One without leaves alone what is playing.
      let hasSound = (try? await film.loadTracks(withMediaType: .audio))?.isEmpty == false
      try? AVAudioSession.sharedInstance().setCategory(hasSound ? .playback : .ambient)
      player = AVPlayer(playerItem: AVPlayerItem(asset: film))
      player?.play()
    }
    .onDisappear {
      player?.pause()
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}

// MARK: - Texts

/// A text that the tool has sent: Markdown laid out as its replies are, and any other letter for letter, as what a command prints.
struct TextPage: View {
  let file: SentFile
  let url: URL
  private let words: String
  @Environment(\.dismiss) private var dismiss

  init(file: SentFile, url: URL) { (self.file, self.url, words) = (file, url, file.words(at: url) ?? "") }

  var body: some View {
    let isEmpty = words.allSatisfy(\.isWhitespace), isLaidOut = isEmpty || file.type == "text/markdown"
    VStack(spacing: 0) {
      ViewerBar(title: file.name, file: url) { dismiss() }
      ScrollView {
        Group {
          if isEmpty { Text("There is nothing in it.").style(Theme.body).foregroundStyle(Theme.soft) } else if isLaidOut { MarkdownText(.of(words)) } else { Command(text: Exact(words), style: Theme.second) }
        }
          .padding(Theme.side)
          .frame(maxWidth: Theme.widest, alignment: .leading)
          .frame(maxWidth: .infinity)
      }
      .background { (isLaidOut ? Theme.paper : Theme.computer).ignoresSafeArea() }
    }
    .background(Theme.paper)
    .toolbarVisibility(.hidden, for: .navigationBar)
    .accessibilityAction(.escape) { dismiss() }
  }
}

import Foundation

/// What the tool shows somebody: files that it has sent, or a page that it has published. docs/harness.md has the record.
public struct Shown: Sendable, Equatable {
  /// A page on the web.
  public struct Page: Sendable, Equatable {
    public let title: String
    public let url: URL
    /// "Artifact, updated"
    public let about: String
    /// Those open in this app. Any other page opens where pages do, or in the app that it belongs to.
    public let isArtifact: Bool
  }

  public let caption: String
  /// Pictures and films, in the order in which they were sent.
  public let scenes: [SentFile]
  /// The rest, and whatever can't be had any more.
  public let files: [SentFile]
  /// How many there are besides these, in words, or "".
  public let more: String
  public let page: Page?

  @MainActor init(_ json: JSON) {
    let all = json["files"].list.prefix(40).compactMap(SentFile.init)
    caption = (json["text"].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    (scenes, files) = (all.filter { $0.kind != .other && $0.gone.isEmpty }, all.filter { $0.kind == .other || !$0.gone.isEmpty })
    more = json["more"].count(100_000).map { $0 > 0 ? Words.andMore($0) : "" } ?? ""
    page = Page(json["page"])
  }

  /// Nothing is left of it: the computer had only the bytes, and doesn't have them any more.
  public var isEmpty: Bool { scenes.isEmpty && files.isEmpty && page == nil && more.isEmpty && caption.isEmpty }

  /// For somebody who listens, as it comes in.
  var spoken: String {
    let what = page.map { "\($0.title), \($0.about)" } ?? (scenes + files).map(\.name).joined(separator: ", ")
    return [what, caption].filter { !$0.isEmpty }.joined(separator: ": ")
  }
}

extension Shown.Page {
  /// Nil for an address that isn't on the web, or that nobody could open.
  @MainActor init?(_ json: JSON) {
    guard let address = json["url"].text, address.count <= 4000, let url = URL(string: address), url.scheme == "https", url.host()?.isEmpty == false else { return nil }
    let name = (json["title"].text ?? "").brief.inPlace
    (self.url, title, about, isArtifact) = (url, name.isEmpty ? "Untitled" : name, Words.aboutPage(json), json["what"].text == "Artifact")
  }
}

extension URL {
  /// Whether a link leads to one of Claude's artifacts. iOS would hand it to Claude's own app.
  public var isArtifact: Bool {
    guard scheme == "https", host()?.lowercased() == "claude.ai", port == nil, user() == nil else { return false }
    let path = standardized.path()
    return ["/artifact/", "/code/artifact/", "/public/artifacts/"].contains { path.hasPrefix($0) && path != $0 }
  }
}

/// A file that the tool has sent, as far as the record of it goes. What is in it comes from the computer once somebody wants to see it.
public struct SentFile: Identifiable, Sendable, Hashable {
  public enum Kind: Sendable { case picture, film, other }

  public let id: String
  public let name: String
  public let type: String // as in "application/pdf"
  public let size: Int? // in bytes
  public let extent: Extent?
  /// "PDF · 1.2 MB"
  public let about: String
  /// Why it can't be had, or "".
  public let gone: String
  /// For one that is a picture.
  public let picture: Picture

  @MainActor init?(_ json: JSON) {
    guard let id = json["id"].text, let picture = Picture(json) else { return nil }
    let name = (json["name"].text ?? "").brief
    (self.id, self.picture, type, size, extent) = (id, picture, picture.type, picture.size, picture.extent)
    self.name = name.isEmpty ? "File" : name.inPlace
    (about, gone) = Words.aboutFile(name, type: type, size: size, gone: json["gone"].text)
  }

  public var kind: Kind {
    switch type {
    case "image/jpeg", "image/png", "image/webp", "image/gif": .picture
    case "video/mp4", "video/quicktime", "video/webm": .film
    default: .other
    }
  }

  /// What is in it once it is here, if those are words that the app shows itself: not too many, and nothing that was made for a program. Colours that are meant
  /// for a terminal are left out.
  public func words(at place: URL) -> String? {
    let isText = type.hasPrefix("text/") && type != "text/html" || ["application/json", "application/xml", "application/yaml", "application/octet-stream"].contains(type)
    guard isText, (size ?? .max) <= 300_000, let data = try? Data(contentsOf: place), let all = String(data: data, encoding: .utf8) else { return nil }
    let words = all.replacing(/\u{1B}\[[0-9;]*m/, with: "")
    return words.unicodeScalars.contains { $0.value < 9 || (14..<32).contains($0.value) } ? nil : words
  }
}

/// How large something is that can be seen, in its own pixels and upright.
public struct Extent: Sendable, Hashable {
  public let width: Int
  public let height: Int
  public var ratio: Double { Double(width) / Double(height) }

  public init(width: Int, height: Int) { (self.width, self.height) = (width, height) }

  init?(_ json: JSON) {
    guard let w = json["w"].count(200_000), let h = json["h"].count(200_000), w > 0, h > 0 else { return nil }
    (width, height) = (w, h)
  }
}

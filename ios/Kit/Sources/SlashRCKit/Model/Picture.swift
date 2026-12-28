import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A picture that goes along with what somebody writes. Of one from another phone there is only what the computer's record says of it, until
/// somebody looks at it.
public struct Picture: Identifiable, Sendable {
  public let id: String
  public private(set) var type = "" // as in "image/png"
  /// A small JPEG, to show beside words.
  public internal(set) var small: Data?
  public internal(set) var whole: Data?

  /// One that somebody has just chosen. Until it is ready to go there is nothing to see.
  init() { id = randomId() }

  init?(_ json: JSON) {
    guard let id = json["id"].text else { return nil }
    (self.id, type) = (id, json["type"].text ?? "")
  }

  var size: Int { (small?.count ?? 0) + (whole?.count ?? 0) }

  /// As a new one: the computer takes each only once.
  var again: Picture {
    var new = Picture()
    (new.type, new.small, new.whole) = (type, small, whole)
    return new
  }
}

extension Picture: Hashable {
  /// What it shows never changes, so nobody has to compare megabytes.
  public static func == (a: Picture, b: Picture) -> Bool { a.id == b.id && (a.small == nil) == (b.small == nil) && (a.whole == nil) == (b.whole == nil) }
  public func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

// MARK: - Making one ready

/// Makes them ready one after the other: a photo takes a lot of memory for a moment.
actor Darkroom {
  static let shared = Darkroom()

  func make(_ picture: Picture, from file: Data, most: Int) throws -> Picture {
    var picture = picture
    try picture.make(from: file, most: most)
    return picture
  }
}

extension Picture {
  private static let longest = 2000.0, preview = 480.0

  /// Written anew from a file, upright and no longer than that, so that nothing is in it but what it shows: where and when a photo was taken
  /// stays on the phone. A screenshot stays a PNG, which keeps its letters sharp, unless that takes too much. `most`: bytes that the
  /// computer takes.
  fileprivate mutating func make(from file: Data, most: Int) throws {
    let source = CGImageSourceCreateWithData(file as CFData, nil)
    let about = source.flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] } ?? [:]
    let pixels = [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight].reduce(1) { $0 * (about[$1] as? Int ?? 0) }
    guard pixels <= 250_000_000 else { throw Self.tooBig } // the phone hasn't the memory to read it
    let small: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: Self.longest]
    guard let source, let image = CGImageSourceCreateThumbnailAtIndex(source, 0, small as CFDictionary) else {
      throw LinkError(message: "This phone can't read it. Is it a picture?")
    }
    let png = CGImageSourceGetType(source) as String? == UTType.png.identifier ? Self.drawn(image, Self.longest, isClear: true).written(.png) : nil
    let isPNG = png.map { $0.count <= min(most, 3 << 20) } ?? false
    let whole = isPNG ? png! : Self.drawn(image, Self.longest).written(.jpeg, 0.85)
    guard whole.count <= most else { throw Self.tooBig }
    let shown = Self.drawn(image, Self.preview), tries = [0.7, 0.5, 0.3, 0.1].lazy.map { shown.written(.jpeg, $0) }
    (type, self.small, self.whole) = (isPNG ? "image/png" : "image/jpeg", tries.first { $0.count <= 40_000 }, whole)
  }

  private static let tooBig = LinkError(message: "This picture is too big.")

  /// In the colours and the eight bits that everybody can read. What is transparent stays so only in a PNG, and is white in a JPEG.
  private static func drawn(_ image: CGImage, _ longest: Double, isClear: Bool = false) -> CGImage {
    let isClear = isClear && ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let scale = min(1, longest / Double(max(image.width, image.height)))
    let box = CGRect(x: 0, y: 0, width: max(1, (Double(image.width) * scale).rounded()), height: max(1, (Double(image.height) * scale).rounded()))
    let paper = CGContext(
      data: nil, width: Int(box.width), height: Int(box.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: (isClear ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue)!
    if !isClear {
      paper.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
      paper.fill(box)
    }
    paper.interpolationQuality = .high
    paper.draw(image, in: box)
    return paper.makeImage()!
  }
}

private extension CGImage {
  func written(_ type: UTType, _ quality: Double = 1) -> Data {
    let data = NSMutableData(), out = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, self, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    CGImageDestinationFinalize(out)
    return data as Data
  }
}

// MARK: - Keeping them

/// The pictures of a computer's sessions that this phone has. Only in memory, and only so many: the oldest go first, and come from the
/// computer again when somebody looks.
struct Album {
  static let most = 64 << 20
  private var all: [Picture] = []

  subscript(id: String) -> Picture? { all.first { $0.id == id } }

  mutating func keep(_ picture: Picture) {
    all.removeAll { $0.id == picture.id }
    all.append(picture)
    while all.count > 1, all.reduce(0, { $0 + $1.size }) > Self.most { all.removeFirst() }
  }
}

import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import SlashRCKit

@Suite("pictures") struct PictureTests {
  /// Red above and blue below, or dots of any colour, which no format makes small.
  private func image(_ width: Int, _ height: Int, dots: Bool = false, clear: Bool = false) -> CGImage {
    let paper = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 4 * width, space: CGColorSpace(name: CGColorSpace.displayP3)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    if dots {
      let bytes = paper.data!.bindMemory(to: UInt32.self, capacity: width * height)
      for i in 0..<width * height { bytes[i] = .random(in: 0...0xFFFFFF) | 0xFF00_0000 }
    } else if !clear {
      for (i, colour) in [CGColor(srgbRed: 0, green: 0, blue: 1, alpha: 1), CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)].enumerated() {
        paper.setFillColor(colour)
        paper.fill(CGRect(x: 0, y: i * height / 2, width: width, height: height / 2)) // from below
      }
    }
    return paper.makeImage()!
  }

  /// As a camera or a program writes it, with all it knows.
  private func file(_ image: CGImage, _ type: UTType, turned: Int = 1) -> Data {
    let data = NSMutableData(), out = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
    let about: [CFString: Any] = [
      kCGImagePropertyOrientation: turned,
      kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 45.5, kCGImagePropertyGPSLongitudeRef: "E"],
      kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:01:05 09:00:00", kCGImagePropertyExifUserComment: "a secret"],
      kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "Example", kCGImagePropertyTIFFModel: "Camera", kCGImagePropertyTIFFOrientation: turned],
      kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGAuthor: "Somebody", kCGImagePropertyPNGDescription: "a secret"],
    ]
    CGImageDestinationAddImage(out, image, about as CFDictionary)
    #expect(CGImageDestinationFinalize(out))
    return data as Data
  }

  /// What a file says about itself, and the colour of a place in it, from its upper left corner.
  private func about(_ data: Data?) throws -> (type: String, width: Int, height: Int, said: [String: Any], at: (Int, Int) -> [Int]) {
    let source = try #require(CGImageSourceCreateWithData((data ?? Data()) as CFData, nil)), image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    let said = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any] ?? [:]
    return (CGImageSourceGetType(source) as String? ?? "", image.width, image.height, said, { x, y in
      let one = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      one.draw(image, in: CGRect(x: -x, y: y - image.height + 1, width: image.width, height: image.height))
      return (0..<4).map { Int(one.data!.load(fromByteOffset: $0, as: UInt8.self)) }
    })
  }

  private func made(_ file: Data, most: Int = 5 << 20) async throws -> Picture {
    var picture = Picture()
    let id = picture.id
    #expect(picture.whole == nil)
    try await picture.make(from: file, most: most)
    #expect(picture.id == id)
    return picture
  }

  @Test("a photo becomes a JPEG: upright, small enough, and without what the camera wrote into it", arguments: [UTType.jpeg, .heic]) func photo(_ type: UTType) async throws {
    let file = file(image(3000, 2000), type, turned: 6) // held upright: what is left in the file is up
    #expect(try about(file).said["{GPS}"] != nil && file.range(of: Data("2026:01:05".utf8)) != nil)
    let picture = try await made(file), whole = try about(picture.whole), small = try about(picture.small)
    #expect(picture.type == "image/jpeg" && whole.type == "public.jpeg" && small.type == "public.jpeg")
    #expect(abs(whole.width - 1333) < 2 && whole.height == 2000 && small.width == 320 && small.height == 480)
    #expect(picture.small!.count <= 40_000)
    for (one, shown) in [(whole, picture.whole!), (small, picture.small!)] {
      #expect(one.said["{GPS}"] == nil && one.said["{TIFF}"] == nil && (one.said["Orientation"] as? Int ?? 1) == 1)
      for word in ["2026:01:05", "Example", "Camera", "a secret"] { #expect(shown.range(of: Data(word.utf8)) == nil) }
    }
    // Red was above and is on the right now.
    let (left, right) = (whole.at(100, 1000), whole.at(1200, 1000))
    #expect(left[2] > 200 && left[0] < 60 && right[0] > 200 && right[2] < 60)
  }

  @Test("a screenshot stays a PNG, as large as it is, without what a program wrote into it") func screenshot() async throws {
    let file = file(image(400, 868), .png)
    #expect(file.range(of: Data("Somebody".utf8)) != nil)
    let picture = try await made(file), whole = try about(picture.whole), small = try about(picture.small)
    #expect(picture.type == "image/png" && whole.type == "public.png" && (whole.width, whole.height) == (400, 868))
    #expect((small.width, small.height) == (221, 480))
    for word in ["Somebody", "a secret", "2026:01:05"] { #expect(picture.whole!.range(of: Data(word.utf8)) == nil) }
    #expect(whole.at(200, 100) == [255, 0, 0, 255] && whole.at(200, 800) == [0, 0, 255, 255])
  }

  @Test("what is transparent stays so, but white in the small one, where letters on it can be read") func transparent() async throws {
    let picture = try await made(file(image(300, 300, clear: true), .png))
    #expect(try about(picture.whole).at(150, 150)[3] == 0)
    #expect(try about(picture.small).at(150, 150) == [255, 255, 255, 255])
  }

  @Test("a PNG that would take too much becomes a JPEG") func large() async throws {
    let picture = try await made(file(image(1500, 1500, dots: true), .png))
    #expect(picture.type == "image/jpeg" && picture.whole!.count < 3 << 20 && picture.small!.count <= 40_000)
  }

  @Test("it says what is wrong with one that can't go") func wrong() async throws {
    await #expect { try await made(Data("Hello".utf8)) } throws: { ($0 as? LinkError)?.message == "This phone can't read it. Is it a picture?" }
    let dots = file(image(1000, 1000, dots: true), .png)
    await #expect { try await made(dots, most: 100_000) } throws: { ($0 as? LinkError)?.message == "This picture is too big." }
  }

  @Test("of the pictures that were looked at the oldest go first") func album() {
    var album = Album(), all: [Picture] = []
    for _ in 0..<5 {
      var picture = Picture()
      picture.whole = Data(count: Album.most / 4)
      all.append(picture)
      album.keep(picture)
    }
    #expect(all.map { album[$0.id] != nil } == [false, true, true, true, true])
    album.keep(all[1]) // looked at again
    album.keep(all[0])
    #expect(all.map { album[$0.id] != nil } == [true, true, false, true, true])
    var huge = Picture()
    huge.whole = Data(count: Album.most * 2)
    album.keep(huge)
    #expect(album[huge.id] != nil && album[all[0].id] == nil)
  }
}

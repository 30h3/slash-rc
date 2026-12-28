import CoreGraphics
import Foundation
import ImageIO

// A photo as an iPhone makes it, and what is in a picture that has arrived at the computer:
//   photo make <file.heic>   12 megapixels, stored lying on its side, with a place and a time in it. Upright its quarters are red, green, blue and yellow
//   photo about <file>       as JSON: type, size, how it is to be turned, the colours of its quarters as they are stored, and what is written in it
let colours: [(name: String, rgb: [CGFloat])] = [("red", [0.8, 0.1, 0.1]), ("green", [0.1, 0.6, 0.2]), ("blue", [0.1, 0.2, 0.8]), ("yellow", [0.9, 0.8, 0.1])]
let what = CommandLine.arguments[1], file = URL(fileURLWithPath: CommandLine.arguments[2]) as CFURL
func canvas(_ width: Int, _ height: Int) -> CGContext {
  CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
}

if what == "make" {
  let c = canvas(4032, 3024)
  // From the top left: what stands at the top right, the bottom right, the top left and the bottom left once it is upright.
  for (i, colour) in [1, 3, 0, 2].enumerated() {
    c.setFillColor(CGColor(srgbRed: colours[colour].rgb[0], green: colours[colour].rgb[1], blue: colours[colour].rgb[2], alpha: 1))
    c.fill(CGRect(x: i % 2 * 2016, y: i < 2 ? 1512 : 0, width: 2016, height: 1512))
  }
  let made: [CFString: Any] = [
    kCGImagePropertyOrientation: 6, kCGImageDestinationLossyCompressionQuality: 0.8,
    kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:12:24 18:30:00", kCGImagePropertyExifLensModel: "back camera"],
    kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "Example", kCGImagePropertyTIFFModel: "Example phone", kCGImagePropertyTIFFDateTime: "2026:12:24 18:30:00"],
    kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 45.5, kCGImagePropertyGPSLongitudeRef: "E"],
  ]
  let to = CGImageDestinationCreateWithURL(file, "public.heic" as CFString, 1, nil)!
  CGImageDestinationAddImage(to, c.makeImage()!, made as CFDictionary)
  exit(CGImageDestinationFinalize(to) ? 0 : 1)
}

let from = CGImageSourceCreateWithURL(file, nil)!, image = CGImageSourceCreateImageAtIndex(from, 0, nil)!, said = CGImageSourceCopyPropertiesAtIndex(from, 0, nil) as! [String: Any]
let small = canvas(40, 40)
small.draw(image, in: CGRect(x: 0, y: 0, width: 40, height: 40))
let dots = small.data!.assumingMemoryBound(to: UInt8.self)
let quarters = [(10, 10), (30, 10), (10, 30), (30, 30)].map { x, y in
  colours.min { a, b in
    let far = { (c: [CGFloat]) in (0..<3).reduce(0) { $0 + abs(c[$1] * 255 - CGFloat(dots[(y * 40 + x) * 4 + $1])) } }
    return far(a.rgb) < far(b.rgb)
  }!.name
}
let written = said.flatMap { key, value in (value as? [String: Any])?.keys.map { "\(key.trimmingCharacters(in: ["{", "}"])) \($0)" } ?? [] }.sorted()
let about: [String: Any] = ["type": CGImageSourceGetType(from)! as String, "size": [image.width, image.height], "turned": said["Orientation"] as? Int ?? 1, "quarters": quarters, "written": written]
print(String(decoding: try JSONSerialization.data(withJSONObject: about, options: [.sortedKeys]), as: UTF8.self))

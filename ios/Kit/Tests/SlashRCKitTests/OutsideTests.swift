import CoreGraphics
import Foundation
import ImageIO
import Testing
@testable import SlashRCKit

/// A computer that was taken over, or somebody else at its address, can say anything. Nothing of it may end the app, or fill the phone.
@Suite("what comes from outside") struct OutsideTests {
  @Test("a number that makes no sense is none, or as much as there can be") func numbers() throws {
    func number(_ text: String) throws -> JSON { try JSON(Bytes("[\(text)]".utf8)).list[0] }
    for (text, count, span) in [("7", 7, 7), ("1e300", 1000, 2_592_000_000), ("1e999", 1000, 2_592_000_000), ("-1e300", nil, 0), ("-1", nil, 0), ("0.5", nil, 0.5), ("-0", 0, 0)] as [(String, Int?, Double)] {
      let n = try number(text)
      #expect(n.count(1000) == count && n.span == span, "\(text)")
    }
    for text in ["\"7\"", "true", "null", "[7]"] { #expect(try number(text).count(9) == nil && number(text).span == nil && number(text).time == nil) }
    #expect(try number("1798761600000").time == Date(timeIntervalSince1970: 1_798_761_600))
    for text in ["1e300", "-1", "1e999", "4.2e12"] { #expect(try number(text).time == nil) }
  }

  @Test("a name is no longer than eighty letters, and none of them is made of thousands of signs") func names() {
    #expect(String(repeating: "x", count: 2_000_000).brief == String(repeating: "x", count: 79) + "…")
    let tower = "e" + String(repeating: "\u{301}", count: 100_000)
    #expect(tower.count == 1 && tower.brief.unicodeScalars.count <= 801)
    #expect(" mac\u{200B}-mini\n\u{202E}(2)\u{0} ".brief == "mac-mini (2)" && "\u{2060}\n".brief == "")
    #expect("mac\u{200D}-mini\u{FE0F}".looksLike("Mac-mini") && !"mac-mini".looksLike("mac-mini 2"))
    #expect("क्षत्रिय का कंप्यूटर".brief == "क्षत्रिय का कंप्यूटर" && "👩‍👩‍👧‍👦".brief == "👩‍👩‍👧‍👦" && "".brief == "")
    #expect(shortPath("/" + String(repeating: "a/", count: 1_000_000) + "atlas", 80).count <= 80)
    #expect(Entry(["v": 1, "way": "home", "name": .text(tower), "id": "a", "key": .text(Bytes(repeating: 7, count: 32).b64u), "base": "http://192.168.1.20"])!.name == tower.brief)
    #expect("Not\nthis\u{202E} one\u{0}.  \u{301}\u{301}".line(200) == "Not this one." && String(repeating: "a b", count: 200).line(9) == "a ba ba b")
  }

  @Test("a code can only name an address that there is") @MainActor func addresses() {
    for good in ["http://192.168.1.20:9480", "http://studio.local", "https://[fd00::20]:9480", "http://127.0.0.1:65535"] { #expect(address(Substring(good))?.absoluteString == good) }
    for bad in [
      "http://192.168.1.20:65536", "http://192.168.1.20:0", "http://192.168.1.20:99999", "http://192.168.1.20:9223372036854775807", "http://192.168.1.20:99999999999999999999999", "http://192.168.1.20:",
      "http://user:word@192.168.1.20:9480", "http://192.168.1.20:9480@8.8.8.8", "http://8%2e8.8.8", "http://\u{FF18}.8.8.8", "http://8.8.8.8.", "http://", "ftp://192.168.1.20",
    ] {
      #expect(address(Substring(bad)) == nil, "\(bad)")
      #expect(!Phone.isCode("\(bad)/#p=abcdefgh.\(String(repeating: "A", count: 43))"))
    }
    #expect(RelayAddress("wss://relay.example.org:65536/v1") == nil && RelayAddress("wss://relay.example.org:99999999999999999999/v1") == nil && RelayAddress("wss://relay.example.org:8443/v1")?.host == "relay.example.org:8443")
  }

  @Test("which addresses can be on a home network, however they are written") func near() {
    for home in ["192.168.1.20", "10.0.0.1", "172.16.0.1", "172.31.255.255", "169.254.3.4", "127.0.0.1", "100.64.0.1", "100.127.255.1", "0x7f.1", "::1", "[::1]", "fe80::1", "fd12:3456::1", "::ffff:192.168.1.2", "studio.local", "studio", "home.example.org"] {
      #expect(isNear(home), "\(home)")
    }
    for far in ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.128.0.1", "100.63.0.1", "192.0.2.1", "192.169.0.1", "134744072", "0x8.8.8.8", "010.8.8.8", "8.8.2056", "0.0.0.0", "2001:db8::1", "[2001:db8::1]", "::ffff:8.8.8.8", "::"] {
      #expect(!isNear(far), "\(far)")
    }
  }

  @Test("a stream is taken apart in whatever pieces it comes, and an event without an end ends it") func events() {
    func data(_ text: String) -> Data { Data(text.utf8) }
    var stream = Events()
    #expect(stream.take(data("data: a\n\ndata")) == [data("a")] && stream.take(data(": b\n")) == [])
    #expect(stream.take(data("\n: still here\n\ndata: c\n\ndata: d")) == [data("b"), data("c")] && stream.take(data("\n\n")) == [data("d")])
    for _ in 0..<16 { #expect(stream.take(Data(repeating: 65, count: 1 << 20)) == []) }
    #expect(stream.take(data("A")) == nil)
  }

  @Test("a picture that is small as a file and huge on a screen isn't opened") func pixels() async {
    /// A white one: a file of some kilobytes.
    func white(_ width: Int, _ height: Int) -> Data {
      let paper = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!, data = NSMutableData()
      let out = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
      CGImageDestinationAddImage(out, paper.makeImage()!, nil)
      CGImageDestinationFinalize(out)
      return data as Data
    }
    func shown(_ file: Data?) async -> [Int]? {
      var picture = Picture()
      picture.whole = file
      return await picture.image().map { [$0.width, $0.height] }
    }
    let huge = white(8000, 7600), large = white(5000, 3000), little = white(480, 270)
    #expect(huge.count < 1 << 20)
    for (file, size) in [(huge, nil), (large, [5000, 3000]), (little, [480, 270]), (nil, nil), (Data("No picture".utf8), nil)] as [(Data?, [Int]?)] { #expect(await shown(file) == size) }
    #expect(await Picture.small(little) == little)
    for file in [huge, Data()] { #expect(await Picture.small(file) == nil) }
  }
}

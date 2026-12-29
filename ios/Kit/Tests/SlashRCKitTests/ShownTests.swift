import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import SlashRCKit

@MainActor @Suite("what the tool shows") struct ShownTests {
  private func shown(_ json: JSON) throws -> Shown { try #require(Record(json.with("kind", "shown").with("id", "r"))).shown }
  private func file(_ more: JSON) -> JSON { more.members.reduce(["id": "kJ3aaaaaaaaaaaaaaaaaaa", "name": "home.png", "type": "image/png", "size": 692_988]) { $0.with($1.name, $1.value) } }

  @Test("pictures and films stand first, then a row for every other file, and for one that can't be had any more") func files() throws {
    let s = try shown(["text": " Home, at 390 px\n", "more": 3, "files": [
      file(["id": "a", "name": "report.pdf", "type": "application/pdf", "size": 1_200_000]), file(["id": "b", "w": 751, "h": 1568]), file(["id": "c", "name": "walk.mp4", "type": "video/mp4", "size": 12_400_000]),
      file(["id": "d", "gone": "missing"]), file(["id": "e", "name": "all.zip", "type": "application/zip", "size": 140_000_000, "gone": "big"]), file(["id": "f", "gone": "room"]), file(["id": "g", "gone": "eaten"]),
    ]])
    #expect(s.caption == "Home, at 390 px" && s.page == nil && s.more == "3 more are on your computer.")
    #expect(s.scenes.map(\.id) == ["b", "c"] && s.scenes.map(\.kind) == [.picture, .film] && s.files.map(\.id) == ["a", "d", "e", "f", "g"])
    #expect(s.scenes.map(\.about) == ["Picture · 693 kB", "Film · 12 MB"] && s.files.map(\.about) == ["PDF · 1.2 MB", "Picture · 693 kB", "ZIP · 140 MB", "Picture · 693 kB", "Picture · 693 kB"])
    let gone = "It isn't on your computer any more, or was changed since."
    #expect(s.files.map(\.gone) == ["", gone, "It's too big to send to a phone.", "There was no room for it on your computer.", gone])
    #expect(s.scenes[0].extent == Extent(width: 751, height: 1568) && s.scenes[0].picture.extent == s.scenes[0].extent && s.scenes[1].extent == nil)
  }

  @Test("a page opens only on the web, and one that isn't Claude's says where it leads") func pages() throws {
    func page(_ more: JSON) throws -> Shown.Page? { try shown(["page": more.members.reduce(["title": "Launch page", "url": "https://claude.ai/artifact/1", "what": "Artifact"]) { $0.with($1.name, $1.value) }]).page }
    #expect(try page([:]).map { [$0.title, $0.url.absoluteString, $0.about] } == ["Launch page", "https://claude.ai/artifact/1", "Artifact"])
    #expect(try page(["again": true])?.about == "Artifact, updated")
    #expect(try page(["what": "Report", "url": "https://example.org/a"])?.about == "Report · example.org" && page(["again": true, "url": "https://claude.ai.example.org/a"])?.about == "Artifact, updated · claude.ai.example.org")
    #expect(try page([:])?.isArtifact == true && page(["what": "Report"])?.isArtifact == false)
    #expect(try page(["title": " \u{202E}egap\n"])?.title == "egap" && page(["title": ""])?.title == "Untitled")
    for bad in ["http://claude.ai/a", "javascript:alert(1)", "slash-rc://pair", "https://", "", "tel:911", "https:///etc", String(repeating: "https://a", count: 1000)] { #expect(try page(["url": .text(bad)]) == nil, "\(bad)") }
    #expect(try shown(["page": .null]).page == nil)
  }

  @Test("a link to an artifact opens in the app, and every other one where it belongs") func links() throws {
    let id = "00000000-0000-4000-8000-000000000000"
    for yes in ["https://claude.ai/artifact/\(id)", "https://claude.ai/code/artifact/\(id)?v=2#top", "https://claude.ai/public/artifacts/\(id)", "https://Claude.ai/artifact/x"] { #expect(try #require(URL(string: yes)).isArtifact, "\(yes)") }
    for no in [
      "https://claude.ai", "https://claude.ai/artifact/", "https://claude.ai/artifacts/\(id)", "https://claude.ai/chat/\(id)", "https://claude.ai/artifact/../chat/\(id)", "http://claude.ai/artifact/\(id)", "HTTPS://claude.ai/artifact/\(id)",
      "https://claude.ai.example.org/artifact/\(id)", "https://claude.ai@example.org/artifact/\(id)", "https://x@claude.ai/artifact/\(id)", "https://claude.ai:8443/artifact/\(id)", "https://example.org/artifact/\(id)", "claude://claude.ai/artifact/\(id)",
    ] { #expect(try !#require(URL(string: no)).isArtifact, "\(no)") }
  }

  @Test("what makes no sense is left out") func nonsense() throws {
    let s = try shown(["files": [7, ["name": "no id"], file(["id": "a", "name": .null, "type": 9, "size": -1, "w": -3, "h": .number(1e300)]), file(["id": "b", "w": 0, "h": 10])], "more": -1, "text": 7])
    #expect(s.files.map(\.name) == ["File"] && s.files[0].about == "File" && s.files[0].size == nil && s.files[0].extent == nil && s.scenes.map(\.extent) == [nil] && s.more == "" && s.caption == "")
    #expect(try shown(["files": .list((0..<5000).map { file(["id": .text("\($0)")]) })]).scenes.count == 40)
  }

  @Test("a file is given its name and an ending that fits it, and lies in a folder of its own until the conversation is closed") func tray() throws {
    for (name, type, want) in [
      ("report.pdf", "application/pdf", "report.pdf"), ("main.ts", "text/plain", "main.ts.txt"), ("notes", "text/markdown", "notes.md"), ("shot.png", "image/jpeg", "shot.png.jpeg"),
      ("../../etc/passwd", "application/octet-stream", "-..-etc-passwd"), (".hidden", "application/octet-stream", "hidden"), ("...", "image/gif", "File.gif"), ("a\u{202E}gnp.exe", "application/x-thing", "agnp.exe"),
    ] { #expect(Tray.name(name, type) == want, "\(name) as \(type)") }
    var tray: Tray? = Tray()
    let one = try tray!.keep(Data("a".utf8), as: "a.txt", type: "text/plain"), two = try tray!.keep(Data("b".utf8), as: "a.txt", type: "text/plain"), there = { FileManager.default.fileExists(atPath: $0) }
    #expect(one != two && one.lastPathComponent == "a.txt")
    #expect(try String(contentsOf: one, encoding: .utf8) == "a" && String(contentsOf: two, encoding: .utf8) == "b")
    tray!.clear(one)
    #expect(!there(one.path) && there(two.path))
    tray = nil
    #expect(!there(two.path))
  }

  @Test("a text opens in the app itself, without the colours that were meant for a terminal, and nothing does that was made for a program") func words() throws {
    let tray = Tray()
    func words(_ data: Data, _ type: String, size: Int? = nil) throws -> String? {
      try #require(SentFile(file(["type": .text(type), "size": JSON(size ?? data.count)]))).words(at: try tray.keep(data, as: "a", type: type))
    }
    #expect(try words(Data("a\r\n\tb \u{1B}[1;31mred\u{1B}[0m ü".utf8), "text/plain") == "a\r\n\tb red ü")
    for type in ["text/markdown", "text/css", "application/json", "application/xml", "application/yaml", "application/octet-stream"] { #expect(try words(Data("a".utf8), type) == "a", "\(type)") }
    for type in ["text/html", "image/svg+xml", "application/pdf", "application/zip", "application/x-thing"] { #expect(try words(Data("a".utf8), type) == nil, "\(type)") }
    for bytes in [[0x61, 0], [0xFF, 0xFE, 0x61], [0x61, 7], [0x1B, 0x5D, 0x30]] as [[UInt8]] { #expect(try words(Data(bytes), "text/plain") == nil, "\(bytes)") }
    #expect(try words(Data("a".utf8), "text/plain", size: 300_001) == nil && words(Data(), "text/plain") == "")
  }

  /// White, or whatever a picture can be made of in a hurry.
  private func white(_ width: Int, _ height: Int, _ type: UTType = .png) -> Data {
    let paper = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!, data = NSMutableData()
    let out = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, paper.makeImage()!, nil)
    CGImageDestinationFinalize(out)
    return data as Data
  }

  @Test("a long page of a screenshot stays sharp, and nothing takes more memory than a phone has") func large() async throws {
    func seen(_ width: Int, _ height: Int, longest: Double = 16_000) async -> [Int]? {
      var picture = Picture()
      picture.whole = white(width, height)
      return await picture.image(longest: longest).map { [$0.width, $0.height] }
    }
    #expect(await seen(1170, 9000) == [1170, 9000]) // all of its pixels
    let page = try #require(await seen(2880, 12_000))
    #expect(page[0] > 1900 && page[0] * page[1] <= 16_100_000, "\(page)")
    #expect(await seen(3000, 2000, longest: 1200) == [1200, 800])
    #expect(await seen(9000, 9000) == nil)
  }

  @Test("a small one can be any kind of picture, and one that is small only as a file is made small") func small() async throws {
    let gif = white(300, 200, .gif)
    #expect(await Picture.small(gif) == gif)
    let page = try #require(await Picture.small(white(2000, 1500))), source = try #require(CGImageSourceCreateWithData(page as CFData, nil)), image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    #expect(image.width == 480 && image.height == 360)
    #expect(await Picture.small(Data("no picture".utf8)) == nil)
  }

  @Test("pieces come one after the other, whoever asks, and one that fails lets the next one go") func gate() async throws {
    struct Oh: Error {}
    let gate = Gate()
    var log: [String] = []
    func ask(_ name: String, fails: Bool = false) -> Task<Void, any Error> {
      Task {
        try await gate.pass {
          log.append("\(name) in")
          try await Task.sleep(for: .milliseconds(5))
          log.append("\(name) out")
          if fails { throw Oh() }
        }
      }
    }
    let all = [ask("a"), ask("b", fails: true), ask("c")]
    for task in all { _ = try? await task.value }
    #expect(log == ["a in", "a out", "b in", "b out", "c in", "c out"])
  }
}

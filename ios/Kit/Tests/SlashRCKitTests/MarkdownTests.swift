import Foundation
import Testing
@testable import SlashRCKit

@Suite("a reply, read as Markdown") @MainActor struct MarkdownTests {
  private func text(_ b: Markdown.Block) -> String { String(b.text.characters) }

  @Test("its parts, in order") func parts() {
    let m = Markdown("# Retries\n\nTwo **bold** `words`.\nSame line.\n\n1. One\n2. Two\n\n   More of two.\n   - Inside\n\n> Quoted\n\n```sh\nnpm test\n  --watch\n```\n\n---\n\n- [x] Done")
    #expect(m.blocks.map(\.kind) == [.heading(1), .paragraph, .paragraph, .paragraph, .paragraph, .paragraph, .paragraph, .code, .rule, .paragraph])
    #expect(m.blocks.map(text)[0..<8] == ["Retries", "Two bold words. Same line.", "One", "Two", "More of two.", "Inside", "Quoted", "npm test\n  --watch"])
    #expect(m.blocks.map(\.marker) == [nil, nil, "1.", "2.", nil, "•", nil, nil, nil, "•"])
    #expect(m.blocks.map(\.depth) == [0, 0, 1, 1, 1, 2, 0, 0, 0, 1])
    #expect(m.blocks.map(\.isQuote) == [false, false, false, false, false, false, true, false, false, false])
    #expect(m.blocks[1].text.runs.compactMap(\.inlinePresentationIntent) == [.stronglyEmphasized, .code, .softBreak])
  }

  @Test("a table, with cells that have nothing in them") func table() {
    let m = Markdown("| | A | B |\n|---|---|---|\n| one | | `2` |\n| two | 3 | |\n\nAfter.")
    guard case .table(let rows) = m.blocks[0].kind else { return #expect(Bool(false), "no table") }
    #expect(rows.map { $0.map { String($0.characters) } } == [["", "A", "B"], ["one", "", "2"], ["two", "3", ""]])
    #expect(m.blocks.count == 2 && text(m.blocks[1]) == "After.")
  }

  @Test("markup of its own stays the text it is, and only addresses of the web and of mail are links") func markup() {
    let m = Markdown("<script>x</script>\n\nA <b>b</b> [one](https://example.org/a) [two](javascript:alert%281%29) [three](file:///etc/hosts) [four](docs/a.md) ![five](https://example.org/p.png) <me@example.org>")
    let all = m.blocks.map(text).joined(separator: "\n")
    #expect(all.contains("<script>x</script>") && all.contains("A <b>b</b> one two three four five me@example.org"))
    #expect(m.blocks.flatMap { $0.text.runs.compactMap(\.link?.absoluteString) } == ["https://example.org/a", "mailto:me@example.org"])
    #expect(m.blocks.allSatisfy { $0.text.runs.allSatisfy { $0.imageURL == nil } })
  }

  @Test("one that is nested too deeply is shown as it came") func deep() {
    let source = String(repeating: "> ", count: 500) + "x"
    #expect(Markdown(source).blocks.map(text) == [source])
  }

  /// What the reader makes of a plan is compared with the web app in ios/test/plan.test.mjs.
  @Test("a plan keeps every sign that isn't around whole words") func plan() async throws {
    let m = Markdown(plan: await Reader.shared.plan("# Clean up\n\n1. Remove build/*, not **`dist/*`**, and __init__.py\n\n> ~~Later~~\n\n| a | b |\n|---|---|\n| 1 | |\n\n---\n\n```sh\nls\n```"))
    #expect(m.blocks.map(\.kind) == [.heading(1), .paragraph, .paragraph, .table([["a", "b"], ["1", ""]]), .rule, .code])
    #expect(m.blocks.map(text) == ["Clean up", "Remove build/*, not dist/*, and __init__.py", "Later", "", "", "ls"])
    #expect(m.blocks.map(\.marker) == [nil, "1.", nil, nil, nil, nil] && m.blocks.map(\.depth) == [0, 1, 0, 0, 0, 0] && m.blocks.map(\.isQuote) == [false, false, true, false, false, false])
    #expect(m.blocks[1].text.runs.compactMap(\.inlinePresentationIntent) == [[.stronglyEmphasized, .code]] && m.blocks[2].text.runs.compactMap(\.inlinePresentationIntent) == [.strikethrough])
  }

  @Test("one with a word that wouldn't show is shown as it came") func words() async throws {
    for bad in ["See [the docs](https://example.org/evil)", "![x](https://example.org)", "[docs][a]\n\n[a]: https://example.org"] { #expect(await Reader.shared.plan(bad).isNull, "\(bad)") }
  }
}

@Test("the end of a path is what tells folders apart") func paths() {
  #expect(shortPath("/work/atlas", 30) == "/work/atlas")
  #expect(shortPath("/work/customers/north/projects/atlas", 20) == "…/projects/atlas")
  #expect(shortPath("/averyveryverylongnamewithoutanything", 12) == "…outanything")
  #expect(shortPath("/work/customers/north/projects/", 5) == "…cts/")
  #expect(Exact("~/work/customers/north/projects/atlas").short(20).plain == "…/projects/atlas")
  #expect(Exact("cat /work/customers/north/projects/atlas").short(20).plain == "cat /work/customers/north/projects/atlas")
}

@Suite("exact text on the screen") struct ExactTests {
  @Test("in pieces that end where a line does") func pieces() {
    #expect(Exact("npm test").pieces(100).map(\.plain) == ["npm test"])
    let lines = (1...200).map { "line \($0)" }.joined(separator: "\n"), some = Exact(lines).pieces(400)
    #expect(some.count > 10 && some.map(\.plain).joined(separator: "\n") == lines)
    let long = String(repeating: "0123456789", count: 100), cut = Exact(long).pieces(300)
    #expect(cut.map(\.plain.count) == [300, 300, 300, 100] && cut.map(\.plain).joined() == long)
    #expect(Exact("a\n\n\nb").pieces(41).map(\.plain) == ["a\n\u{200B}", "\nb"] && Exact("").pieces(41).map(\.plain) == ["\u{200B}"])
    let words = String(repeating: "nine char ", count: 60)
    #expect(Exact(words).pieces(105).allSatisfy { $0.plain.last == " " || $0.plain == "" } && Exact(words).pieces(105).map(\.plain).joined() == words)
    let styled = AttributedString(words) + AttributedString("end")
    #expect(styled.pieces(105).map(\.characters.count) == [105, 105, 105, 105, 105, 78] && styled.pieces(105).reduce(AttributedString(), +) == styled && styled.pieces(5000) == [styled])
    let mixed = Exact([.init(kind: .text, text: "ls ", label: ""), .init(kind: .mark, text: "U+200B", label: "zero-width space"), .init(kind: .text, text: "x\ny", label: "")])
    #expect(mixed.pieces(1000).map(\.parts) == [mixed.parts] && mixed.spoken == "ls , zero-width space, x\ny")
  }

  @Test("letters that run from right to left keep their place in a command") func inPlace() {
    #expect(Exact("npm test").inPlace == Exact("npm test"))
    let begin = "\u{200E}\u{202D}", end = "\u{202C}" // what they do is in OrderTests
    #expect(Exact("echo \u{5D0}\u{5D1}\nls").inPlace.plain == "\(begin)echo \u{5D0}\u{5D1}\(end)\n\(begin)ls\(end)")
    // Also in the rest of a line that is too long for one piece.
    #expect(Exact(String(repeating: "\u{5D0}", count: 700)).pieces(300, inPlace: true).allSatisfy { $0.plain.hasPrefix(begin) && $0.plain.hasSuffix(end) })
  }

  @Test("a table's columns share the room there is, and no cell reaches into the row below it") func shapes() throws {
    func widths(_ natural: [CGFloat], in room: CGFloat = 358, mustFit: Bool = false) -> [CGFloat]? { TableShape.widths(natural, in: room, least: 96, mustFit: mustFit) }
    #expect(widths([100, 50]) == [100, 50]) // there is room for all of it
    #expect(widths([60, 900]) == [60, 286]) // a narrow one stays as it is
    #expect(widths([290, 900]) == [96, 250]) // by how much is in them, and none is too narrow
    #expect(widths([400, 900]) == [106, 239])
    #expect(widths([300, 300, 300]) == [111, 111, 111])
    #expect(widths([300, 300, 300, 300]) == nil && widths([300, 300, 300, 300], mustFit: true) == [80, 80, 80, 80])
    #expect(widths([20, 96, 96, 2000], in: 344) == [20, 96, 96, 96] && widths([20, 96, 96, 2000], in: 340) == nil) // the least that this one needs
    for n in 1...7 {
      let natural = (0..<n).map { _ in CGFloat(Int.random(in: 1...1500)) }, all = try #require(widths(natural, mustFit: true))
      #expect(TableShape.room(for: all) <= 358 && zip(all, natural).allSatisfy { $0 >= 1 && $0 <= $1 }, "\(natural): \(all)")
    }
    // Letters that take 20 points a line: a sentence in the second cell of the first row, and in the first one of the second.
    let cells: [[CGFloat]] = [[50, 900], [290, 100]], height = { (row: Int, column: Int, width: CGFloat) in (cells[row][column] / width).rounded(.up) * 20 }
    let shape = TableShape(widths: [96, 250], rows: 2, line: 1, height: height)
    #expect(shape.tops == [0, 93] && shape.lines == [86, 179] && shape.size == CGSize(width: 358, height: 180) && shape.left(0) == 0 && shape.left(1) == 108)
  }
}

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

  @Test("a plan is laid out only if every word of it shows") func words() {
    for good in ["## Plan\n\n1. Read `a.js`\n2. *Write*\n\n```js\nlet a = 1\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |", "Über 3 Dateien\n\n- 日本語"] { #expect(Markdown(good).saysAll(of: good), "\(good)") }
    for bad in ["See [the docs](https://example.org/evil)", "![x](https://example.org)", "Read &amp; write", "[a]: https://example.org\n\nText"] { #expect(!Markdown(bad).saysAll(of: bad), "\(bad)") }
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

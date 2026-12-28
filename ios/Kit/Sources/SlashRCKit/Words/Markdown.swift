import Foundation

/// A reply of the tool, read as Markdown. None of its own markup gets through: what comes out is text with a few marks on it, a link
/// goes only to an http, https or mailto address, and no picture is fetched.
public struct Markdown: Sendable, Equatable {
  public enum Kind: Sendable, Equatable {
    case paragraph, heading(Int), code, rule
    case table([[AttributedString]]) // the first row is its head
  }

  public struct Block: Sendable, Equatable, Identifiable {
    public let id: Int
    public fileprivate(set) var kind = Kind.paragraph
    public fileprivate(set) var text: AttributedString
    /// What stands before the first block of an item: "•" or "3."
    public fileprivate(set) var marker: String?
    public fileprivate(set) var depth = 0 // how many lists it is in
    public fileprivate(set) var isQuote = false
  }

  public private(set) var blocks: [Block] = []

  @MainActor private static let known = NSCache<NSString, Kept>()
  private final class Kept {
    let markdown: Markdown
    init(_ markdown: Markdown) { self.markdown = markdown }
  }

  /// Each text is read once: the same reply comes on the screen again and again while somebody scrolls.
  @MainActor public static func of(_ source: String) -> Markdown {
    if let kept = known.object(forKey: source as NSString) { return kept.markdown }
    let new = Markdown(source)
    known.setObject(Kept(new), forKey: source as NSString)
    return new
  }

  /// Its first words, without their marks: enough for a line.
  var beginning: String {
    let text = blocks.lazy.map { String($0.text.characters.prefix(300)) }.first { $0.contains { !$0.isWhitespace } } ?? ""
    return text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  @MainActor init(_ source: String) {
    let options = AttributedString.MarkdownParsingOptions(allowsExtendedAttributes: false, interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)
    guard !Words.isDeep(source), var text = try? AttributedString(markdown: source, options: options) else {
      blocks = [Block(id: 0, text: AttributedString(source))]
      return
    }
    for (link, range) in text.runs[\.link] where !["http", "https", "mailto"].contains(link?.scheme?.lowercased()) { text[range].link = nil }
    text.imageURL = nil

    var items: Set<Int> = [] // whose first block has been read
    var table = 0 // the one that is being read
    var rows: [Int] = [] // of that
    for (intent, range) in text.runs[\.presentationIntent] {
      var b = Block(id: blocks.count, text: AttributedString(text[range])), cell = (table: 0, columns: 0, row: 0, column: 0)
      b.text.presentationIntent = nil
      let around = intent?.components ?? []
      for (i, part) in around.enumerated() { // from the inside out
        switch part.kind {
        case .header(let level): b.kind = .heading(level)
        case .thematicBreak: b.kind = .rule
        case .codeBlock: b.kind = .code
        case .blockQuote: b.isQuote = true
        case .orderedList, .unorderedList: b.depth += 1
        case .listItem(let number):
          guard b.depth == 0, items.insert(part.identity).inserted else { break }
          if case .orderedList = around[i + 1].kind { b.marker = "\(number)." } else { b.marker = "•" }
        case .tableCell(let column): cell.column = column
        case .tableRow, .tableHeaderRow: cell.row = part.identity
        case .table(let columns): (cell.table, cell.columns) = (part.identity, columns.count)
        default: break
        }
      }
      if b.kind == .code, b.text.characters.last == "\n" { b.text.characters.removeLast() }
      guard cell.table != 0 else { blocks.append(b); continue }
      // The cells of a table come one by one, and those with nothing in them don't.
      if cell.table != table {
        (table, rows) = (cell.table, [])
        b.kind = .table([])
        blocks.append(b)
      }
      guard case .table(var all) = blocks[blocks.count - 1].kind else { continue }
      if rows.last != cell.row {
        rows.append(cell.row)
        all.append(Array(repeating: AttributedString(), count: cell.columns))
      }
      all[all.count - 1][cell.column] = b.text
      blocks[blocks.count - 1].kind = .table(all)
    }
  }

  /// Of the reader for plans, web/vendor/marked.js.
  public static var licence: String { (try? String(contentsOf: Bundle.module.url(forResource: "LICENSE-marked", withExtension: "txt")!, encoding: .utf8)) ?? "" }

  /// A plan, as web/markdown.js has read it (see `Reader`): there a star or an underscore belongs to a name as often as it marks a word.
  init(plan: JSON) {
    let marks: [Character: InlinePresentationIntent] = ["b": .stronglyEmphasized, "i": .emphasized, "s": .strikethrough, "c": .code]
    func words(_ all: JSON) -> AttributedString {
      all.list.reduce(into: AttributedString()) { text, w in
        var part = AttributedString(w.list[0].text ?? "")
        let how = InlinePresentationIntent((w.list[1].text ?? "").compactMap { marks[$0] })
        if !how.isEmpty { part.inlinePresentationIntent = how }
        text += part
      }
    }
    blocks = plan.list.enumerated().map { i, b in
      let kind: Kind = switch b["kind"].text {
      case "heading": .heading(b["level"].int ?? 1)
      case "code": .code
      case "rule": .rule
      case "table": .table(b["rows"].list.map { $0.list.map(words) })
      default: .paragraph
      }
      return Block(id: i, kind: kind, text: words(b["words"]), marker: b["marker"].text, depth: b["depth"].int ?? 0, isQuote: b["quote"].bool == true)
    }
  }
}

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

  /// Whether it still has every word of the text it was made from: Markdown has places whose words don't show, such as where a link
  /// goes. The number of an item and the language of a block of code aren't words.
  public func saysAll(of source: String) -> Bool {
    let shown = blocks.map { b in
      if case .table(let rows) = b.kind { rows.joined().map { String($0.characters) }.joined() } else { String(b.text.characters) }
    }
    let said = source.replacing(/(?m)^([>\s]*)\d{1,9}[.)](?=\s)/) { $0.1 }.replacing(/(?m)^([>\s]*(?:`{3,}|~{3,}))[\w+#.\-]*[ \t]*$/) { $0.1 }
    return shown.joined().filter(\.isLetter) == said.filter(\.isLetter)
  }
}

private extension Character {
  var isLetter: Bool {
    unicodeScalars.contains { [.uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber, .letterNumber, .otherNumber].contains($0.properties.generalCategory) }
  }
}

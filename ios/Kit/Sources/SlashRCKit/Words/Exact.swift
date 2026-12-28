import Foundation

/// Text shown exactly as it is, for something a person is about to approve: what can't be seen, or passes for something else, is a
/// part of its own with a name. The parts go on the screen as text, never as markup.
public struct Exact: Sendable, Equatable {
  public struct Part: Sendable, Equatable {
    /// `mark`: a character that can't be seen, by number. `gap`: a long run of blank space, counted. `odd`: a letter or a sign that
    /// passes for another one.
    public enum Kind: String, Sendable { case text, mark, gap, odd }
    public let kind: Kind
    public let text: String
    public let label: String
  }

  public private(set) var parts: [Part]
  package private(set) var hidden = 0
  package private(set) var odd = 0

  init(_ json: JSON) {
    parts = json["parts"].list.map { Part(kind: $0["kind"].text.flatMap(Part.Kind.init) ?? .odd, text: $0["text"].text ?? "", label: $0["label"].text ?? "") }
    (hidden, odd) = (json["hidden"].int ?? 0, json["odd"].int ?? 0)
  }

  /// This app's own words, which hide nothing.
  init(_ parts: [Part]) { self.parts = parts }
  public init(_ words: String) { self.init([Part(kind: .text, text: words, label: "")]) }

  public static func + (a: Exact, b: Exact) -> Exact {
    var out = a
    out.parts += b.parts
    (out.hidden, out.odd) = (a.hidden + b.hidden, a.odd + b.odd)
    return out
  }

  /// In a line or two of a list, the end of a file's place counts: that is what tells two of them apart.
  public func short(_ most: Int) -> Exact {
    guard parts.count == 1, parts[0].kind == .text, parts[0].text.wholeMatch(of: /[~\/]\S*/) != nil else { return self }
    return Exact(shortPath(parts[0].text, most))
  }

  public var isEmpty: Bool { parts.isEmpty }
  public var plain: String { parts.map(\.text).joined() }
  /// For a screen reader: what stands out to the eye is said by its name.
  public var spoken: String { parts.map { $0.kind == .text ? $0.text.unturned : ", \($0.label.isEmpty ? $0.text : $0.label), " }.joined() }
}

/// For the text views that show it.
public extension Exact {
  /// Every character in its place from left to right, whatever alphabet it is in, in a line of its own or between other words: `cat א > ב`
  /// would be shown as another command otherwise. Only to be looked at, since each line begins with a sign for that.
  var inPlace: Exact { between("\u{200E}\u{202D}", "\u{202C}") }
  /// Something to read, between other words: it runs as its alphabet does, and they stay where they are.
  var apart: Exact { between("\u{2068}", "\u{2069}") }

  private func between(_ before: String, _ after: String) -> Exact {
    guard parts.contains(where: { $0.text.unicodeScalars.contains(where: \.runsLeft) }) else { return self }
    var out = parts.map { Part(kind: $0.kind, text: $0.text.replacing("\n", with: "\(after)\n\(before)"), label: $0.label) }
    out.insert(Part(kind: .text, text: before, label: ""), at: 0)
    out.append(Part(kind: .text, text: after, label: ""))
    return Exact(out)
  }

  /// About how many lines it takes where `columns` characters of one width fit beside each other.
  func rows(_ columns: Int) -> Int { plain.split(separator: "\n", omittingEmptySubsequences: false).reduce(0) { $0 + max(1, ($1.count + columns - 1) / columns) } }

  /// The same in pieces to be stacked, since a text view draws only so much. Each ends where a line does, or at a space or after `most`
  /// characters if the line goes on for longer. `inPlace`: every character of it from left to right, whatever alphabet it is in.
  func pieces(_ most: Int, inPlace: Bool = false) -> [Exact] {
    var out: [[Part]] = [], piece: [Part] = [], words = "", room = most
    func add(_ text: Substring) {
      words += text
      room -= text.count
    }
    func keep() {
      if !words.isEmpty { piece.append(Part(kind: .text, text: words, label: "")) }
      words = ""
    }
    func cut() {
      if words.isEmpty ? piece.isEmpty : words.last == "\n" { words += "\u{200B}" } // or its last line would have no height
      keep()
      out.append(piece)
      (piece, room) = ([], most)
    }
    for part in parts {
      guard part.kind == .text else {
        keep()
        piece.append(part)
        room -= part.text.count
        continue
      }
      for (i, line) in part.text.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
        if i > 0 { if line.count + 40 > room { cut() } else { add("\n"); room -= 39 } } // a line takes some height however short it is
        var rest = line
        while rest.count > room, rest.count > most / 2 {
          var fits = rest.prefix(max(room, 0))
          if let space = fits.suffix(40).lastIndex(of: " ") { fits = fits[...space] }
          rest = rest.dropFirst(fits.count)
          add(fits)
          cut()
        }
        add(rest)
      }
    }
    cut()
    return out.map { inPlace ? Exact($0).inPlace : Exact($0) }
  }
}

/// The same for a name or a place that is only shown, and whose hidden characters nobody marks: signs of its own that would turn it round
/// are left out.
public extension String {
  var inPlace: String { Exact(unturned).inPlace.plain }
  var apart: String { Exact(unturned).apart.plain }

  /// A name that a person, a tool or a computer gave: in one line, and without what can't be seen, apart from what joins emoji and letters. It is
  /// cut where it comes in, before anything keeps it or lays it out.
  var brief: String {
    let seen = unicodeScalars.lazy.filter { [0x200C, 0x200D, 0xFE0F].contains($0.value) || !$0.properties.isDefaultIgnorableCodePoint }.prefix(1000)
    return String(String.UnicodeScalarView(seen)).split { $0.isWhitespace || $0.unicodeScalars.first?.properties.generalCategory == .control }.joined(separator: " ").cut(80)
  }
  /// For names: whether nobody could tell them apart.
  func looksLike(_ other: String) -> Bool {
    func bare(_ name: String) -> String { String(String.UnicodeScalarView(name.lowercased().unicodeScalars.filter { !$0.properties.isDefaultIgnorableCodePoint })) }
    return bare(self) == bare(other)
  }

  /// No longer than that. One character can be made of any number of signs, so those count as well.
  func cut(_ most: Int) -> String {
    guard let end = unicodeScalars.index(startIndex, offsetBy: most, limitedBy: endIndex), end < endIndex else { return self }
    let some = String(self[..<(unicodeScalars.index(startIndex, offsetBy: most * 10, limitedBy: endIndex) ?? endIndex)])
    return some.count > most || some.utf8.count < utf8.count ? "\(some.prefix(most - 1).trimmingCharacters(in: .whitespaces))…" : self
  }

  /// One line of what somebody says who may be anybody: no longer than that, and nothing in it that can't be seen or is drawn over others.
  func line(_ most: Int) -> String {
    let seen = unicodeScalars.lazy.filter { $0.properties.isWhitespace || ![.control, .format, .nonspacingMark, .enclosingMark].contains($0.properties.generalCategory) }
    return String(String.UnicodeScalarView(seen.prefix(most))).split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  fileprivate var unturned: String { unicodeScalars.contains(where: \.turns) ? String(String.UnicodeScalarView(unicodeScalars.filter { !$0.turns })) : self }
}

public extension AttributedString {
  /// The same for text with marks on it.
  func pieces(_ most: Int) -> [AttributedString] {
    var out: [AttributedString] = [], from = startIndex
    while let far = characters.index(from, offsetBy: most, limitedBy: endIndex), far < endIndex {
      let to = characters[characters.index(far, offsetBy: -40)..<far].lastIndex(of: " ").map { characters.index(after: $0) } ?? far
      out.append(AttributedString(self[from..<to]))
      from = to
    }
    return out + [AttributedString(self[from...])]
  }
}

private extension Unicode.Scalar {
  /// Of an alphabet that is written from right to left: Hebrew, Arabic and their neighbours.
  var runsLeft: Bool { [0x590...0x8FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF, 0x10800...0x10FFF, 0x1E800...0x1EFFF].contains { $0.contains(value) } }
  /// Turns the text round that comes after it.
  var turns: Bool { [0x61C...0x61C, 0x200E...0x200F, 0x202A...0x202E, 0x2066...0x2069].contains { $0.contains(value) } }
}

/// Cut between two names, where that leaves something to read.
public func shortPath(_ path: String, _ most: Int) -> String {
  let path = path.unicodeScalars.count > most * 10 ? "…\(path.unicodeScalars.suffix(most * 10))" : path
  guard path.count > most else { return path }
  let end = path.suffix(most - 1), from = end.firstIndex(of: "/") ?? end.startIndex
  return "…\(from == end.index(before: end.endIndex) ? end : end[from...])"
}

/// What a request would do, in the order that matters. Every parameter that the tool sent is in here.
public struct Request: Sendable, Equatable {
  /// A part that comes before everything else, in a block of its own. `sign`: "+" or "−" if it is text that comes or goes.
  public struct Block: Sendable, Equatable {
    public let label: String
    public let sign: String
    public let text: Exact
  }

  public struct Parameter: Sendable, Equatable {
    public let label: Exact
    public let text: Exact
    public let warns: Bool // deserves a second look
    public let isWords: Bool // something to read; anything else counts character by character
  }

  public struct Question: Sendable, Equatable {
    public struct Option: Sendable, Equatable {
      public let label: Exact
      public let about: Exact
      public let preview: Exact
    }

    public let header: Exact
    public let text: Exact
    public let options: [Option]
    public let many: Bool // takes more than one answer
    public let typed: Bool // takes an answer that isn't among the options
    public let secret: Bool // hides what is typed
    public let takesPictures: Bool // with an answer in somebody's own words
  }

  /// The question it puts: "Run this command?"
  public let title: Exact
  /// What it is about can't be shown here, so it can't be allowed here either.
  let isUnshown: Bool
  /// The title says already what its one block is.
  public let bare: Bool
  /// It in a line or two. `isCode`: that is on the computer, or would run there.
  public let gist: Exact
  public let isCode: Bool
  public let session: Exact
  public let folder: Exact
  public let tool: Exact
  public let server: Exact // the MCP server that the tool is from
  public let agent: Exact // the subagent that asks
  public let rule: Exact // what "allow for this session" would allow
  public let notes: [Exact]
  public let blocks: [Block]
  public let parameters: [Parameter]
  public let questions: [Question]
  /// A plan is something to read. This is it laid out, if every word and every sign of it shows that way.
  public let plan: Markdown?

  /// `plan`: as web/markdown.js has read it, or null.
  init(_ d: JSON, plan: JSON = .null) {
    self.plan = plan.isNull ? nil : Markdown(plan: plan)
    (title, isUnshown, bare, gist, isCode) = (Exact(d["title"]), d["unshown"].bool == true, d["bare"].bool == true, Exact(d["gist"]), d["code"].bool == true)
    (session, folder, tool) = (Exact(d["session"]), Exact(d["folder"]), Exact(d["tool"]))
    (server, agent, rule) = (Exact(d["server"]), Exact(d["agent"]), Exact(d["rule"]))
    notes = d["notes"].list.map(Exact.init)
    blocks = d["blocks"].list.map { Block(label: $0["label"].text ?? "", sign: $0["sign"].text ?? "", text: Exact($0["text"])) }
    parameters = d["params"].list.map { Parameter(label: Exact($0["label"]), text: Exact($0["text"]), warns: $0["warn"].bool == true, isWords: $0["words"].bool == true) }
    questions = d["questions"].list.map { q in
      let options = q["options"].list.map { Question.Option(label: Exact($0["label"]), about: Exact($0["about"]), preview: Exact($0["preview"])) }
      return Question(header: Exact(q["header"]), text: Exact(q["text"]), options: options, many: q["many"].bool == true, typed: q["other"].bool != false || options.isEmpty, secret: q["secret"].bool == true, takesPictures: q["pictures"].bool != false)
    }
  }

  /// How many characters in it can't be seen, and how many pass for others.
  public var hidden: Int { count(\.hidden) }
  public var odd: Int { count(\.odd) }

  private func count(_ what: KeyPath<Exact, Int>) -> Int {
    (blocks.map(\.text) + parameters.flatMap { [$0.label, $0.text] } + [tool, server, folder, agent, rule] + notes).reduce(0) { $0 + $1[keyPath: what] }
  }
}

/// Runs web/plain.js and, for a plan, web/markdown.js, away from the main thread: a request can be 200 KB long.
package actor Reader {
  package static let shared = Reader()

  private let script = Script("plain", more: """
    {
      request: (() => {
        const lay = (ask, tool, session) => {
          const d = describe(ask.tool, ask.input, { ...tool, server: ask.server }), short = gist(ask, tool);
          const questions = ask.ask === "question" && !ask.unshown ? ask.input.questions : [];
          return {
            title: inspect(d.title), bare: d.bare, gist: inspect(short.text), code: short.code,
            session: inspect(session), folder: inspect(ask.cwd), tool: inspect(d.tool), server: inspect(d.server), agent: inspect(ask.agent), rule: inspect(ask.rule),
            notes: (ask.notes || []).map(inspect),
            blocks: d.blocks.map((b) => ({ ...b, text: inspect(b.text) })),
            params: d.params.map((p) => ({ ...p, label: inspect(p.label), text: inspect(p.text) })),
            questions: questions.map((q) => ({
              header: inspect(q.header), text: inspect(q.question), many: !!q.multiSelect, other: q.other !== false, secret: !!q.secret, pictures: q.pictures !== false,
              options: (Array.isArray(q.options) ? q.options : []).map((o) => ({ label: inspect(o.label), about: inspect(o.description), preview: inspect(o.preview) })),
            })),
          };
        };
        // What the computer says can't be shown, and what makes no sense, still has a name and a place.
        return (ask, tool, session) => {
          try { if (!ask.unshown && (ask.ask !== "question" || ask.input.questions.length)) return lay(ask, tool, session); } catch {}
          return { ...lay({ ...ask, input: null, unshown: true }, tool, session), unshown: true };
        };
      })(),
    }
    """)

  private lazy var markdown = Script("markdown", more: """
    {
      // How a plan is laid out: of each block its kind, how many lists it is in, what stands before it, and its words with their marks. Null
      // if something of it wouldn't show, by the same check as in the web app.
      plan(text) {
        const source = text.replace(/\\r\\n?/g, "\\n"), out = [];
        if (isDeep(source)) return null;
        const words = (tokens, marks = "") => tokens.flatMap((t) => {
          if (t.type === "br") return [["\\n", marks]];
          if (t.tokens) return words(t.tokens, marks + ({ strong: "b", em: "i", del: "s" }[t.type] || ""));
          return [[(t.text ?? t.raw).replace(/\\n/g, " "), t.type === "codespan" ? `${marks}c` : marks]];
        });
        const walk = (tokens, at) => {
          let box = []; // of an item that can be ticked off
          for (const t of tokens) {
            if (t.type === "space") continue;
            if (t.type === "checkbox") { box = [[t.raw, ""]]; continue; }
            const add = (kind, more) => out.push({ kind, ...at, ...more });
            if (t.type === "list") t.items.forEach((item, i) => walk(item.tokens, { ...at, depth: at.depth + 1, marker: t.ordered ? `${Number(t.start) + i}.` : "•" }));
            else if (t.type === "blockquote") walk(t.tokens, { ...at, quote: true });
            else if (t.type === "table") add("table", { rows: [t.header, ...t.rows].map((row) => row.map((cell) => words(cell.tokens))) });
            else if (t.type === "code") add("code", { words: [[t.text, ""]] });
            else if (t.type === "hr") add("rule");
            else add(t.type === "heading" ? "heading" : "paragraph", { level: t.depth, words: [...box, ...(t.tokens ? words(t.tokens) : [[(t.text ?? t.raw).trim(), ""]])] });
            box = [];
            at = { ...at, marker: null }; // that is before the first one only
          }
        };
        walk(plans.lexer(source), { depth: 0, quote: false, marker: null });
        const textContent = out.flatMap((b) => b.rows?.flat(2) || b.words || []).map(([text]) => text).join("");
        return saysAll({ textContent }, source) ? out : null;
      },
    }
    """)

  /// `ask`: the prompt's record, as the computer wrote it.
  func request(_ ask: Record, tool: Tool, session: String) throws -> Request {
    guard case .object(let o) = ask.json else { throw Script.Failure(what: "no record") }
    let more: JSON = [["id": .text(tool.id), "who": .text(tool.who)], .text(session)]
    let arguments = Bytes("[".utf8) + o.source + Bytes(",".utf8) + more.bytes.dropFirst()
    let d = try script.call("request", String(decoding: arguments, as: UTF8.self))
    guard d.isObject else { throw Script.Failure(what: "no words") }
    let r = Request(d)
    guard ask.json["ask"].text == "plan", !r.blocks.isEmpty, r.hidden + r.odd == 0 else { return r }
    return Request(d, plan: plan(r.blocks.map(\.text.plain).joined(separator: "\n\n")))
  }

  /// If it can't be read, the plan shows as it is.
  package func plan(_ text: String) -> JSON { (try? markdown.call("plan", String(decoding: ([.text(text)] as JSON).bytes, as: UTF8.self))) ?? .null }

  /// Any of its functions, for the tests that compare this with the same file in Node.
  package func call(_ function: String, _ arguments: String) throws -> JSON { try script.call(function, arguments) }
}

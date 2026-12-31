import Foundation

/// A value in JSON. Foundation's own reader won't do here: it loses the order in which a request names its parameters, and
/// refuses text that ends in half an emoji because the computer cut it there.
package enum JSON: Sendable, Equatable {
  case null
  case bool(Bool)
  case number(Double)
  case text(String)
  case list([JSON])
  case object(Object)

  package struct Object: Sendable, Equatable {
    package var members: [Member] = []
    /// The text this was read from, for whoever has to pass it on exactly as it came. Empty for one that was made here.
    package var source: ArraySlice<UInt8> = []

    package static func == (a: Object, b: Object) -> Bool { a.members == b.members }
  }

  package struct Member: Sendable, Equatable {
    package var name: String
    package var value: JSON
  }

  package struct Malformed: Error {}
}

// MARK: - Looking inside

package extension JSON {
  /// What an object has under that name; null when there is nothing, or this is no object.
  subscript(name: String) -> JSON {
    guard case .object(let o) = self else { return .null }
    return o.members.last { $0.name == name }?.value ?? .null
  }

  var text: String? { if case .text(let v) = self { v } else { nil } }
  var number: Double? { if case .number(let v) = self { v } else { nil } }
  var int: Int? { number.flatMap { Int(exactly: $0) } }
  var bool: Bool? { if case .bool(let v) = self { v } else { nil } }
  var list: [JSON] { if case .list(let v) = self { v } else { [] } }
  var isList: Bool { if case .list = self { true } else { false } }
  var isNull: Bool { self == .null }
  var isObject: Bool { if case .object = self { true } else { false } }
  var members: [Member] { if case .object(let o) = self { o.members } else { [] } }

  // A number from outside can be anything, and one that is too big for what is done with it would end the app.

  /// A count or a limit: nil if it is none, and never more than `most`.
  func count(_ most: Int) -> Int? { number.flatMap { $0 >= 0 && $0 == $0.rounded() ? Int(min($0, Double(most))) : nil } }
  /// How long something takes, in milliseconds: from nothing to thirty days.
  var span: Double? { number.map { min(max($0, 0), 30 * 864e5) } }
  /// When something is, in milliseconds since 1970: nil if that isn't in this century.
  var time: Date? { number.flatMap { (0...4.1e12).contains($0) ? Date(timeIntervalSince1970: $0 / 1000) : nil } }

  /// An object with one more member, or with that one replaced.
  func with(_ name: String, _ value: JSON) -> JSON {
    .object(Object(members: members.filter { $0.name != name } + [Member(name: name, value: value)]))
  }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral, ExpressibleByNilLiteral, ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral {
  package init(stringLiteral v: String) { self = .text(v) }
  package init(booleanLiteral v: Bool) { self = .bool(v) }
  package init(integerLiteral v: Int) { self = .number(Double(v)) }
  package init(nilLiteral: ()) { self = .null }
  package init(arrayLiteral v: JSON...) { self = .list(v) }
  package init(dictionaryLiteral v: (String, JSON)...) { self = .object(Object(members: v.map { Member(name: $0.0, value: $0.1) })) }
  package init(_ v: Int) { self = .number(Double(v)) }
  package init(_ v: String?) { self = v.map(JSON.text) ?? .null }
}

// MARK: - Writing

package extension JSON {
  var bytes: Bytes {
    var out = Bytes()
    write(to: &out)
    return out
  }

  private func write(to out: inout Bytes) {
    switch self {
    case .null: out += "null".utf8
    case .bool(let v): out += (v ? "true" : "false").utf8
    case .number(let v): out += (Int(exactly: v).map(String.init) ?? (v.isFinite ? String(v) : "null")).utf8
    case .text(let v): JSON.write(v, to: &out)
    case .list(let v):
      out.append(UInt8(ascii: "["))
      for (i, e) in v.enumerated() {
        if i > 0 { out.append(UInt8(ascii: ",")) }
        e.write(to: &out)
      }
      out.append(UInt8(ascii: "]"))
    case .object(let o):
      out.append(UInt8(ascii: "{"))
      for (i, m) in o.members.enumerated() {
        if i > 0 { out.append(UInt8(ascii: ",")) }
        JSON.write(m.name, to: &out)
        out.append(UInt8(ascii: ":"))
        m.value.write(to: &out)
      }
      out.append(UInt8(ascii: "}"))
    }
  }

  private static func write(_ text: String, to out: inout Bytes) {
    out.append(UInt8(ascii: "\""))
    for b in text.utf8 {
      switch b {
      case UInt8(ascii: "\""), UInt8(ascii: "\\"): out += [UInt8(ascii: "\\"), b]
      case UInt8(ascii: "\n"): out += "\\n".utf8
      case 0..<0x20: out += "\\u00".utf8 + [b >> 4, b & 15].map { UInt8(ascii: $0 < 10 ? "0" : "a") + ($0 < 10 ? $0 : $0 - 10) }
      default: out.append(b)
      }
    }
    out.append(UInt8(ascii: "\""))
  }
}

// MARK: - Reading

package extension JSON {
  init(_ data: Bytes) throws {
    var reader = Reader(data: data)
    self = try reader.whole()
  }

  /// How deep this looks. What lies deeper is only passed on, in its object's `source`: nothing that the app itself reads
  /// is, and nobody should be able to use up the stack.
  static let deepest = 40

  private struct Reader {
    let data: Bytes
    var at = 0

    mutating func whole() throws -> JSON {
      let v = try value(0)
      space()
      guard at == data.count else { throw Malformed() }
      return v
    }

    private var next: UInt8 { at < data.count ? data[at] : 0 }

    private mutating func space() {
      while next == 0x20 || next == 0x0a || next == 0x0d || next == 0x09 { at += 1 }
    }

    private mutating func take(_ c: Unicode.Scalar) -> Bool {
      guard next == UInt8(ascii: c) else { return false }
      at += 1
      return true
    }

    private mutating func value(_ depth: Int) throws -> JSON {
      space()
      switch next {
      case UInt8(ascii: "\""): return .text(try string())
      case UInt8(ascii: "{"): return try depth < deepest ? object(depth) : skip()
      case UInt8(ascii: "["): return try depth < deepest ? list(depth) : skip()
      case UInt8(ascii: "t"): return try word("true", .bool(true))
      case UInt8(ascii: "f"): return try word("false", .bool(false))
      case UInt8(ascii: "n"): return try word("null", .null)
      default: return try number()
      }
    }

    private mutating func word(_ word: StaticString, _ value: JSON) throws -> JSON {
      let end = at + word.utf8CodeUnitCount
      guard end <= data.count, word.withUTF8Buffer({ data[at..<end].elementsEqual($0) }) else { throw Malformed() }
      at = end
      return value
    }

    private mutating func object(_ depth: Int) throws -> JSON {
      let start = at
      var members: [Member] = []
      at += 1
      space()
      if !take("}") {
        repeat {
          space()
          guard next == UInt8(ascii: "\"") else { throw Malformed() }
          let name = try string()
          space()
          guard take(":") else { throw Malformed() }
          members.append(Member(name: name, value: try value(depth + 1)))
          space()
        } while take(",")
        guard take("}") else { throw Malformed() }
      }
      return .object(Object(members: members, source: data[start..<at]))
    }

    private mutating func list(_ depth: Int) throws -> JSON {
      var out: [JSON] = []
      at += 1
      space()
      if take("]") { return .list([]) }
      repeat {
        out.append(try value(depth + 1))
        space()
      } while take(",")
      guard take("]") else { throw Malformed() }
      return .list(out)
    }

    /// To the end of a list or an object, without looking at what is in it.
    private mutating func skip() throws -> JSON {
      var open = 0
      repeat {
        switch next {
        case UInt8(ascii: "{"), UInt8(ascii: "["): open += 1
        case UInt8(ascii: "}"), UInt8(ascii: "]"): open -= 1
        case UInt8(ascii: "\""): _ = try string(); continue
        default: guard at < data.count else { throw Malformed() }
        }
        at += 1
      } while open > 0
      return .null
    }

    private mutating func number() throws -> JSON {
      let start = at
      _ = take("-")
      let whole = digits()
      guard whole == 1 || (whole > 1 && data[at - whole] != UInt8(ascii: "0")) else { throw Malformed() }
      if take("."), digits() == 0 { throw Malformed() }
      if take("e") || take("E") {
        _ = take("+") || take("-")
        guard digits() > 0 else { throw Malformed() }
      }
      guard let v = Double(String(decoding: data[start..<at], as: UTF8.self)) else { throw Malformed() }
      return .number(v)
    }

    private mutating func digits() -> Int {
      let start = at
      while (0x30...0x39).contains(next) { at += 1 }
      return at - start
    }

    private mutating func string() throws -> String {
      at += 1
      let start = at
      while at < data.count, data[at] != UInt8(ascii: "\""), data[at] != UInt8(ascii: "\\"), data[at] >= 0x20 { at += 1 }
      var out = data[start..<at]
      while true {
        let c = next
        guard c >= 0x20 else { throw Malformed() }
        at += 1
        if c == UInt8(ascii: "\"") { break }
        if c == UInt8(ascii: "\\") { try escape(into: &out) } else { out.append(c) }
      }
      guard let text = String(validating: out, as: UTF8.self) else { throw Malformed() }
      return text
    }

    private mutating func escape(into out: inout ArraySlice<UInt8>) throws {
      let c = next
      at += 1
      switch c {
      case UInt8(ascii: "\""), UInt8(ascii: "\\"), UInt8(ascii: "/"): out.append(c)
      case UInt8(ascii: "b"): out.append(0x08)
      case UInt8(ascii: "f"): out.append(0x0c)
      case UInt8(ascii: "n"): out.append(0x0a)
      case UInt8(ascii: "r"): out.append(0x0d)
      case UInt8(ascii: "t"): out.append(0x09)
      case UInt8(ascii: "u"):
        var units = [try hex()]
        if UTF16.isLeadSurrogate(units[0]), next == UInt8(ascii: "\\"), at + 1 < data.count, data[at + 1] == UInt8(ascii: "u") {
          let back = at
          at += 2
          units.append(try hex())
          if !UTF16.isTrailSurrogate(units[1]) { units.removeLast(); at = back }
        }
        out += String(decoding: units, as: UTF16.self).utf8 // half a character becomes U+FFFD, as on a web page
      default: throw Malformed()
      }
    }

    private mutating func hex() throws -> UInt16 {
      guard at + 4 <= data.count, data[at..<at + 4].allSatisfy({ isxdigit(Int32($0)) != 0 }), let v = UInt16(String(decoding: data[at..<at + 4], as: UTF8.self), radix: 16) else { throw Malformed() }
      at += 4
      return v
    }
  }
}

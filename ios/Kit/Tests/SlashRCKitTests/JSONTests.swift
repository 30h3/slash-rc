import Foundation
import Testing
@testable import SlashRCKit

private func read(_ text: String) throws -> JSON { try JSON(Bytes(text.utf8)) }

@Test func `what is written reads back the same`() throws {
  for text in [#"{"a":[1,-2.5,true,false,null],"b":{"c":"é ✓ 👩‍💻","d":""},"a b":[]}"#, "[]", "{}", #""\"\\\n\u0001""#, "-0.001", "9007199254740991"] {
    let v = try read(text)
    #expect(try JSON(v.bytes) == v)
  }
  #expect(String(decoding: (["b": 1, "a": ["x", nil, true]] as JSON).bytes, as: UTF8.self) == #"{"b":1,"a":["x",null,true]}"#)
}

@Test func `an object keeps its order, its last word on a name, and the text it came from`() throws {
  let text = #"{ "z" : 1, "a": "\ud83d", "z": {"q": 12345678901234567890} }"#, v = try read(text)
  #expect(v.members.map(\.name) == ["z", "a", "z"])
  #expect(v["z"]["q"].number == Double("12345678901234567890"))
  #expect(v["a"].text == "\u{fffd}", "half an emoji can't be shown")
  guard case .object(let o) = v else { return }
  #expect(String(decoding: o.source, as: UTF8.self) == text)
}

@Test func `escapes`() throws {
  #expect(try read(#""\ud83d\ude00 \u00e9 \/ \b\f\r\t""#).text == "😀 é / \u{8}\u{c}\r\t")
  #expect(try read(#""\ud83dx\ude00\ud83d\u0041""#).text == "\u{fffd}x\u{fffd}\u{fffd}A")
}

@Test func `what isn't JSON is refused`() {
  for text in ["", " ", "{", "[1,]", "{\"a\"}", "{\"a\":}", "{a:1}", "01", "1.", ".5", "1e", "+1", "tru", "nul", "\"a", "\"\\x\"", "\"\\u12g4\"", "\"\n\"", "[1] 2", "nan", "0x10", "]", "{\"a\":1,}", "-"] {
    #expect(throws: JSON.Malformed.self, "\(text)") { try read(text) }
  }
  #expect(throws: JSON.Malformed.self) { try JSON([0x22, 0xff, 0x22]) }
}

@Test func `however deep it goes, the stack holds`() throws {
  let deep = String(repeating: "[", count: 500_000) + #""]""# + String(repeating: "]", count: 500_000)
  let v = try read(#"{"a":\#(deep),"b":2}"#)
  #expect(v["b"].int == 2)
  #expect(throws: JSON.Malformed.self) { try read(String(repeating: "[", count: 500_000)) }
  #expect(throws: JSON.Malformed.self) { try read(String(repeating: #"{"a":"#, count: 500_000)) }
}

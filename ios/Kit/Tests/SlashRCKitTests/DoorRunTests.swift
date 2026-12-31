import CryptoKit
import Foundation
import Testing
@testable import SlashRCKit

/// What two say to each other at the door, with every value in between: the same file that the web app's door and a second one written from the paper are
/// checked with.
private let door = try! JSON(Bytes(Data(contentsOf: root.appending(path: "test/fixtures/door-vectors.json"))))

/// The same at a guest's door, where each end also has the user names of the two.
private let guests = try! JSON(Bytes(Data(contentsOf: root.appending(path: "test/fixtures/guest-door-vectors.json"))))
@MainActor private func guest(_ end: JSON) -> DoorGuest? {
  guard !end["guest"].isNull else { return nil }
  let two = DoorGuest(of: end["guest"]["of"].text!, as: end["guest"]["as"].text!)
  #expect(two != nil)
  return two
}

private func id(_ v: JSON, _ name: String) throws -> Bytes { try #require(DoorRun.place(v[name].text)) }

@Test(arguments: door["numbers"].list) func `each number at the door is as likely as any other`(v: JSON) {
  var drawn = v["random"].list.map { Bytes(hex: $0.text) }
  var asked: [Int] = []
  let number = DoorRun.number { count in
    asked.append(count)
    return drawn.removeFirst()
  }
  #expect(number == v["number"].text)
  #expect(drawn.isEmpty && asked.allSatisfy { $0 == 4 })
}

@Test(arguments: door["points"].list) func `the number becomes the point that the paper has`(v: JSON) throws {
  let text = DoorRun.text(number: v["number"].text!, host: v["host"].text!, sid: try id(v, "door") + id(v, "visit"))
  #expect(Bytes(SHA512.hash(data: text).prefix(32)).hex == v["hash"].text)
  #expect(DoorRun.start(from: text).hex == v["G"].text)
}

@MainActor @Test(arguments: door["conversations"].list + guests["conversations"].list) func `both ends say what the paper has, text by text`(v: JSON) throws {
  let (device, phone, host) = (v["device"], v["phone"], v["host"].text!), (door, visit) = (try id(v, "door"), try id(v, "visit")), isRight = v["right"].bool!
  let (comes, waits) = (guest(device), guest(phone))
  var a = try DoorRun(.visit, number: device["number"].text!, host: host, door: door, visit: visit, guest: comes, secret: Bytes(hex: device["a"].text))
  var b = try DoorRun(.door, number: phone["number"].text!, host: host, door: door, visit: visit, guest: waits, secret: Bytes(hex: phone["b"].text))
  #expect(DoorRun.text(number: device["number"].text!, host: host, sid: door + visit, comes).hex == device["text"].text)
  #expect(DoorRun.text(number: phone["number"].text!, host: host, sid: door + visit, waits).hex == phone["text"].text)
  #expect([a.point.hex, b.point.hex] == [device["Ya"].text, phone["Yb"].text])
  try a.meet(b.point)
  try b.meet(a.point)
  #expect([a.tag.hex, b.tag.hex] == [device["Ta"].text, phone["Tb"].text])
  #expect([a.isRight(b.tag), b.isRight(a.tag)] == [isRight, isRight])
  for text in v["texts"].list {
    let json = try text["json"].text.map { try JSON(Bytes($0.utf8)) }, (n, isDevice) = (text["n"].int!, text["by"] == "device")
    let said = try isDevice ? (n == 0 ? [DoorRun.first(comes)] + a.point : (n == 1 ? a.tag : []) + a.seal(json!)) : (n == 0 ? b.point + b.tag : []) + b.seal(json!)
    #expect(said.b64u == text["text"].text, "\(text["by"].text!) \(n)")
    // What the other one makes of it, which is nothing if it has another number.
    guard let json else { continue }
    let sealed = Bytes(said.dropFirst(isDevice ? (n == 1 ? 64 : 0) : (n == 0 ? 96 : 0)))
    let heard: JSON? = try? isDevice ? b.open(sealed) : a.open(sealed), expected: JSON? = isRight ? json : .none
    #expect(heard == expected, "\(text["by"].text!) \(n)")
  }
}

/// Whoever takes one kind of door for the other: the phone doesn't answer that text, and if somebody has changed its first byte on the way, nothing fits.
@MainActor @Test(arguments: guests["mixed"].list) func `one end at a guest's door and the other at an own one never understand each other`(v: JSON) throws {
  let (device, phone, host) = (v["device"], v["phone"], v["host"].text!), (door, visit) = (try id(v, "door"), try id(v, "visit")), (comes, waits) = (guest(v["device"]), guest(v["phone"]))
  #expect((comes == nil) != (waits == nil))
  var a = try DoorRun(.visit, number: device["number"].text!, host: host, door: door, visit: visit, guest: comes, secret: Bytes(hex: device["a"].text))
  var b = try DoorRun(.door, number: phone["number"].text!, host: host, door: door, visit: visit, guest: waits, secret: Bytes(hex: phone["b"].text))
  #expect(DoorRun.text(number: device["number"].text!, host: host, sid: door + visit, comes).hex == device["text"].text)
  #expect(DoorRun.text(number: phone["number"].text!, host: host, sid: door + visit, waits).hex == phone["text"].text)
  #expect([a.point.hex, b.point.hex] == [device["Ya"].text, phone["Yb"].text])
  let first = [DoorRun.first(comes)] + a.point
  #expect(first.b64u == v["first"].text)
  #expect(first[0] != DoorRun.first(waits), "so the phone says nothing to it")
  try a.meet(b.point)
  try b.meet(a.point)
  #expect([a.tag.hex, b.tag.hex] == [device["Ta"].text, phone["Tb"].text])
  #expect([a.isRight(b.tag), b.isRight(a.tag)] == [false, false])
}

@MainActor @Test func `the two at a guest's door have user names as they go over the wire`() {
  for (of, who) in [("", "bob"), ("ada", ""), ("Ada", "bob"), ("@ada", "bob"), ("ada", "b\0b"), ("ada", "bo"), ("ada", "bob ")] { #expect(DoorGuest(of: of, as: who) == nil, "\(of) \(who)") }
  #expect(DoorGuest(of: "ada", as: "bob-2") != nil)
  #expect([" @Ada ", "bob--2", "-bob", "ab", String(repeating: "a", count: 21), "Zoë"].map(Words.handle) == ["ada", "", "", "", "", ""])
}

@Test func `a half that would give away the key ends the run`() throws {
  let zeros = door["unanswered"].list.filter { $0["what"].text!.contains("zeros") }.map { Bytes(b64u: $0["text"].text!)! }
  #expect(zeros.count == 7)
  for text in zeros {
    var run = try DoorRun(.door, number: "482913", host: "account.example.org", door: .random(16), visit: .random(16), secret: .random(32))
    #expect(throws: (any Error).self) { try run.meet(Bytes(text.dropFirst())) }
    #expect(run.tag.isEmpty && !run.isRight([]) && !run.isRight(Bytes(repeating: 0, count: 64)))
    #expect(throws: Noise.Failure.self) { try run.seal(["k": "name"]) }
  }
}

@Test func `both have to mean the same number, service, door and visit, each in its own part`() throws {
  struct Of { var number = "482913", host = "account.example.org", door = Bytes.random(16), visit = Bytes.random(16) }
  func ends(_ a: Of, _ b: Of, _ one: DoorRun.End = .visit, _ other: DoorRun.End = .door) throws -> [Bool] {
    var x = try DoorRun(one, number: a.number, host: a.host, door: a.door, visit: a.visit, secret: .random(32)), y = try DoorRun(other, number: b.number, host: b.host, door: b.door, visit: b.visit, secret: .random(32))
    try x.meet(y.point)
    try y.meet(x.point)
    return [x.isRight(y.tag), y.isRight(x.tag)]
  }
  let same = Of()
  #expect(try ends(same, same) == [true, true])
  for change in [{ $0.number = "482914" }, { $0.host = "account.example.org:8443" }, { $0.door = .random(16) }, { $0.visit = .random(16) }, { ($0.door, $0.visit) = ($0.visit, $0.door) }] as [(inout Of) -> Void] {
    var other = same
    change(&other)
    #expect(try ends(same, other) == [false, false])
  }
  #expect(try ends(same, same, .door, .door) == [false, false], "two phones")
  #expect(try ends(same, same, .visit, .visit) == [false, false], "two devices that are in")
}

@Test func `nobody takes what they have sealed themselves for the other one's, or the same thing twice`() throws {
  let (door, visit) = (Bytes.random(16), Bytes.random(16))
  var a = try DoorRun(.visit, number: "482913", host: "account.example.org", door: door, visit: visit, secret: .random(32)), b = try DoorRun(.door, number: "482913", host: "account.example.org", door: door, visit: visit, secret: .random(32))
  try a.meet(b.point)
  try b.meet(a.point)
  let first = try a.seal(["k": "in"]), next = try a.seal(["k": "in"])
  #expect(throws: (any Error).self) { try a.open(first) }
  #expect(try b.open(first) == ["k": "in"])
  #expect(throws: (any Error).self) { try b.open(first) }
  #expect(first != next)
  #expect(try b.open(next) == ["k": "in"])
}

@Test(arguments: door["names"].list) func `a name at the door`(v: JSON) {
  #expect(v["is"].text!.atDoor == v["said"].text)
  #expect(v["said"].text!.atDoor == v["said"].text, "whoever hears it does the same")
}

@Test func `half a character at the end of a name goes`() {
  #expect(("x" + String(repeating: "\u{1F4F1}", count: 30)).atDoor == "x" + String(repeating: "\u{1F4F1}", count: 19))
}

@Test(arguments: door["frames"].list) func `a text is as long as the paper has it`(v: JSON) throws {
  var run = try DoorRun(.door, number: "000000", host: "account.example.org", door: .random(16), visit: .random(16), secret: .random(32))
  try run.meet(Noise.KeyPair().open)
  let message: JSON = ["k": .text(String(repeating: "x", count: v["json"].int! - 8))]
  #expect(message.bytes.count == v["json"].int)
  #expect(try run.seal(message).count == v["plain"].int! + 16)
}

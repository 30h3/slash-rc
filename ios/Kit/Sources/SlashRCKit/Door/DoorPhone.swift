import Foundation

/// The phone's end at the door. It wants in, shows a number, and waits until somebody types that on a device which is in already. docs/cloud/protocol.md
/// has the steps under "At the door", and web/door.js is the other implementation.
///
/// Three rules keep whoever else is signed in to this account from guessing the number, whatever the service says: a visit has one answer, and so one
/// guess. A number has three visits. And after six numbers in a row for which others have come, there is another one only if the phone's person wants it.
@MainActor
package final class DoorPhone {
  static let visits = 3, numbers = 6
  static let texts = 8 // that either end says on a visit, at most
  static let good = 600_000 // for how long a number is good, and others that have come are remembered
  static let next = 12000 // how long a visit has for its next word. Whoever has another number says none
  static let quiet = 60000 // for how long nothing has to come from the device that lets this phone in

  /// What that device has said.
  package struct In: Sendable, Equatable {
    package var from = "your other device"
    /// Pairing codes, each from its # on.
    package var codes: [String] = []
    /// The computers that couldn't be reached.
    package var missing: [String] = []
    /// Whether that was all.
    package var isWhole = false
  }

  private struct Visit {
    let id: String
    var heard = 0 // texts
    var run: DoorRun? // until it is over
    var answered: Int? // when
    var isTold = false // the person knows that somebody has come with another number
  }

  /// The number to show, or nil for none.
  package var onNumber: (String?) -> Void = { _ in }
  /// Somebody has come with another number.
  package var onTried: () -> Void = {}
  /// Somebody has typed it: what they are called, and the codes that have just come. None at first.
  package var onIn: (_ from: String, _ codes: [String]) -> Void = { _, _ in }
  /// Nobody can be reached there right now, or nil once somebody can.
  package var onTrouble: (LinkError?) -> Void { get { post.onTrouble } set { post.onTrouble = newValue } }

  private let post: DoorPost
  private let name: String
  private var outside: DoorOutside { post.outside }

  // About the one door that this phone stands at.
  private var door = ""
  private var number = ""
  private var visits: [Visit] = []
  private var say: [(visit: String, text: Bytes)] = [] // answers that the service may not have yet
  private var right: Int? // the visit of the device that lets this phone in
  private var got = In()
  private var heard = 0 // when, from that device

  package init(_ outside: DoorOutside, name: String) { (post, self.name) = (DoorPost(outside), name.atDoor) }

  /// The app is back on the screen.
  package func wake() { post.hurry() }

  /// Waits until somebody has let this phone in. `tapped`: its person wants a number, however many others have come. To call it off is to leave, and if
  /// there are codes by then, they count.
  package func stand(tapped: Bool = false) async throws -> In {
    if tapped { _ = outside.keep(.null) }
    var row = came()
    do {
      for _ in 0..<Self.numbers where row < Self.numbers {
        if try await isIn(after: row) {
          _ = outside.keep(.null)
          await leave()
          if got.codes.isEmpty { throw no(got.isWhole ? "empty" : "cut") }
          return got
        }
        visits.indices.forEach(tell)
        row = visits.isEmpty ? 0 : row + 1
      }
      throw no(row < Self.numbers ? "nobody" : "tries")
    } catch {
      onNumber(nil)
      if right == nil { visits.indices.forEach(tell) }
      await leave()
      if error is CancellationError, !got.codes.isEmpty { return got }
      throw error
    }
  }

  // MARK: One number at one door

  /// `row`: for how many numbers before this one others have come. False: its time is over, or three have come for it.
  private func isIn(after row: Int) async throws -> Bool {
    let ends = outside.now() + Self.good
    door = outside.random(16).b64u
    (number, visits, say, right, got) = (DoorRun.number(outside.random), [], [], nil, In())
    _ = try await post.ask("doors") { ["door": .text(door)] }
    onNumber(number)
    while true {
      var asked = 0, wait = 0
      let answer: JSON
      do {
        answer = try await post.ask("doors/talk") {
          asked = outside.now()
          if right == nil, asked >= ends { onNumber(nil) }
          for i in visits.indices where say.contains(where: { $0.visit == visits[i].id }) { visits[i].answered = asked }
          wait = post.wait(until: next(ends))
          return [
            "door": .text(door), "say": .list(say.map { [.text($0.visit), 0, .text($0.text.b64u)] }),
            "have": .list(visits.map { [.text($0.id), JSON($0.heard)] }), "wait": JSON(wait),
          ]
        }
      } catch let e as LinkError where e.code == "door" {
        door = ""
        if right != nil { return true }
        if ends - outside.now() > 60000 { throw no("place") } // so others have taken it
        return false
      }
      say = []
      var isNews = false
      for one in answer["said"].list.map(\.list) where one.count == 2 {
        if let visit = one[0].text, let text = one[1].text, try hears(visit, text, after: row) { isNews = true }
      }
      let now = outside.now()
      if right != nil {
        if got.isWhole || now >= heard + Self.quiet { return true }
      } else {
        for i in visits.indices { if let answered = visits[i].answered, now >= answered + Self.next { tell(i) } }
        if now >= ends || (visits.count == Self.visits && visits.allSatisfy(\.isTold)) {
          onNumber(nil)
          return false
        }
      }
      try await post.rest(isNews: isNews, isEarly: now - asked < wait * 1000, until: next(ends))
    }
  }

  /// When there is something to do here, also if nobody says anything.
  private func next(_ ends: Int) -> Int {
    if right != nil { return heard + Self.quiet }
    return visits.compactMap { v in v.isTold ? nil : v.answered.map { $0 + Self.next } }.reduce(ends, min)
  }

  /// What somebody says on a visit. Returns whether this phone hadn't heard it before.
  private func hears(_ visit: String, _ text: String, after row: Int) throws -> Bool {
    guard let i = visits.firstIndex(where: { $0.id == visit }) else { return try comes(visit, text, after: row) }
    guard visits[i].heard < Self.texts else { return false }
    visits[i].heard += 1
    let said = Bytes(b64u: text) ?? []
    if right == i {
      try takes(said)
    } else if right == nil, let run = visits[i].run {
      if run.isRight(Bytes(said.prefix(64))) {
        right = i
        visits.indices.filter { $0 != i }.forEach(tell) // they had another one
        onNumber(nil)
        try takes(Bytes(said.dropFirst(64)))
      } else { // that visit is over, whatever else comes
        visits[i].run = nil
        tell(i)
      }
    }
    return true
  }

  /// Somebody new. They get one answer, whatever they say afterwards; if there is none to what they have said, they count all the same. Before the first
  /// of them is answered it is written down that others have come for one more number.
  private func comes(_ visit: String, _ text: String, after row: Int) throws -> Bool {
    guard visits.count < Self.visits, let id = DoorRun.place(visit), let door = DoorRun.place(door) else { return false }
    var new = Visit(id: visit, heard: 1)
    if right == nil {
      if visits.isEmpty, !outside.keep(["numbers": JSON(row + 1), "at": JSON(outside.now())]) { throw no("disk") }
      if let said = Bytes(b64u: text), said.count == 33, said[0] == 1 {
        var run = try DoorRun(.door, number: number, host: outside.host, door: door, visit: id, secret: outside.random(32))
        if (try? run.meet(Bytes(said[1...]))) != nil {
          say.append((visit, run.point + run.tag + (try run.seal(["k": "name", "name": .text(name)]))))
          (new.run, new.answered) = (run, outside.now())
        }
      }
    }
    visits.append(new)
    if right == nil {
      if new.run == nil { tell(visits.count - 1) }
      if visits.count == Self.visits { onNumber(nil) }
    }
    return true
  }

  /// A word of the device that lets this phone in.
  private func takes(_ sealed: Bytes) throws {
    guard let said = try? visits[right!].run!.open(sealed) else { throw no("changed") }
    heard = outside.now()
    guard said["k"].text == "in" else { return }
    if let from = said["from"].text?.atDoor, !from.isEmpty { got.from = from }
    let codes = said["codes"].list.compactMap(\.text).prefix(DoorDevice.most - got.codes.count)
    got.codes += codes
    got.missing = Array(said["missing"].list.compactMap(\.text).map(\.atDoor).prefix(DoorDevice.most - got.codes.count))
    got.isWhole = said["end"].bool == true
    onIn(got.from, Array(codes))
  }

  private func tell(_ i: Int) {
    guard !visits[i].isTold else { return }
    visits[i].isTold = true
    onTried()
  }

  /// Whoever has let this phone in hears how many codes it has. They wait for that, so it is tried for as long as they do.
  private func leave() async {
    guard !door.isEmpty else { return }
    var said: JSON = ["door": .text(door)], end = outside.now()
    if let right, let word = try? visits[right].run?.seal(["k": "got", "codes": JSON(got.codes.count)]) {
      said = said.with("say", [[.text(visits[right].id), 1, .text(word.b64u)]])
      end += DoorDevice.patience
    }
    door = ""
    await Task { [post, said, end] in _ = try? await post.ask("doors/leave", until: end) { said } }.value // also if somebody has called this off
  }

  // MARK: What outlasts the app

  /// For how many numbers in a row others have come. After ten minutes that is over.
  private func came() -> Int {
    let kept = outside.kept()
    guard let n = kept["numbers"].count(Self.numbers), let at = kept["at"].int, outside.now() < at + Self.good else { return 0 }
    return n
  }

  private func no(_ code: String) -> LinkError {
    Words.atDoor("phone", code, account: outside.account, ["from": .text(got.from), "missing": .list(got.missing.map { .text($0) })])
  }
}

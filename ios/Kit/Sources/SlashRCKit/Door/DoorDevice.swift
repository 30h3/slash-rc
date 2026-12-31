import Foundation

/// The device's end at the door. It is in already, and somebody types the number on it that a new phone shows. docs/cloud/protocol.md has the steps under
/// "At the door", and web/door.js is the other implementation.
///
/// Whoever else is signed in to this account can wait at a door of their own for numbers to be typed. So a number is tried once, at three doors at most,
/// and whoever stands there has one answer.
///
/// A guest's number is tried at that guest's door and nowhere else, and only if somebody has said whose it is. Nor is any other one ever tried there.
@MainActor
package final class DoorDevice {
  static let doors = 3
  static let most = 20 // codes, and names of computers that are missing, all together
  static let good = 600_000 // for how long a number isn't tried again
  static let answers = 25000, others = 5000 // how long phones have to answer, and how long the others have once it was right for one
  static let texts = 8 // that it reads from one phone
  static let patience = 15000 // how long the phone has to say how many codes it got
  static let marks = [1500, 5500, 11500, 20000] // after which codes go out. Whoever makes them has until the last one

  /// Makes the codes for a phone that is called `name`. `person`: at a guest's door, what the service calls the connection of the two. Only codes for a guest may be
  /// made then: what a code lets its phone do is settled where it is made. Each goes to `more` as soon as it is there, and so do the names of computers that can't be reached.
  package typealias Give = @MainActor (_ name: String, _ person: String?, _ more: @escaping @MainActor (_ codes: [String], _ missing: [String]) -> Void) async throws -> Void

  private struct Visit {
    enum Stand { case waits, right, wrong, gone, full }
    let door: String, id: String
    var run: DoorRun
    var stands = Stand.waits
    var name = ""
    var person: String?
    var isAnswered: Bool { stands == .right || stands == .wrong }
  }

  /// What there is for the phone so far.
  @MainActor private final class Gifts {
    var codes: [String] = [], missing: [String] = []
    var isAll = false // nothing more comes, or nothing more is taken
    var failure: (any Error)?

    func add(_ new: [String], _ out: [String]) {
      guard !isAll else { return }
      codes += new.compactMap { code in code.firstIndex(of: "#").map { String(code[$0...]) } }.prefix(DoorDevice.most - codes.count)
      missing += out.map(\.atDoor)
    }
  }

  /// Nobody can be reached there right now, or nil once somebody can.
  package var onTrouble: (LinkError?) -> Void { get { post.onTrouble } set { post.onTrouble = newValue } }

  private let post: DoorPost
  private let from: String
  private let guest: DoorGuest?
  private var outside: DoorOutside { post.outside }
  private var visits: [Visit] = []

  /// from: what this phone is called, which only a phone of the person's own hears. A guest's hears whose it is.
  package init(_ outside: DoorOutside, from: String, guest: DoorGuest? = nil) { (post, self.from, self.guest) = (DoorPost(outside), guest.map { "@\($0.of)" } ?? from.atDoor, guest) }

  /// The app is back on the screen.
  package func wake() { post.hurry() }

  /// Lets in the phone that shows this number. Gives what that is called, and how many codes it has.
  package func letIn(_ typed: String, _ give: @escaping Give) async throws -> (name: String, got: Int) {
    let number = typed.filter { !$0.isWhitespace }
    guard number.utf8.count == 6, number.utf8.allSatisfy({ (48...57).contains($0) }) else { throw no("number") }
    guard !tried().contains(where: { $0.number == number }) else { throw no("used") }
    guard keep(tried() + [(number, outside.now())]) else { throw no("disk") }
    visits = []
    defer { if !visits.contains(where: \.isAnswered) { _ = keep(tried().filter { $0.number != number }) } }
    let one = try await finds(number)
    return (one.name, try await lets(in: one, give))
  }

  // MARK: Who shows it

  private func finds(_ number: String) async throws -> Visit {
    let doors = doors(in: try await post.ask("look", until: outside.now() + Self.patience) { [:] })
    guard let doors else { throw no("renamed") }
    visits = try doors.map { door, person in
      let id = outside.random(16)
      return Visit(door: door, id: id.b64u, run: try DoorRun(.visit, number: number, host: outside.host, door: DoorRun.place(door)!, visit: id, guest: guest, secret: outside.random(32)), person: person)
    }
    guard !visits.isEmpty else { throw no("none") }
    var say: [JSON] = visits.map { [.text($0.door), .text($0.id), 0, .text(([DoorRun.first(guest)] + $0.run.point).b64u)] }, ends = outside.now() + Self.answers
    while visits.contains(where: { $0.stands == .waits }), visits.count(where: { $0.stands == .right }) < 2 {
      var asked = 0, wait = 0
      let answer = try await post.ask("visits", until: ends) {
        (asked, wait) = (outside.now(), post.wait(until: ends))
        return ["say": .list(say), "have": .list(visits.filter { $0.stands == .waits }.map { [.text($0.door), .text($0.id), 0] }), "wait": JSON(wait)]
      }
      say = []
      var isNews = false
      func waiting(_ id: JSON) -> Int? { visits.firstIndex { $0.stands == .waits && .text($0.id) == id } }
      for one in answer["said"].list.map(\.list) where one.count == 2 {
        guard let i = waiting(one[0]) else { continue }
        try hears(one[1].text ?? "", at: i)
        isNews = true
      }
      for (name, stand) in [("gone", Visit.Stand.gone), ("full", .full)] {
        for id in answer[name].list { if let i = waiting(id) { (visits[i].stands, isNews) = (stand, true) } }
      }
      let now = outside.now()
      if visits.contains(where: { $0.stands == .right }) { ends = min(ends, now + Self.others) }
      if now >= ends { break }
      try await post.rest(isNews: isNews, isEarly: now - asked < wait * 1000, until: ends)
    }
    let right = visits.filter { $0.stands == .right }, stands = visits.map(\.stands)
    if right.count > 1 { throw no("two") }
    if let one = right.first { return one }
    throw no(stands.contains(.waits) ? "silent" : stands.contains(.full) ? "full" : stands.contains(.wrong) ? "wrong" : "gone", ["others": .bool(stands.contains(.wrong))])
  }

  /// Where the number is tried. Of a guest there is one door. Nil if this account has another user name than its person has seen.
  private func doors(in said: JSON) -> [(String, person: String?)]? {
    if let guest {
      guard said["handle"].text == guest.of else { return nil }
      return said["guests"].list.map(\.list).filter { $0.count > 2 && DoorRun.place($0[0].text) != nil && $0[1].text == guest.who }.prefix(1).map { ($0[0].text!, $0[2].text ?? "") }
    }
    var doors: [String] = []
    for door in said["doors"].list.compactMap(\.text) where DoorRun.place(door) != nil && !doors.contains(door) { doors.append(door) }
    return doors.prefix(Self.doors).map { ($0, nil) }
  }

  /// A phone's one answer. What is behind the tag is opened only if that is right.
  private func hears(_ text: String, at i: Int) throws {
    let said = Bytes(b64u: text) ?? []
    visits[i].stands = .wrong
    guard said.count > 96, (try? visits[i].run.meet(Bytes(said[..<32]))) != nil, visits[i].run.isRight(Bytes(said[32..<96])) else { return }
    guard let about = try? visits[i].run.open(Bytes(said[96...])) else { throw no("changed") }
    let name = (about["name"].text ?? "").atDoor
    (visits[i].stands, visits[i].name) = (.right, name.isEmpty ? "a phone" : name)
  }

  // MARK: Letting it in

  /// It hears at once that it is in, and then gets the codes as they come. Returns how many it has, and only it can say that.
  private func lets(in one: Visit, _ give: @escaping Give) async throws -> Int {
    let gifts = Gifts(), begun = outside.now(), last = begun + Self.marks.last!
    var run = one.run, n = 1, passed = 0, heard = 1, say: [JSON] = [], ended: Int?
    func says(_ word: JSON) throws {
      say.append([.text(one.door), .text(one.id), JSON(n), .text(((n == 1 ? run.tag : []) + (try run.seal(word))).b64u)])
      n += 1
    }
    /// The codes that haven't gone out.
    func codes() -> JSON {
      defer { passed = gifts.codes.count }
      return .list(gifts.codes.dropFirst(passed).map { .text($0) })
    }
    let giving = Task { [post] in
      do { try await give(one.name, one.person, gifts.add) } catch { gifts.failure = error }
      gifts.isAll = true
      post.hurry()
    }
    defer { giving.cancel() }
    do {
      try says(["k": "in", "from": .text(from), "codes": []])
      while true {
        var asked = 0, wait = 0
        let answer = try await post.ask("visits", until: last + Self.patience) {
          asked = outside.now()
          if ended == nil, gifts.isAll || asked >= last {
            gifts.isAll = true
            giving.cancel()
            let word: JSON = ["k": "in", "codes": codes()]
            try says(word.with("missing", .list(gifts.missing.prefix(Self.most - passed).map { .text($0) })).with("end", true))
            ended = asked
          } else if ended == nil, say.isEmpty, passed < gifts.codes.count { try says(["k": "in", "codes": codes()]) }
          let next = ended.map { $0 + Self.patience } ?? Self.marks.map { begun + $0 }.first { $0 > asked } ?? last
          wait = (ended == nil ? next == begun + Self.marks[0] : passed == 0) ? 0 : post.wait(until: next)
          return ["say": .list(say), "have": [[.text(one.door), .text(one.id), JSON(heard)]], "wait": JSON(wait)]
        }
        say = []
        let before = heard
        for text in answer["said"].list.map(\.list) where text.count == 2 && text[0] == .text(one.id) && heard < Self.texts {
          heard += 1
          guard let word = try? run.open(Bytes(b64u: text[1].text ?? "") ?? []) else { throw no("changed", ["right": true]) }
          guard word["k"].text == "got" else { continue }
          let got = word["codes"].count(passed) ?? 0
          if got == 0, let failure = gifts.failure { throw failure }
          if got == 0, ended == nil { throw no("gone", ["right": true]) }
          return got
        }
        if answer["gone"].list.contains(.text(one.id)) { throw no("gone", ["right": true]) }
        if ended != nil, passed == 0 { // there was nothing for it, so it has nothing to say
          if let failure = gifts.failure { throw failure }
          return 0
        }
        let now = outside.now()
        if let ended, now >= ended + Self.patience { throw no("cut", ["phone": .text(one.name)]) }
        if ended == nil, !gifts.isAll, now < begun + Self.marks[0] { try await post.pause(begun + Self.marks[0] - now) }
        try await post.rest(isNews: heard > before, isEarly: now - asked < wait * 1000, until: ended.map { $0 + Self.patience } ?? last)
      }
    } catch let e as LinkError {
      if let failure = gifts.failure, gifts.codes.isEmpty { throw failure }
      throw DoorPost.passing.contains(e.code) || e.code == "often" ? no("cut", ["phone": .text(one.name)]) : e
    }
  }

  // MARK: What outlasts the app

  /// The numbers that were typed in the last ten minutes.
  private func tried() -> [(number: String, at: Int)] {
    outside.kept()["tried"].list.map(\.list).compactMap { one in
      guard one.count == 2, let number = one[0].text, let at = one[1].int, outside.now() < at + Self.good else { return nil }
      return (number, at)
    }
  }
  private func keep(_ tried: [(number: String, at: Int)]) -> Bool { outside.keep(["tried": .list(tried.map { [.text($0.number), JSON($0.at)] })]) }

  private func no(_ code: String, _ about: JSON = [:]) -> LinkError { outside.no("device", code, guest, about) }
}

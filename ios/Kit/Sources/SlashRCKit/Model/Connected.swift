import Foundation

/// What a computer says is connected to it, as docs/sync.md has it under "What is connected", and that in words. The words are those of web/connections.js.
public struct Connected: Sendable, Equatable {
  struct Device: Sendable, Equatable {
    struct By: Sendable, Equatable { let id: String?, name: String } // without a name, that one isn't paired any more
    let id, name: String
    let created: Date?
    var lastSeen: Date?
    var isHere = false
    var isMe = false, isOwn = false
    var ways: [String] = []
    var by: By?
  }
  struct Person: Sendable, Equatable { let name: String, lastSeen: Date? }
  struct Chat: Sendable, Equatable {
    let id, name, state, readers: String
    let people: [Person]
  }
  struct Shared: Sendable, Equatable {
    let sid: String
    var title: String
    let folder: String
    var places: [String]
    var opened: [String: String] = [:] // which phone has opened it, by chat app
    var isSeen = true, isOver = false
  }

  /// An older slash-rc, which tells only the names of the phones.
  let isOld: Bool
  /// This phone may manage: it is one of the person's own.
  let isAll: Bool
  let waits: Bool // for the number that this phone has asked for
  var phones: [Device]
  let chats: [Chat]
  var sessions: [Shared]
  /// Other people who were let in. Nil: this computer can have none.
  let guests: [Guest]?
  let others: Int // sessions that this phone hears nothing else of

  init(_ d: JSON) {
    func devices(_ all: JSON) -> [Device] {
      all.list.prefix(200).compactMap { p in
        guard let id = p["id"].text else { return nil }
        let by = p["by"].isNull ? nil : Device.By(id: p["by"]["id"].text, name: (p["by"]["name"].text ?? "").brief)
        return Device(id: id, name: (p["name"].text ?? "").brief, created: Date(stamp: p["created"]), lastSeen: Date(stamp: p["lastSeen"]), isHere: p["here"].bool == true, isMe: p["me"].bool == true, isOwn: p["own"].bool == true, ways: p["ways"].list.compactMap(\.text), by: by)
      }
    }
    (isOld, isAll, waits, phones, others) = (false, d["all"].bool == true, d["waits"].bool == true, devices(d["phones"]), d["others"].count(9999) ?? 0)
    guests = d["guests"].isList ? d["guests"].list.prefix(200).compactMap(Guest.init) : nil
    chats = d["chats"].list.prefix(20).compactMap { c in
      guard let id = c["id"].text else { return nil }
      let people = c["people"].list.prefix(200).map { Person(name: ($0["name"].text ?? "").brief, lastSeen: Date(stamp: $0["lastSeen"])) }
      return Chat(id: id, name: (c["name"].text ?? id).brief, state: c["state"].text ?? "", readers: (c["readers"].text ?? "").cut(400), people: people)
    }
    sessions = d["sessions"].list.compactMap { s in
      guard let sid = s["sid"].text else { return nil }
      let opened = Dictionary(s["opened"].members.compactMap { m in m.value.text.map { (m.name, $0) } }) { a, _ in a }
      return Shared(sid: sid, title: (s["title"].text ?? sid).brief, folder: shortPath(s["cwd"].text ?? "", Self.name), places: s["places"].list.compactMap(\.text), opened: opened, isSeen: s["sees"].bool != false, isOver: s["over"].bool == true)
    }
  }

  /// What an older one answers to GET /api/devices, asked over that way.
  init(old d: JSON, way: String) {
    let me = d["me"].text
    phones = d["devices"].list.compactMap { p in
      p["id"].text.map { Device(id: $0, name: (p["name"].text ?? "").brief, created: Date(stamp: p["created"]), lastSeen: Date(stamp: p["lastSeen"]), isMe: $0 == me, ways: [way]) }
    }
    (isOld, isAll, waits, chats, sessions, guests, others) = (true, false, false, [], [], nil, 0)
  }

  // MARK: In words

  static let name = 40 // letters of a name that stands between other words
  /// The chat apps that a session can be shared with, by what follows /slash-rc. A computer names only those that are set up there.
  static let apps = [("slack", "Slack"), ("teams", "Teams"), ("gchat", "Google Chat"), ("discord", "Discord"), ("telegram", "Telegram")]
  static func app(_ id: String) -> String { apps.first { $0.0 == id }?.1 ?? id }

  /// The sessions that somebody gets to who comes in these ways: a phone has "home" and "cloud", a chat app its id. `hidden`: there may be more. The computer
  /// never says that one which this phone doesn't see is open through Cloud.
  func reached(_ ways: [String]) -> (some: [Shared], hidden: Bool) {
    (sessions.filter { $0.places.contains(where: ways.contains) }, others > 0 && ways.contains { $0 != "cloud" })
  }

  func reaches(_ ways: [String]) -> String {
    let (some, hidden) = reached(ways), n = some.count
    if n > 1, n == sessions.count, others == 0 { return n == 2 ? "Both sessions" : "All \(n) sessions" }
    if n == 0 { return hidden ? "No session that this phone sees" : "No session" }
    return Self.several(some.map(\.title), most: 2)
  }

  var isEmpty: Bool { sessions.isEmpty && others == 0 }
  func hasTwin(_ p: Device) -> Bool { phones.contains { $0.id != p.id && $0.name == p.name } } // then the day of pairing tells them apart

  /// The second line of a phone, and of a chat app. `at`: what the computer is called.
  func line(of p: Device) -> String {
    let says = [isEmpty ? nil : reaches(p.ways), isEmpty || !p.isMe ? p.last : nil, hasTwin(p) ? p.created.map { "paired \($0.day)" } : nil].compactMap(\.self).joined(separator: ", ")
    return isEmpty ? says.begun : says
  }
  func line(of c: Chat, at: String, command: String = "/slash-rc") -> String {
    if c.state == "refused" { return "\(c.name) turned its bot away. Type \(command) \(c.id) on \(at)." }
    if c.people.isEmpty { return "Nobody is let in. Type \(command) \(c.id) on \(at)." }
    return "\(reaches([c.id]))\(c.state == "connecting" ? ", connecting…" : "")"
  }

  /// What a phone has opened in chat apps, which is closed there with it: "Retries in Slack".
  func opened(by phone: String) -> [String] {
    sessions.flatMap { s in s.opened.filter { $0.value == phone }.keys.sorted().map { "\(s.title.cut(Self.name)) in \(Self.app($0))" } }
  }

  func facts(of p: Device) -> [(String, [String])] {
    let (some, hidden) = reached(p.ways), ways = p.ways.map { $0 == "home" ? "at home" : "through slash-rc Cloud" }
    return [
      ("Connects", [ways.listed().begun]), ("Paired on", p.created.map { [$0.inFull] } ?? []), ("Let in by", p.by.map { [$0.name.isEmpty ? "A phone that isn't connected any more" : $0.name] } ?? []),
      ("Last here", [p.isHere ? "Now" : p.lastSeen?.inFull ?? "Never"]), ("Sessions", some.isEmpty ? [hidden ? "None that this phone sees" : "None right now"] : some.map(\.title)),
    ].filter { !$0.1.isEmpty && $0.1 != [""] }
  }

  static func state(_ word: String) -> String {
    ["on": "Connected", "connecting": "Connecting…", "off": "Off, as long as no session is open there", "refused": "Its bot was turned away"][word] ?? word
  }
  static func several(_ names: [String], most: Int = 3) -> String {
    (names.prefix(most).map { $0.cut(name) } + (names.count > most ? ["\(names.count - most) more"] : [])).listed()
  }
}

extension Connected.Device {
  var title: String { isMe ? "\(name), this one" : name }
  var last: String { isHere ? "here now" : lastSeen.map { "last here \($0.day)" } ?? "never connected" }
}

extension Array where Element == String {
  /// "A, B and C"
  public func listed(_ last: String = "and") -> String { count > 1 ? "\(dropLast().joined(separator: ", ")) \(last) \(self[count - 1])" : first ?? "" }
}

extension String {
  /// Only for the app's own words: a name stays as it is.
  var begun: String { prefix(1).uppercased() + dropFirst() }
}

extension Date {
  private static let english = Locale.preferredLanguages.first { $0.hasPrefix("en") } ?? "en"
  var clock: String { formatted(date: .omitted, time: .shortened) }
  var inFull: String { "\(formatted(date: .numeric, time: .omitted)), \(clock)" }
  /// A day, as a sentence has it: "today", "yesterday", "on December 26", with the year if that is another one. The app speaks English, and so does the month.
  public var day: String { day(from: .now) }
  func day(from now: Date) -> String {
    let calendar = Calendar.current, days = calendar.dateComponents([.day], from: calendar.startOfDay(for: self), to: calendar.startOfDay(for: now)).day
    if days == 0 || days == 1 { return days == 0 ? "today" : "yesterday" }
    let format = Date.FormatStyle(locale: Locale(identifier: Self.english)).month(.wide).day()
    return "on \(formatted(calendar.isDate(self, equalTo: now, toGranularity: .year) ? format : format.year()))"
  }
  /// The same with the time: "at 2:02 PM", "yesterday at 2:02 PM".
  public var dayAndTime: String { day == "today" ? "at \(clock)" : "\(day) at \(clock)" }
}

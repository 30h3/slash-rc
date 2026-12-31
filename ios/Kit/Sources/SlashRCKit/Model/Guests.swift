import Foundation

// Whoever watches, from the owner's side: names, sharing a session with somebody, and who was let in. lib/guests.mjs has what a guest sees, and that it is the
// computer that sees to it. Each of these goes out once, on the connection that is open, and what holds then is what the computer says next.

/// Somebody who has been let in at a computer.
public struct Guest: Identifiable, Sendable, Equatable {
  /// Of the connection between the two, as `People.Someone.id` has it.
  public let id: String
  /// The user name that they had when they were let in, without "@".
  public let handle: String
  public let created: Date?, lastSeen: Date?
  public let isHere: Bool
  /// What is shared with them, of what this phone sees, and how many sessions there are beside.
  public let sessions: [String]
  public let more: Int

  init?(_ d: JSON) {
    guard let id = d["id"].text, let user = d["user"].text else { return nil }
    (self.id, handle, created, lastSeen, isHere) = (id, user.asUser, Date(stamp: d["created"]), Date(stamp: d["lastSeen"]), d["here"].bool == true)
    (sessions, more) = (d["sessions"].list.compactMap { $0["sid"].text }, d["more"].count(9999) ?? 0)
  }
}

extension Phone {
  /// Whom a session can be shared with.
  public struct Candidate: Identifiable, Sendable, Equatable {
    public let id: String
    public let handle: String
    /// A phone of theirs has been let in at that computer. Until then there is nobody to share with.
    public let isIn: Bool
    /// They may watch it.
    public let watches: Session.Watcher?
  }

  /// Everybody who may watch it, whoever was let in there, and then the others that somebody is connected with, as far as the account service has said so.
  public func candidates(for place: Place) -> [Candidate] {
    guard let c = computers.first(where: { $0.id == place.computer }) else { return [] }
    let watchers = c.sessions.first { $0.id == place.session }?.watchers ?? [], guests = connections(of: c).guests
    var all = watchers.map { Candidate(id: $0.id, handle: $0.handle, isIn: true, watches: $0) }
    all += guests.filter { g in !all.contains { $0.id == g.id } }.map { Candidate(id: $0.id, handle: $0.handle, isIn: true, watches: nil) }
    return all + (account?.people.connected ?? []).filter { p in !all.contains { $0.id == p.id } }.compactMap { p in p.name.map { Candidate(id: p.id, handle: $0, isIn: false, watches: nil) } }
  }

  /// Shares a session with somebody who was let in there. The computer asks the account service first whether the two are still connected, for up to four seconds.
  /// `everything`: also what was said before. With another choice than now it begins anew.
  public func share(_ place: Place, with guest: String, everything: Bool) async -> Reply {
    await sharing(place, ["guest": .text(guest), "on": true, "all": .bool(everything)])
  }
  public func unshare(_ place: Place, with guest: String) async -> Reply { await sharing(place, ["guest": .text(guest), "on": false]) }

  private func sharing(_ place: Place, _ body: JSON) async -> Reply {
    await change(place.computer, "POST", "/api/sessions/\(place.session)/guests", body, unwritten: body["on"].bool == true ? "It ends when slash-rc restarts there: that couldn’t be written down." : "That couldn’t be written down on your computer, so it may be shared again after a restart.")
  }

  /// That person isn't let in at this computer any more, with any of their phones, and nothing there is shared with them.
  public func remove(guest: String, from c: Computer) async -> Reply {
    await change(c.id, "DELETE", "/api/guests/\(guest)", .null, unwritten: "They are out. They would be let in again after a restart of slash-rc. Is the disk full?")
  }

  /// Gives a session another name, on every phone and in the chat apps. Empty: the one that its tool gives it.
  public func rename(_ place: Place, to name: String) async -> Reply { await change(place.computer, "POST", "/api/sessions/\(place.session)/name", ["name": .text(name)]) }
  /// The same for a computer. Empty: its own.
  public func rename(_ c: Computer, to name: String) async -> Reply { await change(c.id, "POST", "/api/computer", ["name": .text(name)]) }

  private func change(_ computer: String, _ method: String, _ path: String, _ body: JSON, unwritten: String = "") async -> Reply {
    guard let c = computers.first(where: { $0.id == computer }) else { return .failed("This phone isn't paired with that computer any more.") }
    do {
      if try await manage(c, method, path, body)["unwritten"].bool == true { show(Toast(title: "Your computer couldn't write that down", text: unwritten.replacingOccurrences(of: "%@", with: c.name), isError: true)) }
      connections(of: c).ask()
      return .done
    } catch { return .failed(error) }
  }

  /// Whoever isn't connected with this person any more is no guest. The computers would hear that from the account service in a while: the ones that are connected
  /// hear it now, and none that this misses keeps anybody in.
  func letGo(of guest: String) async {
    for c in machines where front(of: c).live && front(of: c).takesGuests { _ = try? await manage(c, "DELETE", "/api/guests/\(guest)", .null) }
  }

  /// All the sessions of a computer's that this phone sees, each once, with the way that it comes.
  public func shown(on c: Computer) -> [(way: Computer, session: Session)] {
    let front = front(of: c), rest = together(with: front).filter { $0 !== front }
    return ([front] + rest).reduce(into: []) { all, way in all += way.sessions.filter { s in !all.contains { $0.session.id == s.id } }.map { (way, $0) } }
  }

  // MARK: Who was let in

  /// Somebody was let in at a computer, or a phone may do more there now. The computer says so whoever did it, and wherever, and here it stands above the lists
  /// until somebody has seen it.
  public struct Arrival: Identifiable, Sendable, Equatable {
    public enum Kind: String, Sendable { case phone, own, guest }
    public let computer: String
    public let kind: Kind
    public let name: String
    public let at: Date
    public var id: String { "\(computer) \(Self.stamp(kind, name, at))" }
    static func stamp(_ kind: Kind, _ name: String, _ at: Date) -> String { "\(kind) \(Int((at.timeIntervalSince1970 * 1000).rounded())) \(name)" }
  }

  public var arrivals: [Arrival] {
    machines.flatMap { c in front(of: c).arrivals.filter(connections(of: c).has) }
  }
  public func sees(_ arrival: Arrival) { computers.first { $0.id == arrival.computer }.map { together(with: $0) }?.forEach { $0.seen(arrival) } }
}

extension Computer {
  /// Those that nobody here has seen, of the last day and since this phone was paired.
  var arrivals: [Phone.Arrival] {
    letIn.filter { one in !(entry.seen ?? []).contains(one.stamp) && one.at > (since ?? .distantPast) }.map { Phone.Arrival(computer: id, kind: $0.kind, name: $0.name, at: $0.at) }
  }

  /// The computer's own way to say when that was, which is the same over both ways to it.
  struct LetInThere: Equatable {
    let kind: Phone.Arrival.Kind, name: String, at: Date
    var stamp: String { Phone.Arrival.stamp(kind, name, at) }
    init?(_ d: JSON) {
      guard let kind = d["kind"].text.flatMap(Phone.Arrival.Kind.init), let at = d["at"].time else { return nil }
      (self.kind, name, self.at) = (kind, kind == .guest ? (d["name"].text ?? "").asUser : (d["name"].text ?? "").brief, at)
    }
  }

  func seen(_ one: Phone.Arrival) {
    sees(((entry.seen ?? []) + [Phone.Arrival.stamp(one.kind, one.name, one.at)]).suffix(40))
  }
}

extension Session {
  /// Somebody else who may watch it.
  public struct Watcher: Identifiable, Sendable, Equatable {
    public let id: String
    public let handle: String
    /// Everything so far as well, and not only what came after it was shared.
    public let isAll: Bool
    public let since: Date?
    /// They have it open right now.
    public let isHere: Bool

    init?(_ d: JSON) {
      guard let id = d["id"].text, let user = d["user"].text else { return nil }
      (self.id, handle, isAll, since, isHere) = (id, user.asUser, d["all"].bool == true, Date(stamp: d["since"]), d["here"].bool == true)
    }
  }

  /// Whether it takes orders from a phone: another model, a command. If not, why, in the computer's words, once somebody asks for the menu.
  public enum Orders: String, Sendable { case ok, tool, old, mods, soon }

  /// How it is shared with this phone's owner, by somebody else. Who that is their computer doesn't get to say: it is whoever let this phone in.
  public struct Shared: Sendable, Equatable {
    /// Whose it is, by their user name, and what their computer is called.
    public let owner: String, computer: String
    /// It begins there, or with everything so far.
    public let since: Date?
    public let isAll: Bool
    /// Suggestions are taken right now.
    public let suggests: Bool

    init(_ d: JSON, owner: String) {
      (self.owner, computer) = (owner, (d["computer"].text ?? "").brief)
      (since, isAll, suggests) = (Date(stamp: d["since"]), d["all"].bool == true, d["suggest"].bool == true)
    }
  }

  public var unnamed: String { "\(tool.app) session" }
  /// What somebody who watches sees it called. Without everything so far that isn't the tool's own title, since tools make it from what was said before.
  public func title(forGuests everything: Bool) -> String { everything ? title : given ?? unnamed }
}

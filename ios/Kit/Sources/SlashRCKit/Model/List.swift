import Foundation

/// A session in the list, and the computer that it is opened through.
@MainActor
public struct Row: @MainActor Identifiable {
  public let computer: Computer
  public let session: Session
  public var id: Place { Place(computer: computer.id, session: session.id) }
  /// What the session is doing, or nil while its computer is away: then nobody here can tell.
  public var state: Session.State? { computer.isAway ? nil : session.state }
  public var words: String { state == nil ? "Not connected" : session.words }
  public var isWaiting: Bool { state == .waiting }
  public var waits: Session.Waits? { state == nil ? nil : session.waits }
}

/// A computer can be here twice: paired at home, and through Cloud. A session that it shares both ways is one session, and is in the
/// list once. If the way through Cloud was made by a tap at home, the two belong together: they are one computer everywhere, and end together.
/// If somebody has paired them one by one, they are two, and only the name says that they may be the same.
extension Phone {
  /// The way that belongs to this one.
  func partner(of c: Computer) -> Computer? { computers.first { $0.id == c.entry.from || $0.entry.from == c.id } }
  func together(with c: Computer) -> [Computer] { [c] + [partner(of: c)].compactMap(\.self) }

  /// Every computer once. Of two ways that belong together, the one at home stands for both.
  public var machines: [Computer] { computers.filter { !$0.isGuest && ($0.entry.from == nil || partner(of: $0) == nil) } }

  /// The way to a computer that counts now: the one that is connected, at home if both are. If none is, the one that can say most about why.
  public func front(of c: Computer) -> Computer {
    guard let other = partner(of: c) else { return c }
    let (home, cloud) = c.way == .home ? (c, other) : (other, c)
    if home.live || cloud.live { return home.live ? home : cloud }
    if cloud.status.state == .unpaired { return cloud }
    return home.cloud?.isMine == true && ![.refused, .unpaired].contains(home.status.state) ? cloud : home
  }

  /// Every session, in the list's order. One that is shared both ways is opened at home while that is connected, else through Cloud,
  /// else the way that was there last.
  public var rows: [Row] {
    var rows: [Row] = []
    for computer in computers where !computer.isGuest {
      for row in computer.sessions.map({ Row(computer: computer, session: $0) }) {
        guard let i = rows.firstIndex(where: { isSame($0.id, row.id) }) else { rows.append(row); continue }
        if computer.isBetter(than: rows[i].computer) { rows[i] = row }
      }
    }
    return rows.sorted { $0.session.comes(before: $1.session) }
  }

  /// Whether two places are the same session. Somebody can carry a session's files over to another computer and go on there: two that are
  /// connected right now under different names are two.
  func isSame(_ a: Place, _ b: Place) -> Bool {
    let both = computers.filter { $0.id == a.computer || $0.id == b.computer }
    if both.contains(where: \.isGuest) { return a == b } // two computers of one person have the same name here
    return a.session == b.session && (both.count < 2 || partner(of: both[0]) === both[1] || both[0].name == both[1].name || !both.allSatisfy(\.live))
  }

  /// The computers that have a heading in the list, over the rows that are opened through them. One that is connected and whose sessions
  /// are all under another heading has nothing left to say. A spare one comes last of its name, so the rows stay where they are when
  /// somebody leaves home.
  public var headings: [Computer] {
    let rows = rows
    return machines.filter { c in !front(of: c).live || isEmpty(c) || !self.rows(rows, of: c).isEmpty }
      .sorted { ($0.name.lowercased(), isSpare($0) ? 1 : 0, $0.order, $0.id) < ($1.name.lowercased(), isSpare($1) ? 1 : 0, $1.order, $1.id) }
      .map(front)
  }

  /// Those of them that are opened through this computer, whichever way.
  public func rows(_ rows: [Row], of c: Computer) -> [Row] { rows.filter { row in together(with: c).contains { $0 === row.computer } } }

  /// The others here that have the same name, so that alone doesn't say which of them is meant.
  private func twins(of c: Computer) -> [Computer] { c.isGuest ? [] : computers.filter { $0 !== c && !$0.isGuest && $0 !== partner(of: c) && $0.name.looksLike(c.name) } }

  /// What tells a computer from its twins, or nil if it has none: the way to it, or if theirs is the same where it is, and if even that is, since
  /// when this phone has been paired with it.
  public func mark(of c: Computer) -> String? {
    let twins = twins(of: c), near = twins.filter { $0.way == c.way }
    if near.isEmpty { return twins.isEmpty ? nil : c.way.words }
    guard near.contains(where: { $0.address == c.address }), let since = c.since else { return c.address }
    return "\(c.address), paired \(since.formatted(date: .numeric, time: .shortened))"
  }

  /// The name of a computer where it stands alone, with what tells it from another one that is reached the same way.
  public func name(of c: Computer) -> String {
    guard let mark = mark(of: c), mark != c.way.words else { return c.name }
    return "\(c.name) · \(mark)"
  }

  /// It, and the other way to it if there is one.
  func ways(to c: Computer) -> [Computer] { together(with: c) + twins(of: c).filter { $0.way != c.way } }
  /// It is paired the other way as well, on its own.
  public func hasOtherWay(_ c: Computer) -> Bool { twins(of: c).contains { $0.way != c.way } }

  /// The ways to the computer that a notification is from, by its mark. Here nobody has to go by the name.
  func ways(from mark: String) -> [Computer] {
    guard let key = computers.first(where: { $0.entry.ring?.mark.b64u == mark })?.entry.ring?.key else { return [] }
    return computers.filter { $0.entry.ring?.key == key }
  }

  /// It isn't connected, but it is the other way. Whoever is paired both ways and has left home has that all day, and it is no trouble.
  public func isSpare(_ c: Computer) -> Bool {
    [.connecting, .retry, .down].contains(c.status.state) && twins(of: c).contains { $0.way != c.way && $0.live }
  }

  /// How the session on screen can be reached now that it can't be any more the way it was opened. Not if it goes on that way by itself.
  public var otherWay: Computer.Way? {
    guard let conversation, case let way = conversation.computer, !way.live else { return nil }
    let place = Place(computer: way.id, session: conversation.id)
    return rows.first { $0.computer.live && $0.computer !== partner(of: way) && isSame($0.id, place) }?.computer.way
  }
}

extension Computer.Way {
  public var words: String { self == .home ? "Home network" : "slash-rc Cloud" }
}

extension Computer {
  var order: Int { way == .cloud ? 1 : 0 } // of two that have the same name

  /// Which of two ways to a session is the better one.
  fileprivate func isBetter(than other: Computer) -> Bool {
    if live != other.live { return live }
    return live ? order < other.order : lastLive > other.lastLive
  }
}

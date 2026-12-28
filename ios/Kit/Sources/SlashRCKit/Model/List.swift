import Foundation

/// A session in the list, and the computer that it is opened through.
public struct Row: Identifiable {
  public let computer: Computer
  public let session: Session
  public var id: Place { Place(computer: computer.id, session: session.id) }
  public var isWaiting: Bool { session.state == .waiting }
}

/// A computer can be here twice: paired at home, and through Cloud. A session that it shares both ways is one session, and is in the
/// list once.
extension Phone {
  /// Every session, in the list's order. One that is shared both ways is opened at home while that is connected, else through Cloud,
  /// else the way that was there last.
  public var rows: [Row] {
    var rows: [Row] = []
    for computer in computers {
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
    return a.session == b.session && (both.count < 2 || both[0].name == both[1].name || !both.allSatisfy(\.live))
  }

  /// The computers that have a heading in the list, over the rows that are opened through them. One that is connected and whose sessions
  /// are all under another heading has nothing left to say. A spare one comes last of its name, so the rows stay where they are when
  /// somebody leaves home.
  public var headings: [Computer] {
    let rows = rows
    return computers.filter { c in !c.live || c.sessions.isEmpty || rows.contains { $0.computer === c } }
      .sorted { ($0.name.lowercased(), isSpare($0) ? 1 : 0, $0.order, $0.id) < ($1.name.lowercased(), isSpare($1) ? 1 : 0, $1.order, $1.id) }
  }

  /// Another one here has the same name, so that alone doesn't say which of them is meant.
  public func hasTwin(_ c: Computer) -> Bool { computers.contains { $0 !== c && $0.name == c.name } }

  /// It isn't connected, but its twin is. Whoever is paired both ways and has left home has that all day, and it is no trouble.
  public func isSpare(_ c: Computer) -> Bool {
    [.connecting, .retry, .down].contains(c.status.state) && computers.contains { $0 !== c && $0.name == c.name && $0.live }
  }

  /// How the session on screen can be reached now that it can't be any more the way it was opened.
  public var otherWay: Computer.Way? {
    guard let conversation, !conversation.computer.live else { return nil }
    let place = Place(computer: conversation.computer.id, session: conversation.id)
    return rows.first { $0.computer.live && isSame($0.id, place) }?.computer.way
  }
}

extension Computer {
  var order: Int { way == .cloud ? 1 : 0 } // of two that have the same name

  /// Which of two ways to a session is the better one.
  fileprivate func isBetter(than other: Computer) -> Bool {
    if live != other.live { return live }
    return live ? order < other.order : lastLive > other.lastLive
  }
}

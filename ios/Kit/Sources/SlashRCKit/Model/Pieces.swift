import Foundation

/// What is in the pictures and files of a conversation. It comes from the computer a piece after the other, so that a decision never waits for more than
/// one of them, and only what somebody looks at. Each is asked for over the way that the conversation is open then.
extension Conversation {
  /// Of one that comes through Cloud, before anybody has asked for all of it.
  private static let unasked = 1_500_000
  /// Of a picture, which is in memory while somebody looks at it.
  private static let most = 40 << 20

  /// A picture to show: what this phone has of it, and else what the computer still has. Throws if that is nothing any more, or this phone can't ask
  /// now. `isAsked`: somebody wants to see this one, however large it is. Of a film there are only pictures of how it begins. `told`: how many bytes
  /// there are so far.
  public func look(at picture: Picture, _ size: Picture.Size = .small, isAsked: Bool = true, _ told: (Int) -> Void = { _ in }) async throws -> Picture {
    let known = known(picture)
    guard !known.has(size) else { return known }
    var small: Data?, data = Data(), isWhole = size == .whole
    if size == .small { small = await Picture.small(try await piece(of: picture.id, [:]).data) } else {
      try await pieces(of: picture.id, size == .middle ? ["as": "middle"] : [:]) { r, piece, all in
        guard data.count + piece.count <= Self.most, r["type"].text?.hasPrefix("video/") != true else { throw Self.odd }
        isWhole = isWhole || r["whole"].bool == true
        if data.isEmpty, isWhole, all * piece.count > (computer.way == .cloud && !isAsked ? Self.unasked : Self.most) { throw LinkError(message: "This picture is too big to show here.", code: "large") }
        data += piece
        told(data.count)
      }
    }
    var now = self.known(picture)
    if size == .small { now.small = small } else if isWhole { now.whole = data } else { now.middle = data }
    computer.album.keep(now)
    return now
  }

  /// Brings a file here, all of it. `told`: how many bytes there are so far.
  func fetch(_ file: SentFile, into tray: Tray, _ told: (Int) -> Void) async throws -> URL {
    let (place, end) = try tray.open(file.name, type: file.type)
    defer { try? end.close() }
    do {
      var got = 0
      try await pieces(of: file.id, [:]) { _, piece, _ in
        got += piece.count
        guard got <= file.size ?? Tray.most else { throw Self.odd }
        try tray.write(piece, at: end)
        told(got)
      }
      guard got == file.size ?? got else { throw Self.odd }
      return place
    } catch {
      tray.clear(place)
      throw error
    }
  }

  /// One piece after the other, to the last. If the connection breaks off, it goes on from there once that is back, however long it takes: this only reads.
  private func pieces(of id: String, _ which: JSON, _ take: (_ r: JSON, _ piece: Data, _ of: Int) throws -> Void) async throws {
    var n = 0, of = 1, misses = 0
    while n < of {
      do {
        let (r, piece) = try await piece(of: id, which.with("n", JSON(n)))
        guard let all = r["of"].count(2000), all > n, !piece.isEmpty || all == 1 else { throw Self.odd } // a file can have nothing in it
        try take(r, piece, all)
        (n, of, misses) = (n + 1, all, 0)
      } catch let e as LinkError where (e.unsure || ["offline", "slow"].contains(e.code)) && misses < 20 {
        misses += 1
        repeat { try await Task.sleep(for: .milliseconds(700)) } while !computer.live
      }
    }
  }

  private static let odd = LinkError(message: "Something in it didn't arrive as it was sent. Try again.")

  private func piece(of one: String, _ which: JSON) async throws -> (r: JSON, data: Data) {
    let way = computer
    return try await way.gate.pass {
      try Task.checkCancellation()
      let r = try await way.link.request("GET", "/api/sessions/\(id)/picture", which.with("id", .text(one)), timeout: .seconds(30))
      return (r, Data(r["data"].text.flatMap(Bytes.init(b64u:)) ?? []))
    }
  }
}

/// Lets one through at a time, in the order in which they came.
@MainActor
final class Gate {
  private var isTaken = false
  private var waiting: [CheckedContinuation<Void, Never>] = []

  func pass<T>(_ work: () async throws -> T) async rethrows -> T {
    if isTaken { await withCheckedContinuation { waiting.append($0) } } else { isTaken = true }
    defer { if waiting.isEmpty { isTaken = false } else { waiting.removeFirst().resume() } }
    return try await work()
  }
}

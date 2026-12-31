import Foundation

/// What either end at the door has around it. Times are in milliseconds, those of a clock since 1970.
@MainActor
package struct DoorOutside {
  /// The account service, as it is called in the address that the app was built with: `account.example.org`, and `:8443` after it for another port.
  package var host: String
  /// Whose account this is, for the person.
  package var account: String?
  /// One request to it, by whoever is signed in here.
  package var ask: (_ path: String, _ said: JSON) async throws -> JSON
  /// What has to outlast the app, and whether it could be written down.
  package var kept: () -> JSON
  package var keep: (JSON) -> Bool
  /// By a clock that goes on while the app sleeps.
  package var now: () -> Int
  package var sleep: (Int) async -> Void
  package var random: (Int) -> Bytes

  package init(
    host: String, account: String?, ask: @escaping (_ path: String, _ said: JSON) async throws -> JSON, kept: @escaping () -> JSON, keep: @escaping (JSON) -> Bool,
    now: @escaping () -> Int, sleep: @escaping (Int) async -> Void, random: @escaping (Int) -> Bytes
  ) {
    (self.host, self.account, self.ask, self.kept, self.keep, self.now, self.sleep, self.random) = (host, account, ask, kept, keep, now, sleep, random)
  }

  /// Why nobody is let in, in words. `end`: the "phone", or the "device" that its number was typed on.
  func no(_ end: String, _ code: String, _ guest: DoorGuest?, _ about: JSON) -> LinkError {
    guest.map { Words.atGuestDoor(end, code, $0, account: account, about) } ?? Words.atDoor(end, code, account: account, about)
  }
}

/// How one end at the door gets its requests to the account service: each until there is an answer. A text says how many came before it, so whoever
/// repeats a request says nothing twice.
@MainActor
final class DoorPost {
  let outside: DoorOutside
  /// Nobody can be reached there right now, and why, or nil once somebody can.
  var onTrouble: (LinkError?) -> Void = { _ in }

  private var callOff: () -> Void = {}
  private var isCalledOff = false
  private var dull = 0 // answers in a row that came before their time, and had nothing in them

  init(_ outside: DoorOutside) { self.outside = outside }

  /// For how many seconds the service may hold a request until there is something new: up to then, and 25 at most.
  func wait(until then: Int) -> Int { min(max((then - outside.now() + 999) / 1000, 0), 25) }

  /// Whatever is waited for isn't any more. A request goes out again at once, as it is by then: what was on its way may have been lost while the app
  /// slept, or there is more to say.
  func hurry() {
    isCalledOff = true
    callOff()
  }

  /// `end`: for how long it is tried. There is one more after that if the last one went out before, because the app can have slept in between. Nil:
  /// for as long as somebody wants it. `said`: asked anew each time.
  func ask(_ path: String, until end: Int? = nil, _ said: () throws -> JSON) async throws -> JSON {
    var failed = 0, crowded = 0
    while true {
      let begun = outside.now(), body = try said(), why: LinkError
      do {
        guard let answer = try await hold({ [outside] in try await outside.ask(path, body) }) else { continue }
        onTrouble(nil)
        return answer
      } catch let e as LinkError { why = e }
      let isCrowded = why.code == "often"
      guard isCrowded || Self.passing.contains(why.code) else { throw why }
      if isCrowded { crowded += 1 } else { failed += 1 }
      if crowded > 4 { throw why }
      if let end, begun >= end { throw why }
      onTrouble(why)
      try await pause(isCrowded ? 12000 : Self.pause(after: failed))
    }
  }

  /// No answer, or one that says nothing about this request.
  static let passing: Set = ["", "network", "later"]

  /// For that long, or until it is called off.
  func pause(_ ms: Int) async throws {
    if ms > 0 { _ = try await hold { [outside] in await outside.sleep(ms) } }
  }

  /// Between two requests. `isNews`: the answer had something in it that this end hadn't heard. `isEarly`: it came before its time. A service that is out
  /// of its mind could go on like that for ever. `then`: when there is something else to do.
  func rest(isNews: Bool, isEarly: Bool, until then: Int) async throws {
    dull = isNews || !isEarly ? 0 : dull + 1
    if dull > 0 { try await pause(min(Self.pause(after: dull), then - outside.now())) }
  }

  private static func pause(after times: Int) -> Int { times > 4 ? 10000 : [1000, 2000, 4000, 8000][times - 1] }

  /// Nil if it was called off.
  private func hold<T: Sendable>(_ work: @escaping @MainActor () async throws -> T) async throws -> T? {
    let task = Task { try await work() }
    (isCalledOff, callOff) = (false, { task.cancel() })
    defer { callOff = {} }
    let came = await withTaskCancellationHandler { await task.result } onCancel: { task.cancel() }
    try Task.checkCancellation()
    return isCalledOff ? try? came.get() : try came.get()
  }
}

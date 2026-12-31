import Foundation

/// Pairing through a relay. The code on the computer's screen lets this phone knock; then the two work out the same number, the
/// phone shows it, and the person types it on the computer. docs/cloud/protocol.md has the steps, lib/cloud/pairing.mjs the
/// computer's side.
@MainActor
package struct CloudPairing {
  /// The keys that this phone pairs with. A phone that was closed while it waited for its number to be typed comes back with the
  /// same ones, or the computer would take it for another phone.
  package struct Half: Sendable {
    package let key: Bytes
    package let route: Bytes
    package init(key: Bytes = .random(32), route: Bytes = .random(32)) { (self.key, self.route) = (key, route) }
  }

  private static let again = 5 // how often a dropped pairing goes on by itself. Each time is one more chance in a million for someone in between

  private let code: PairCode
  private let relay: RelayAddress
  private let name: String
  private let me: Half

  package init(_ code: PairCode, relay: RelayAddress, name: String, as me: Half) { (self.code, self.relay, self.name, self.me) = (code, relay, name, me) }

  /// Where the relay is that belongs to a code. The code names the app's address, and the app that lives there says which relay it was
  /// built for. A wrong answer opens nothing: both ends mix the relay's name into their handshake.
  package static func relay(for code: PairCode) async throws -> RelayAddress {
    let session = URLSession(configuration: .ephemeral)
    defer { session.finishTasksAndInvalidate() }
    let unreachable = LinkError(message: "Couldn't reach \(URL(string: code.origin)?.host() ?? "the address in this code"). Check this phone's internet connection.", code: "network")
    guard let url = URL(string: "\(code.origin)/release.json"), url.scheme == "https" || ["127.0.0.1", "localhost"].contains(url.host()) else {
      throw LinkError(message: "That code is for an address this app can't use.", code: "version")
    }
    guard let (status, data) = try? await within(.seconds(15), { try await Incoming.whole(URLRequest(url: url), in: session, most: Incoming.refusal) }) else { throw unreachable }
    guard status == 200, let about = try? JSON(Bytes(data)), let relay = about["relay"].text.flatMap(RelayAddress.init) else {
      throw LinkError(message: "The address in this code doesn't say which relay it belongs to. Update slash-rc on whatever runs it.", code: "version")
    }
    return relay
  }

  /// `onNumber`: show the number, which the person types on the computer. A connection that drops on the way is made again with the
  /// same keys, and gives a new number, a few times; meanwhile there is none. `keep` puts the new keys away, before the computer
  /// hears that this phone has them.
  package func pair<Kept>(onNumber: (_ number: String?, _ computer: String) -> Void, keep: (_ keys: CloudKeys, _ computer: String) throws -> Kept) async throws -> Kept {
    var reached = ""
    for left in (0...Self.again).reversed() {
      do {
        return try await once(keep) { number, computer in
          reached = computer
          onNumber(number, computer)
        }
      } catch {
        let error = LinkError(relay: error)
        guard !reached.isEmpty, left > 0, ["network", "restart", "busy", "away"].contains(error.code), !Task.isCancelled else { throw error }
        onNumber(nil, reached)
        try await Task.sleep(for: .seconds(.random(in: 1...2)))
      }
    }
    fatalError("the last one returned or threw")
  }

  private func once<Kept>(_ keep: (CloudKeys, String) throws -> Kept, onNumber: (String, String) -> Void) async throws -> Kept {
    let line = RelayLine(relay, origin: code.origin)
    defer { line.close() }
    return try await withTaskCancellationHandler {
      try await talk(line, keep, onNumber)
    } onCancel: {
      Task { @MainActor in line.close() }
    }
  }

  private func talk<Kept>(_ line: RelayLine, _ keep: (CloudKeys, String) throws -> Kept, _ onNumber: (String, String) -> Void) async throws -> Kept {
    do {
      try await line.join(as: "pair", room: code.room, key: RouteKey(seed: code.route))
    } catch let e as RelayError where e.code == 4404 {
      // A used or old code looks the same as a computer that is offline.
      throw LinkError(message: "Your computer isn't waiting for this code: it was used or has expired, or the computer is asleep or offline. Type /slash-rc cloud pair there for a new one.", code: "away")
    }
    let hello: JSON = ["name": .text(name), "ua": .text(userAgent), "route": .text(try RouteKey(seed: me.route).open.b64u)]
    var (channel, about, peer) = try await line.dial(.pairing, .init(relay: relay.host, room: code.room), mine: Noise.KeyPair(secret: me.key), psk: code.psk, hello: hello)
    func say(_ m: JSON) throws { for frame in try channel.pack(m) { line.send(frame) } }
    func next() async throws -> JSON {
      while true {
        guard let m = try await channel.take(line.next()).map(Channel.message) else { continue }
        if m["k"].text == "refused" { throw LinkError(message: Self.turned[m["why"].text ?? ""] ?? "The computer turned this phone away. Type /slash-rc cloud pair there for a new code.", code: "refused", data: m) }
        if m["k"].text != "ping" { return m }
      }
    }
    let commit = try await next()
    guard PairCode.owns(commit["room"], room: code.room, hash: channel.hash) else {
      throw LinkError(message: "Something other than your computer answered this code, so it can't be used. Get a new one on your computer, and tell whoever runs the relay.", code: "tampered")
    }
    let mine = Bytes.random(32)
    try say(["k": "nonce", "n": .text(mine.b64u)])
    let reveal = try await next()
    guard let theirs = Bytes(key: reveal["n"].text), PairCode.commitment(theirs) == commit["c"].text else {
      throw LinkError(message: "Something between this phone and your computer changed what they said to each other, so this code can't be used. Get a new one, and tell whoever runs the relay.", code: "tampered")
    }
    let computer = (about["name"].text ?? "your computer").brief
    onNumber(PairCode.digits(hash: channel.hash, phone: mine, computer: theirs), computer)
    let done = try await next() // once the person has typed it
    guard done["k"].text == "paired", let id = done["device"]["id"].text, let psk = Bytes(key: done["psk"].text) else {
      throw LinkError(message: "The computer's answer didn't check out. Get a new code there.", code: "answer")
    }
    let kept = try keep(CloudKeys(relay: relay.url.absoluteString, origin: code.origin, room: code.room, id: id, key: me.key, route: me.route, peer: peer, psk: psk), computer)
    try say(["k": "stored"])
    return kept
  }

  /// Why the computer turned a phone away, and what to do.
  private static let turned = [
    "used": "Another phone has already used that code. If that wasn't one of yours, don't type its number. Type /slash-rc cloud pair on your computer for a new code.",
    "tries": "The number typed on the computer was wrong three times, so that code is cancelled. Type /slash-rc cloud pair there for a new one.",
    "expired": "That code has expired. Codes last 10 minutes: type /slash-rc cloud pair on your computer for a new one.",
    "replaced": "A newer code was made on the computer. Scan that one.",
    "drops": "The connection was lost too many times while pairing. Type /slash-rc cloud pair on your computer for a new code.",
    "room": "Your computer couldn't write this pairing down. Its disk may be full. Make room there, then type /slash-rc cloud pair for a new code.",
  ]
}

extension LinkError {
  /// The same where the app got the code by a tap. Nobody has seen it, so there is none to scan or to type for.
  func untyped(_ computer: String) -> LinkError {
    var e = self
    switch code {
    case "away": e.message = "\(computer) couldn't be reached through slash-rc Cloud just now. Try again."
    case "refused":
      e.message = switch data["why"].text {
      case "replaced": "\(computer) was asked for another code at the same moment. Try again."
      case "room": "\(computer) couldn't write that down. Its disk may be full. Make room there, then try again."
      default: "\(computer) turned this iPhone away. Try again."
      }
    case "tampered": e.message = "Something between this iPhone and \(computer) changed what they said to each other, so nothing was turned on. Tell whoever runs the relay."
    case "answer": e.message = "\(computer)'s answer didn't check out. Try again."
    case "keys": e.message = "This iPhone couldn't keep its keys, so nothing was turned on. Unlock it, then try again."
    case "restart", "busy": e.message += " Try again in a few minutes."
    case "limit" where !message.contains("ry again"): e.message += " Try again in a few seconds."
    case "network" where !message.contains("internet"): e.message += " Try again."
    default: break // it says what to do
    }
    return e
  }
}

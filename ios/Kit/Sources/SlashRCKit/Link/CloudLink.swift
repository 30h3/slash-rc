import Foundation

/// The link through a relay: one WebSocket that carries only frames the relay can't read. docs/cloud/protocol.md describes it,
/// lib/cloud/ is the other end, web/link-cloud.js the other implementation.
final class CloudLink: Link {
  private let keys: CloudKeys
  private var line: RelayLine?
  private var channel: Channel?
  private var waiting: [Int: CheckedContinuation<JSON, any Error>] = [:]
  private var last = 0

  init(_ keys: CloudKeys) { self.keys = keys }

  override func connect() async throws {
    guard let relay = RelayAddress(keys.relay) else { throw LinkError(message: "This relay's address doesn't work here.", code: "version", wait: .seconds(60)) }
    let line = RelayLine(relay, origin: keys.origin)
    try await withTaskCancellationHandler {
      defer { line.close() }
      do {
        try await line.join(as: "phone", room: keys.room, key: RouteKey(seed: keys.route))
        let who = Channel.Between(relay: relay.host, room: keys.room, device: keys.id)
        (channel, _, _) = try await line.dial(.session, who, mine: Noise.KeyPair(secret: keys.key), theirs: keys.peer, psk: keys.psk)
      } catch { throw LinkError(relay: error) }
      self.line = line
      last = 0
      say(["k": "open", "app": .text(userAgent), "api": JSON(Self.api), "watch": follow(), "visible": .bool(shown)])
      while true {
        do {
          let frame = try await line.next()
          guard let data = try channel?.take(frame) else {
            heard()
            continue
          }
          let m = try await message(data)
          heard()
          try told(m)
        } catch let e as RelayError {
          if e.code == 1000 { return } // this side hung up
          throw LinkError(relay: e)
        } catch let e as LinkError { throw e } catch { return } // altered, out of order or malformed
      }
    } onCancel: {
      Task { @MainActor in line.close() }
    }
  }

  private func told(_ m: JSON) throws {
    switch m["k"].text {
    case "ping": say(["k": "pong"])
    case "res":
      guard let id = m["id"].int, let answer = waiting.removeValue(forKey: id) else { return }
      let status = m["s"].int ?? 0, body = m["b"]
      if (200..<300).contains(status) { return answer.resume(returning: body) }
      answer.resume(throwing: LinkError(message: body["error"].text ?? "The computer answered \(status).", code: body["code"].text ?? "", status: status, data: body))
    case "ev":
      let event = m["e"].text ?? "", data = m["d"]
      if event == "bye" { return lost(data["why"].text ?? "unpaired") }
      if event == "hello" {
        try checkVersion(data)
        connected()
      }
      onEvent(event, data)
    default: break // from a newer computer
    }
  }

  private func say(_ m: JSON) {
    for frame in (try? channel?.pack(m)) ?? [] { line?.send(frame) }
  }

  override package func request(_ method: String, _ path: String, _ body: JSON, timeout: Duration) async throws -> JSON {
    guard paired else { throw LinkError(message: "This phone isn't paired.", code: "unpaired") }
    guard live, line?.ended == nil else { throw LinkError(message: "This phone isn't connected to your computer.", code: "offline") }
    last += 1
    let id = last
    let late = Task {
      try await Task.sleep(for: timeout)
      waiting.removeValue(forKey: id)?.resume(throwing: LinkError(message: "No answer came back from your computer.", code: "network", unsure: true))
    }
    defer { late.cancel() }
    return try await withCheckedThrowingContinuation { answer in
      waiting[id] = answer
      say(["k": "req", "id": JSON(id), "m": .text(method), "p": .text(path), "b": body])
    }
  }

  /// Whatever was waiting for an answer may or may not have been carried out: only the computer can say.
  override func disconnected() {
    line?.close()
    (line, channel) = (nil, nil)
    for (_, answer) in waiting { answer.resume(throwing: LinkError(message: "The connection was lost before an answer came.", code: "network", unsure: true)) }
    waiting = [:]
  }
}

/// Read away from the main thread: a whole conversation can be megabytes.
@concurrent private func message(_ data: Bytes) async throws -> JSON { try Channel.message(data) }

extension RelayLine {
  /// This phone's end of the handshake. `about`: what the computer says of itself when pairing; `key`: the static key it proved to
  /// hold; `hello`: what the phone says then.
  func dial(_ kind: Channel.Kind, _ who: Channel.Between, mine: Noise.KeyPair, theirs: Bytes? = nil, psk: Bytes, hello: JSON = .null) async throws -> (Channel, about: JSON, key: Bytes) {
    var hs = try Noise.Handshake(kind.pattern, first: true, prologue: Channel.prologue(kind, who), mine: mine, theirs: theirs, psks: [psk])
    send([Channel.version, kind.rawValue] + (try hs.write()))
    let said = try await hs.read(next())
    if kind == .pairing { send(try hs.write(hello.bytes)) }
    return (Channel(hs), said.isEmpty ? .null : try Channel.message(said), hs.theirs ?? [])
  }
}

extension LinkError {
  /// What a closed relay connection means here, by its code. The relay gives one answer for a computer that isn't there and for one
  /// that doesn't know this phone.
  init(relay error: any Error) {
    if let e = error as? LinkError { self = e; return }
    let code = (error as? RelayError)?.code ?? 4400
    let (text, name, wait): (String, String, Double) = switch code {
    case 1001: ("The relay is restarting.", "restart", 5)
    case 1006: ("Couldn't reach slash-rc Cloud. Check this phone's internet connection.", "network", 0)
    case 1013: ("slash-rc Cloud is busy.", "busy", 15)
    case 4404: ("Your computer isn't connected. It has to be awake and online, with a session shared by /slash-rc cloud. If you removed this phone there, pair it again.", "away", 0)
    case 4409: ("slash-rc is connected with this phone's keys from somewhere else.", "elsewhere", 0)
    case 4429: ("This computer has used its share of the relay for now.", "limit", 60)
    case 4400...: ("This app and the relay don't understand each other. Update the app, or open it again.", "version", 30)
    default: ("The connection was lost.", "network", 0)
    }
    self.init(message: text, code: name, wait: .seconds(wait * .random(in: 0.5...1)))
  }
}

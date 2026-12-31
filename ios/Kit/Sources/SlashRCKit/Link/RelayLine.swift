import Foundation

/// Where a relay is: wss://, or ws:// to this same computer for tests.
package struct RelayAddress: Sendable, Equatable {
  package let url: URL
  /// The name that is signed and mixed into the handshake: with the port, if it isn't the usual one.
  package let host: String

  package init?(_ text: String) {
    guard let c = URLComponents(string: text), let name = c.host?.lowercased(), !name.isEmpty, let url = c.url else { return nil }
    guard c.scheme == "wss" || (c.scheme == "ws" && ["127.0.0.1", "localhost"].contains(name)) else { return nil }
    guard c.path == "/v1", c.user == nil, c.password == nil, c.query == nil, c.fragment == nil, isPort(text.firstMatch(of: /:([0-9]+)\/v1$/).map { String($0.1) }) else { return nil }
    let usual = c.scheme == "wss" ? 443 : 80
    (self.url, host) = (url, c.port.map { $0 == usual ? name : "\(name):\($0)" } ?? name)
  }
}

/// `code` is the WebSocket close code: see the table in docs/cloud/protocol.md. 1006 is a connection that couldn't be made, or was lost.
package struct RelayError: Error, Equatable {
  /// Which limit it was, if the code is 4429: the computer's amount for the day, or calls that came too often. A relay from before that doesn't say.
  package enum Limit: String, Sendable { case day, calls }

  package let code: Int
  package var limit: Limit?
}

/// One connection to a relay, signed in. Once the computer has picked up it carries only encrypted frames. web/relay.js is the other
/// implementation.
@MainActor
package final class RelayLine {
  static let longest = 65535 // of any message a relay passes on
  static let talk = 8192 // the longest one it has reason to send itself
  static let flat = 8 // brackets in one of those

  package let relay: RelayAddress
  private let session: URLSession
  private let socket: URLSessionWebSocketTask
  package private(set) var ended: Int?
  private var limit: RelayError.Limit?

  /// `origin`: where the app for this relay lives. A relay takes phones only from there.
  package init(_ relay: RelayAddress, origin: String) {
    self.relay = relay
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    session = URLSession(configuration: config)
    var request = URLRequest(url: relay.url)
    request.setValue("slash-rc.v1", forHTTPHeaderField: "Sec-WebSocket-Protocol")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    socket = session.webSocketTask(with: request)
    socket.maximumMessageSize = Self.longest
    socket.delegate = Straight()
    socket.resume()
  }

  /// Proves who is asking and waits until the computer has picked up. `role`: "phone", or "pair" with a code's key.
  package func join(as role: String, room: String, key: RouteKey) async throws {
    let late = Task { [weak self] in
      try await Task.sleep(for: .seconds(15))
      self?.end(1006)
    }
    defer { late.cancel() }
    let hello = try await said("hello")
    guard hello["v"].int == 1, let n = hello["n"].text, n.wholeMatch(of: /[A-Za-z0-9_\-]{16,64}/) != nil else { throw broken() }
    let signed = Bytes(["slash-rc relay v1", role, relay.host, room, n, ""].joined(separator: "\0").utf8)
    let auth: JSON = ["t": "auth", "as": .text(role), "room": .text(room), "key": .text(key.open.b64u), "sig": .text(try key.sign(signed))]
    socket.send(.string(String(decoding: auth.bytes, as: UTF8.self))) { _ in }
    _ = try await said("ok")
    _ = try await said("open")
  }

  /// The relay's own next word, which has to be this one.
  private func said(_ what: String) async throws -> JSON {
    guard case .string(let text) = try await receive(), text.utf16.count <= Self.talk, text.utf8.count(where: { $0 == UInt8(ascii: "[") || $0 == UInt8(ascii: "{") }) <= Self.flat, let m = try? JSON(Bytes(text.utf8)), m["t"].text == what else { throw broken() }
    return m
  }

  private func broken() -> RelayError {
    end(4400)
    return RelayError(code: 4400)
  }

  /// The next frame from the computer.
  package func next() async throws -> Bytes {
    guard case .data(let data) = try await receive() else { throw broken() }
    return Bytes(data)
  }

  private func receive() async throws -> URLSessionWebSocketTask.Message {
    if let ended { throw RelayError(code: ended, limit: limit) }
    do {
      let m = try await socket.receive()
      if let ended { throw RelayError(code: ended) }
      return m
    } catch {
      let code = socket.closeCode.rawValue
      if ended == nil, code == 4429 { limit = socket.closeReason.flatMap { .init(rawValue: String(decoding: $0, as: UTF8.self)) } }
      end(code == 0 ? 1006 : code)
      throw RelayError(code: ended ?? 1006, limit: limit)
    }
  }

  package func send(_ frame: Bytes) {
    if ended == nil { socket.send(.data(Data(frame))) { _ in } } // a failure ends the connection, which `receive` hears
  }

  /// Ends the connection. What was sent before still goes out.
  package func close() { end(1000) }

  private func end(_ code: Int) {
    guard ended == nil else { return }
    ended = code
    socket.cancel(with: .normalClosure, reason: nil)
    session.finishTasksAndInvalidate()
  }
}

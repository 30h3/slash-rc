import Foundation

/// The link over the home network, or the person's own VPN: sealed requests and a sealed event stream, straight to the
/// computer. lib/lan.mjs is the other end, web/link-lan.js the other implementation.
package final class HomeLink: Link {
  package var keys: HomeKeys
  private let session: URLSession
  package private(set) var stream = "" // the one that is open
  package var given = "" // the last one this phone gave up

  init(_ keys: HomeKeys) {
    self.keys = keys
    session = Self.session()
  }

  /// `waits`: for a way to the computer, which there may be only once the person has allowed this app to use the local network. A request
  /// that says yes or no to something never waits for one.
  static func session(waits: Bool = false) -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.waitsForConnectivity = waits
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.httpAdditionalHeaders = ["User-Agent": userAgent]
    return URLSession(configuration: config)
  }

  // MARK: Requests

  /// Every call is a POST of "<id>.<sealed>": the method it stands for, this phone's clock, a fresh request id and the body,
  /// sealed and bound to the path. The answer comes back sealed and bound to that request id.
  private struct Envelope {
    let id = randomId()
    var request: URLRequest

    init(_ keys: HomeKeys, _ method: String, _ path: String, _ body: JSON) throws {
      request = URLRequest(url: keys.base.appending(path: path))
      request.httpMethod = "POST"
      request.setValue("text/plain", forHTTPHeaderField: "Content-Type")
      let sealed = try Seal.close(["m": .text(method), "t": JSON(Int(Date.now.timeIntervalSince1970 * 1000)), "r": .text(id), "b": body], for: path, with: keys.key)
      request.httpBody = Data("\(keys.id).\(sealed)".utf8)
    }
  }

  static func post(_ keys: HomeKeys, _ method: String, _ path: String, _ body: JSON, timeout: Duration, in session: URLSession) async throws -> JSON {
    let envelope = try Envelope(keys, method, path, body)
    let data: Data, status: Int
    do {
      let (body, response) = try await within(timeout) { try await session.data(for: envelope.request) }
      (data, status) = (body, (response as? HTTPURLResponse)?.statusCode ?? 0)
    } catch { throw LinkError(message: "Couldn't reach your computer.", code: "network", unsure: true) }
    let good = (200..<300).contains(status)
    guard let answer = await opened([data], for: "r:\(envelope.id)", with: keys.key)[0] else {
      if good { throw LinkError(message: "The computer's answer didn't check out.", code: "answer", unsure: true) }
      throw refusal(data, status)
    }
    if !good { throw LinkError(message: answer["error"].text ?? "The computer answered \(status).", code: answer["code"].text ?? "", status: status, data: answer) }
    return answer
  }

  /// Refusals from before a request could be opened (not paired, too many tries, a clock that is off) come in the clear, so from whoever
  /// answers at that address. No more of their words show than one line of 200 characters, and none that can't be seen or are drawn over
  /// others.
  private static func refusal(_ data: Data, _ status: Int) -> LinkError {
    let said = (try? JSON(Bytes(data))) ?? .null
    let seen = (said["error"].text ?? "").unicodeScalars.filter { $0.properties.isWhitespace || ![.control, .format, .nonspacingMark, .enclosingMark].contains($0.properties.generalCategory) }
    let line = String(String.UnicodeScalarView(seen.prefix(200))).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return LinkError(message: line.isEmpty ? "The computer answered \(status)." : line, code: said["code"].text ?? (said["stale"].bool == true ? "clock" : ""), status: status)
  }

  override package func request(_ method: String, _ path: String, _ body: JSON, timeout: Duration) async throws -> JSON {
    guard paired else { throw LinkError(message: "This phone isn't paired.", code: "unpaired") }
    do {
      return try await Self.post(keys, method, path, stream.isEmpty ? body : body.with("stream", .text(stream)), timeout: timeout, in: session)
    } catch let e as LinkError {
      if e.code == "unpaired", e.data == .null { lost("unpaired", proven: false) }
      throw e
    }
  }

  // MARK: The event stream

  /// Why nothing answered at that address.
  private static func away(_ url: URL, _ code: String) async -> LinkError {
    if await isBlocked(url) { return LinkError(message: "This phone keeps slash-rc off the local network, and that is the way to your computer. Allow it in Settings, under Local Network.", code: "blocked") }
    return LinkError(message: "Couldn't reach your computer. Is it awake, and is this phone on the same Wi-Fi?", code: code)
  }

  /// Each event is sealed, bound to this stream and numbered. One that doesn't open, or comes out of order, ends the connection,
  /// and the next one goes on from what was applied.
  override func connect() async throws {
    let envelope = try Envelope(keys, "GET", "/api/stream", ["watch": follow(), "visible": .bool(shown), "instead": given.isEmpty ? nil : .text(given)])
    var status = 0, buffer = Data(), looked = 0, count = 0 // up to `looked` no event ends
    do {
      for try await part in Incoming.parts(of: envelope.request, in: session) {
        switch part {
        case .head(let code): status = code
        case .body(let data): buffer += data
        }
        guard status == 200 else { continue }
        heard()
        var blobs: [Data] = []
        while let end = buffer.range(of: Data("\n\n".utf8), in: max(0, looked - 1)..<buffer.count) {
          let block = buffer[..<end.lowerBound]
          if block.starts(with: Data("data: ".utf8)) { blobs.append(block.dropFirst(6)) } // or it is a keepalive
          (buffer, looked) = (Data(buffer[end.upperBound...]), 0)
        }
        looked = buffer.count
        // What the computer sent together shows together.
        for m in await opened(blobs, for: "s:\(envelope.id)", with: keys.key) {
          guard let m, m["n"].int == count + 1, !Task.isCancelled else { return }
          count += 1
          guard try told(m["e"].text ?? "", m["d"]) else { return }
        }
      }
    } catch let e as LinkError { throw e } catch { /* it broke off */ }
    if status == 200 { return }
    if status == 0 { throw await Self.away(keys.base, "network") }
    var error = Self.refusal(buffer, status)
    if error.code == "unpaired" { return lost("unpaired", proven: false) }
    error.wait = .seconds(5)
    throw error
  }

  /// Whether to go on.
  private func told(_ event: String, _ data: JSON) throws -> Bool {
    if event == "bye" {
      lost(data["why"].text ?? "unpaired")
      return false
    }
    if event == "hello" {
      try checkVersion(data)
      stream = data["stream"].text ?? ""
      connected()
    }
    onEvent(event, data)
    return true
  }

  /// The next connection names the one that this phone has given up. What is still on its way with that then comes too late, and the
  /// app may say that it didn't arrive.
  override func disconnected() {
    if !stream.isEmpty { given = stream }
    stream = ""
  }

  // MARK: Pairing

  /// Pairs with the code from a link on the computer's screen. The answer, sealed under the code's key, brings this phone's own.
  static func pair(_ code: HomeKeys, name: String) async throws -> HomeKeys {
    let session = session(waits: true)
    defer { session.finishTasksAndInvalidate() }
    let answer: JSON
    do {
      answer = try await post(code, "POST", "/api/pair", ["name": .text(name)], timeout: .seconds(15), in: session)
    } catch let e as LinkError {
      if e.unsure { throw await away(code.base, "offline") }
      throw e
    }
    guard let id = answer["id"].text, let key = Bytes(key: answer["key"].text) else {
      throw LinkError(message: "The computer's answer didn't check out. Type /slash-rc pair on your computer for a new code.", code: "answer")
    }
    return HomeKeys(base: code.base, id: id, key: key)
  }
}

/// Opened and read away from the main thread: a whole conversation can be megabytes.
@concurrent private func opened(_ blobs: [Data], for label: String, with key: Bytes) async -> [JSON?] {
  blobs.map { Seal.open(String(decoding: $0, as: UTF8.self), for: label, with: key) }
}

/// An answer as it comes in, for one that has no end.
private final class Incoming: NSObject, URLSessionDataDelegate {
  enum Part { case head(Int), body(Data) }

  private let out: AsyncThrowingStream<Part, any Error>.Continuation

  private init(_ out: AsyncThrowingStream<Part, any Error>.Continuation) { self.out = out }

  static func parts(of request: URLRequest, in session: URLSession) -> AsyncThrowingStream<Part, any Error> {
    AsyncThrowingStream { out in
      let task = session.dataTask(with: request)
      task.delegate = Incoming(out)
      out.onTermination = { _ in task.cancel() }
      task.resume()
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse) async -> URLSession.ResponseDisposition {
    out.yield(.head((response as? HTTPURLResponse)?.statusCode ?? 0))
    return .allow
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { out.yield(.body(data)) }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) { out.finish(throwing: error) }
}

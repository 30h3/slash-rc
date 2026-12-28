import Foundation

/// The link over the home network, or the person's own VPN: sealed requests and a sealed event stream, straight to the
/// computer. lib/lan.mjs is the other end, web/link-lan.js the other implementation.
package final class HomeLink: Link {
  package var keys: HomeKeys
  private let session: URLSession
  package private(set) var stream = "" // the one that is open
  package var given = "" // the last one this phone gave up
  private var underway: [String: Task<Answer, any Error>] = [:] // what was asked about sessions, and isn't answered yet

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

  /// What comes back: opened, if the computer has sealed it, or what somebody said in the clear.
  private typealias Answer = (status: Int, sealed: JSON?, clear: Data)

  private static func ask(_ keys: HomeKeys, _ method: String, _ path: String, _ body: JSON, timeout: Duration, in session: URLSession) async throws -> Answer {
    let envelope = try Envelope(keys, method, path, body)
    do {
      let (status, data) = try await within(timeout) { try await Incoming.whole(envelope.request, in: session) }
      return (status, await opened([data], for: "r:\(envelope.id)", with: keys.key)[0], data)
    } catch { throw LinkError(message: "Couldn't reach your computer.", code: "network", unsure: true) }
  }

  /// What came in the clear, as it has to where the computer couldn't open the request: this phone isn't paired, a code is spent, a clock is
  /// off. Anybody at that address can say it, so no more of it shows than one line, and only these codes count. `codes`: nil for a pairing
  /// code, to which there is no other answer if it isn't taken.
  private static func refusal(_ data: Data, _ status: Int, goesBy codes: Set<String>?) -> LinkError {
    if (200..<300).contains(status) { return LinkError(message: "The computer's answer didn't check out.", code: "answer", unsure: true) }
    let said = (try? JSON(Bytes(data))) ?? .null, line = said["error"].text?.line(200) ?? "", code = said["code"].text ?? (said["stale"].bool == true ? "clock" : "")
    return LinkError(message: line.isEmpty ? "The computer answered \(status)." : line, code: codes?.contains(code) == false ? "" : code, status: status, unsure: codes != nil)
  }

  override package func request(_ method: String, _ path: String, _ body: JSON, timeout: Duration) async throws -> JSON {
    guard paired else { throw LinkError(message: "This phone isn't paired.", code: "unpaired") }
    let (keys, session) = (keys, session), body = stream.isEmpty ? body : body.with("stream", .text(stream)), id = randomId()
    let answer = Task {
      try Task.checkCancellation() // or it would still go out
      return try await Self.ask(keys, method, path, body, timeout: timeout, in: session)
    }
    if path.hasPrefix("/api/sessions/") || path.hasPrefix("/api/pending/") { underway[id] = answer }
    defer { underway[id] = nil }
    let (status, sealed, clear): Answer
    do {
      (status, sealed, clear) = try await withTaskCancellationHandler { try await answer.value } onCancel: { answer.cancel() }
    } catch { throw answer.isCancelled ? LinkError.lost : error }
    guard let sealed else { throw Self.refusal(clear, status, goesBy: ["unpaired"]) } // what is so the next connection finds out
    return try LinkError.check(sealed, status)
  }

  override func abandon() { underway.values.forEach { $0.cancel() } }

  // MARK: The event stream

  /// Why nothing answered at that address.
  private static func away(_ url: URL, _ code: String) async -> LinkError {
    if await isBlocked(url) { return LinkError(message: "This phone keeps slash-rc off the local network, and that is the way to your computer. Allow it in Settings, under Local Network.", code: "blocked") }
    return LinkError(message: "Couldn't reach your computer. Is it awake, and is this phone on the same Wi-Fi?", code: code)
  }

  /// Each event is sealed, bound to this stream and numbered. One that doesn't open, comes out of order or has no end ends the connection, and
  /// the next one goes on from what was applied.
  override func connect() async throws {
    let envelope = try Envelope(keys, "GET", "/api/stream", ["watch": follow(), "visible": .bool(shown), "instead": given.isEmpty ? nil : .text(given)])
    var status = 0, refused = Data(), count = 0
    do {
      parts: for try await part in Incoming.parts(of: envelope.request, in: session, isStream: true) {
        switch part {
        case .head(let code): status = code
        case .body(let data):
          refused += data
          if refused.count > Incoming.refusal { break parts }
        case .events(let blobs):
          heard()
          // What the computer sent together shows together.
          for m in await opened(blobs, for: "s:\(envelope.id)", with: keys.key) {
            guard let m, m["n"].int == count + 1, !Task.isCancelled else { return }
            count += 1
            guard try told(m["e"].text ?? "", m["d"]) else { return }
          }
        }
      }
    } catch let e as LinkError { throw e } catch { /* it broke off */ }
    if status == 200 { return }
    if status == 0 { throw await Self.away(keys.base, "network") }
    var error = Self.refusal(refused, status, goesBy: ["unpaired", "throttled"])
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
    guard let (status, sealed, clear) = try? await ask(code, "POST", "/api/pair", ["name": .text(name), "app": "ios"], timeout: .seconds(15), in: session) else {
      var away = await away(code.base, "offline")
      if away.code == "offline" { away.message += " \(Words.elsewhere)" }
      throw away
    }
    guard let sealed else { throw refusal(clear, status, goesBy: nil) }
    let answer = try LinkError.check(sealed, status)
    guard let id = answer["id"].text, let key = Bytes(key: answer["key"].text) else {
      throw LinkError(message: "The computer's answer didn't check out. Type /slash-rc pair on your computer for a new code.", code: "answer")
    }
    return HomeKeys(base: code.base, id: id, key: key)
  }
}

/// Opened and read away from the main thread: a whole conversation can be megabytes. It ends at the first that doesn't open.
@concurrent private func opened(_ blobs: [Data], for label: String, with key: Bytes) async -> [JSON?] {
  var all: [JSON?] = []
  for blob in blobs {
    all.append(Seal.open(String(decoding: blob, as: UTF8.self), for: label, with: key))
    if all.last! == nil { break }
  }
  return all
}

/// What is asked goes to that one address, and never on to another one that whoever answers there names.
class Straight: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}

/// An answer as it comes in. Before it is opened it can be from anybody, and without an end.
final class Incoming: Straight, URLSessionDataDelegate, @unchecked Sendable {
  enum Part { case head(Int), body(Data), events([Data]) }

  static let most = 16 << 20 // bytes of an answer, or of an event, that isn't whole yet: far more than a computer has to say at once
  static let refusal = 64 << 10 // of what isn't an answer at all

  private let out: AsyncThrowingStream<Part, any Error>.Continuation
  private var events: Events? // of a stream. Only the session's own queue uses it

  private init(_ out: AsyncThrowingStream<Part, any Error>.Continuation, _ events: Events?) { (self.out, self.events) = (out, events) }

  static func parts(of request: URLRequest, in session: URLSession, isStream: Bool = false) -> AsyncThrowingStream<Part, any Error> {
    AsyncThrowingStream { out in
      let task = session.dataTask(with: request)
      task.delegate = Incoming(out, isStream ? Events() : nil)
      out.onTermination = { _ in task.cancel() }
      task.resume()
    }
  }

  /// All of one that has an end.
  static func whole(_ request: URLRequest, in session: URLSession, most: Int = most) async throws -> (status: Int, data: Data) {
    var status = 0, data = Data()
    for try await part in parts(of: request, in: session) {
      if case .head(let code) = part { status = code } else if case .body(let more) = part { data += more }
      if data.count > most { throw URLError(.dataLengthExceedsMaximum) }
    }
    try Task.checkCancellation()
    return (status, data)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse) async -> URLSession.ResponseDisposition {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status != 200 { events = nil }
    out.yield(.head(status))
    return .allow
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard events != nil else { return _ = out.yield(.body(data)) }
    if let whole = events!.take(data) { out.yield(.events(whole)) } else { out.finish() }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) { out.finish(throwing: error) }
}

/// Takes an event stream apart as it comes in.
struct Events {
  private var rest = Data(), looked = 0 // up to there no event ends

  /// What the events say that are whole now, or nil if one goes on and on. A blank line ends each, and what else there is keeps the
  /// connection alive.
  mutating func take(_ more: Data) -> [Data]? {
    rest += more
    var out: [Data] = [], from = 0
    while let end = rest.range(of: Data("\n\n".utf8), in: max(from, looked - 1)..<rest.count) {
      let event = rest[from..<end.lowerBound]
      if event.starts(with: Data("data: ".utf8)) { out.append(event.dropFirst(6)) }
      (from, looked) = (end.upperBound, end.upperBound)
    }
    rest = Data(rest[from...])
    looked = rest.count
    return looked <= Incoming.most ? out : nil
  }
}

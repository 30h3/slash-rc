import Foundation
import Network

/// What the computer writes down about this phone, next to the name the person gave it.
let userAgent = {
  let v = ProcessInfo.processInfo.operatingSystemVersion
  #if os(iOS)
  let system = "iOS"
  #else
  let system = "macOS"
  #endif
  return "slash-rc (\(system) \(v.majorVersion).\(v.minorVersion))"
}()

/// Waits that long. False if that was called off, also just when the time was up already and nobody had come to it: `Task.sleep` alone says
/// nothing of that, and what was called off would still be done.
@MainActor public func elapsed(_ time: Duration) async -> Bool { (try? await Task.sleep(for: time)) != nil && !Task.isCancelled }

struct TimedOut: Error {}

/// The work's result, unless it takes longer than that; then it is cancelled.
func within<T: Sendable>(_ time: Duration, _ work: @escaping @Sendable () async throws -> T) async throws -> T {
  try await withThrowingTaskGroup(of: T.self) { group in
    group.addTask(operation: work)
    group.addTask {
      try await Task.sleep(for: time)
      throw TimedOut()
    }
    defer { group.cancelAll() }
    return try await group.next()!
  }
}

/// The address in a code: a computer and a port that there can be, and nothing in it that would make it look like another one.
func address(_ text: Substring) -> URL? {
  guard let m = text.wholeMatch(of: /https?:\/\/(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9_](?:[A-Za-z0-9._\-]*[A-Za-z0-9_])?)(?::([0-9]+))?/), isPort(m.1.map(String.init)) else { return nil }
  return URL(string: String(text))
}

/// Whether a computer can have that address on a home network, or on a private one such as Tailscale's. A name can be anybody's: only the
/// network knows.
func isNear(_ host: String) -> Bool {
  func isNear(_ b: Bytes) -> Bool {
    switch (b[0], b[1]) {
    case (10, _), (127, _), (172, 16...31), (192, 168), (169, 254), (100, 64...127): true
    default: false
    }
  }
  var four = in_addr(), six = in6_addr()
  if inet_aton(host, &four) == 1 { return isNear(withUnsafeBytes(of: four) { Bytes($0) }) } // in all the ways there are to write one
  guard inet_pton(AF_INET6, host.trimmingCharacters(in: ["[", "]"]), &six) == 1 else { return true }
  let b = withUnsafeBytes(of: six) { Bytes($0) }
  if b.starts(with: Bytes(repeating: 0, count: 10) + [0xff, 0xff]) { return isNear(Bytes(b[12...])) }
  return b == Bytes(repeating: 0, count: 15) + [1] || b[0] & 0xfe == 0xfc || (b[0] == 0xfe && b[1] & 0xc0 == 0x80)
}

/// Whether there can be such a port. None is the usual one.
func isPort(_ text: String?) -> Bool { text.map { (UInt16($0) ?? 0) > 0 } ?? true }

/// Whether the person, or the system, keeps this app off the local network. A request can't tell that from a computer that is away:
/// only a connection of this kind can.
func isBlocked(_ url: URL) async -> Bool {
  let port = UInt16(exactly: url.port ?? 80).flatMap(NWEndpoint.Port.init(rawValue:)) ?? .http
  let line = NWConnection(host: NWEndpoint.Host(url.host() ?? ""), port: port, using: .tcp)
  defer { line.cancel() }
  let states = AsyncStream<Bool?> { out in
    line.stateUpdateHandler = { state in
      switch state {
      case .waiting: out.yield(line.currentPath?.unsatisfiedReason == .localNetworkDenied)
      case .ready, .failed, .cancelled: out.yield(false)
      default: break
      }
    }
    line.start(queue: .main)
  }
  return await (try? within(.seconds(1)) { await states.first { _ in true } ?? false }) == true
}

extension Link {
  /// The web app at home comes from the computer itself, so the two always fit. This app doesn't.
  func checkVersion(_ hello: JSON) throws {
    guard hello["api"].int != Self.api else { return }
    throw LinkError(message: "slash-rc on your computer is too old, or too new, for this app. Update both, then restart slash-rc there.", code: "version", wait: .seconds(60))
  }
}

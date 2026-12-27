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

/// Whether the person, or the system, keeps this app off the local network. A request can't tell that from a computer that is away:
/// only a connection of this kind can.
func isBlocked(_ url: URL) async -> Bool {
  let line = NWConnection(host: NWEndpoint.Host(url.host() ?? ""), port: NWEndpoint.Port(rawValue: UInt16(url.port ?? 80)) ?? .http, using: .tcp)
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

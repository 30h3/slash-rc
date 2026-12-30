import Foundation
import Testing
@testable import SlashRCKit

@MainActor
@Suite("Requests at the door")
struct DoorPostTests {
  @Test("a service that is asked too much is left alone for twelve seconds, and after the fifth time for good")
  func often() async throws {
    var now = 0, asked: [Int] = [], busy = 4
    let post = DoorPost(DoorOutside(
      host: "account.example.org", account: nil,
      ask: { _, _ in
        asked.append(now)
        busy -= 1
        if busy >= 0 { throw LinkError(message: "", code: "often") }
        return ["ok": true]
      },
      kept: { .null }, keep: { _ in true }, now: { now }, sleep: { now += $0 }, random: { Bytes(repeating: 0, count: $0) }))
    #expect(try await post.ask("look", { [:] })["ok"].bool == true)
    #expect(asked == [0, 12000, 24000, 36000, 48000])
    busy = 9
    await #expect(throws: LinkError.self) { _ = try await post.ask("look", { [:] }) }
    #expect(asked.count == 10)
  }
}

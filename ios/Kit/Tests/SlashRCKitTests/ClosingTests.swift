import Testing
@testable import SlashRCKit

/// What this phone had written there and the conversation never showed. The computer is played here.
@Suite("a session closes") @MainActor final class ClosingTests {
  private let phone = Phone(name: "Phone", keys: MemoryKeys()), computer: Computer
  private let closed = "Session closed", not = "Your message wasn't delivered", perhaps = "Your message may not have been delivered"
  private var times = 0 // that it was shared

  init() {
    computer = phone.add("n", home)
    computer.link.onStatus(Link.Status(state: .live))
    share()
  }

  private func greet(_ sessions: JSON) { computer.link.onEvent("hello", ["computer": "studio", "device": ["id": "me"], "sessions": sessions]) }
  private func share() {
    times += 1
    list()
    computer.show("s")
  }
  /// `epoch`: of its record of the session. After a restart it begins another one.
  private func list(_ epoch: JSON = "e") { greet([["sid": "s", "epoch": epoch, "online": true, "state": "idle"]]) }

  /// The one with these words, since the session was shared last. A second time it is another one.
  private func id(_ words: String) -> String { "\(words)\(times)" }

  /// One as the computer has it. An older computer says no time in the end, and one from before that no state either.
  private func its(_ words: String, _ state: String? = nil, at: String? = nil, id: String? = nil) -> JSON {
    ["id": .text(id ?? self.id(words)), "text": .text(words), "state": JSON(state), "ts": JSON(at)]
  }

  /// What it shows beside the conversation, to a phone that looks at it.
  private func has(_ messages: JSON...) {
    let put = messages.enumerated().map { $1.with("kind", "msg").with("by", ["id": "me"]).with("o", JSON($0 + 1)).with("c", 1) }
    computer.link.onEvent("sync", ["sid": "s", "epoch": "e", "reset": true, "from": 0, "c": 1, "put": .list(put), "del": []])
  }

  /// One that is still here, or was on its way.
  private func keep(_ words: String, _ state: Message.State) { computer.rescue(Message(id: id(words), session: "s", epoch: "e", text: words, state: state)) }

  /// What is in the message box after that, and what the app has said. Then the session is shared again, and nobody has written anything.
  private func after(late: Bool = false, _ event: () -> Void) -> [String] {
    event()
    defer {
      phone.toasts.forEach(phone.dismiss)
      computer.drafts = [:]
      if !late { share() }
    }
    return [computer.drafts["s"]?.words ?? ""] + phone.toasts.map(\.title)
  }
  private func gone(_ left: JSON, _ maybe: JSON = .null, late: Bool = false) -> [String] {
    after(late: late) { computer.link.onEvent("gone", late ? ["sid": "s", "late": true, "left": left, "maybe": maybe] : ["sid": "s", "why": "turned off", "left": left, "maybe": maybe]) }
  }

  @Test("the computer says of each whether the tool can have it") func word() {
    for state in ["queued", "failed"] { #expect(gone([its("a", state)], []) == ["a", closed, not]) }
    for state in ["handed", "sent", "unknown", "read aloud"] { #expect(gone([], [its("a", state)]) == ["a", closed, perhaps]) }
    #expect(gone([its("a", "failed"), its("b", "queued")], []) == ["a\n\nb", closed, "2 messages weren't delivered"])
    #expect(gone([its("b", "queued")], [its("a", "sent")]) == ["a\n\nb", closed, "2 messages may not have been delivered"])
    #expect(gone([], []) == ["", closed])
  }

  @Test("one that it had and doesn't name was read, or will be, or its word on that comes later. One that it never had is still here") func unnamed() {
    has(its("a", "queued"), its("b", "handed"), its("c", "sent"), its("d", "failed"), its("e", "unknown"))
    keep("f", .accepted)
    #expect(gone([], []) == ["", closed])
    for (state, title) in [(Message.State.held, not), (.notsent, not), (.failed, not), (.sending, perhaps), (.unsure, perhaps), (.maybe, perhaps), (.unknown, perhaps)] {
      keep("a", state)
      #expect(gone([], []) == ["a", closed, title], "\(state)")
    }
  }

  @Test("they are in the box as they were on the screen, and those that this phone doesn't know any more come before them, by their time") func order() {
    has(its("a", "sent"), its("b", "queued"))
    keep("c", .notsent)
    #expect(gone([its("b", "queued", at: "2026-01-05T09:00:01.000Z")], [its("a", "unknown", at: "2026-01-05T09:00:02.000Z")]).first == "a\n\nb\n\nc")
    let x = its("x", "sent", at: "2026-01-05T09:00:01.000Z"), y = its("y", "failed", at: "2026-01-05T09:00:02.000Z"), z = its("z", "unknown", at: "2026-01-05T09:00:03.000Z")
    keep("c", .notsent)
    #expect(gone([y], [x, z]).first == "x\n\ny\n\nz\n\nc")
    #expect(gone([its("y", "queued")], [its("x", "sent"), its("z", "unknown")]).first == "x\n\nz\n\ny")
  }

  @Test("what became of one that was being handed over comes later: only that is said, and nothing closes once more") func late() {
    computer.link.onEvent("gone", ["sid": "s", "why": "turned off", "left": [], "maybe": []])
    #expect(phone.toasts.map(\.title) == [closed] && computer.conversation == nil)
    phone.toasts.forEach(phone.dismiss)
    #expect(gone([its("a", "failed")], [], late: true) == ["a", not])
    #expect(gone([its("c", "queued")], [its("b", "unknown")], late: true) == ["b\n\nc", "2 messages may not have been delivered"])
    share()
    keep("d", .notsent)
    #expect(gone([its("e", "failed")], [], late: true) == ["e", not])
    #expect(computer.conversation?.id == "s" && computer.sessions.count == 1 && computer.outbox.map(\.text) == ["d"])
  }

  @Test("one that is in the box again isn't put there twice, whatever the computer says of it later") func once() {
    has(its("a", "handed", id: "m1"), its("b", "failed", id: "m2"))
    #expect(after { greet([]) } == ["a\n\nb", closed, "2 messages may not have been delivered"]) // this phone was away
    #expect(gone([its("a", "failed", id: "m1")], [], late: true) == [""])
    #expect(gone([its("a", "failed", id: "m1"), its("c", "failed", id: "m3")], [], late: true) == ["c", not])
    has(its("a", "failed", id: "m1")) // shared again, and it shows how that one really went
    #expect(gone([its("a", "failed", id: "m1")], []) == ["", closed])
  }

  @Test("it was started again, and the session closes before this phone has looked at it anew: what it has forgotten goes by what this phone knew last") func restarted() {
    for (state, title) in [("queued", perhaps), ("handed", perhaps), ("sent", perhaps), ("unknown", perhaps), ("failed", not)] {
      has(its("a", state))
      list("e2")
      #expect(gone([], []) == ["a", closed, title], "\(state)")
    }
    keep("a", .accepted)
    list("e2")
    #expect(gone([], []) == ["a", closed, perhaps])
    // What waited there still does.
    has(its("a", "sent"), its("b", "queued"))
    list("e2")
    #expect(gone([its("b", "queued")], []) == ["a\n\nb", closed, "2 messages may not have been delivered"])
  }

  @Test("an older computer names only some of them, and says how far those got, or it named only what waited. The others go by what this phone knew last") func older() {
    #expect(gone([its("a"), its("b")]) == ["a\n\nb", closed, "2 messages weren't delivered"])
    #expect(gone([its("a", "queued"), its("b", "failed")]) == ["a\n\nb", closed, "2 messages weren't delivered"])
    for state in ["handed", "sent", "unknown"] { #expect(gone([its("a", state)]) == ["a", closed, perhaps]) }
    for (state, title) in [("queued", perhaps), ("handed", perhaps), ("sent", perhaps), ("unknown", perhaps), ("failed", not)] {
      has(its("a", state))
      #expect(gone([]) == ["a", closed, title], "\(state)")
      has(its("a", state)) // nobody has told this phone, which was away
      #expect(after { greet([]) } == ["a", closed, title], "\(state)")
    }
    has(its("a", "failed"), its("b", "queued"))
    #expect(gone([its("b")]) == ["a\n\nb", closed, "2 messages weren't delivered"])
  }
}

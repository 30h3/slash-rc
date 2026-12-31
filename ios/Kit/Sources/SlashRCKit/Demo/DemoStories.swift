import Foundation

// What happens in the demo. All of it is made up, the tool too: no name in here belongs to anybody.
extension DemoSession {
  /// By the id, the app knows what is what in a request (web/plain.js). Nobody gets to see it.
  static let tool: JSON = ["id": "claude", "app": "Example tool", "who": "Example", "command": "/slash-rc"]

  static func all() -> [DemoSession] { [checkout(), notes(), photos(), release(), login()] }

  /// What somebody else shares with this phone: it only watches there.
  static func shared(by owner: String) -> [DemoSession] {
    let s = DemoSession("trip", "Plan the summer trip", in: "", ago: 2, past: [
      typed("Which of the three towns has the shortest way to the sea?"),
      done("Read", "Read trip/towns.md", "trip/towns.md", "3 towns"),
      said("The second one: ten minutes on foot. The other two need a bus."),
      ["kind": "turn", "ms": 21_000],
    ])
    s.owner = owner
    return [s]
  }

  static func menu(_ model: String) -> JSON {
    func command(_ name: String, _ from: String = "claude", what: String = "", warn: String? = nil) -> JSON { ["name": .text(name), "what": .text(what), "from": .text(from), "warn": JSON(warn)] }
    return ["ok": true, "model": .text("claude-\(model)-5"), "models": ["opus", "sonnet", "haiku"], "commands": [
      command("compact", what: "Shorten the conversation so far"), command("context", what: "See how full the memory is"),
      command("clear", what: "Start over with an empty conversation", warn: "This empties the conversation, and you go on in a new one. Guests don’t see that until you share it with them."),
      command("exit", what: "End the tool on the computer", warn: "This ends the tool on your computer. You can’t start it again from here."),
      command("release", "user", what: "Test the shop and put it online"),
    ]]
  }

  private static func typed(_ text: String) -> JSON { ["kind": "user", "via": "terminal", "text": .text(text)] }
  private static func said(_ text: String) -> JSON { ["kind": "assistant", "text": .text(text)] }
  private static func thought(_ text: String) -> JSON { ["kind": "assistant", "thought": true, "text": .text(text)] }
  private static func done(_ name: String, _ does: String, _ summary: String, _ output: String) -> JSON {
    ["kind": "tool", "name": .text(name), "does": .text(does), "summary": .text(summary), "state": "done", "out": .text(output)]
  }

  /// To what somebody writes.
  func answer(_ text: String) async throws {
    let first = "Got it. This is a demo, so nothing happens now. In a session of your own, what you write here reaches the tool on your computer as if you had typed it there, and it gets to work."
    let again = "Still the demo: nobody works on this. To try it for real, leave the demo and pair this phone with your computer."
    try await say(records.contains { $0["text"].text == first } ? again : first)
  }

  // MARK: Two permissions: a command, and a change to a file

  private static func checkout() -> DemoSession {
    DemoSession("checkout", "Put the new checkout online", in: "~/shop", ago: 6, past: [
      typed("The new checkout is ready. Test it and put it online."),
      said("I'll run the tests first."),
      done("Bash", "Run the tests", "make test", "142 tests passed in 8 seconds"),
      said("All 142 tests pass. I need your permission for the next step, because it changes what your customers see."),
    ]) { s in
      let command = "./deploy.sh production --keep-old-version"
      try await s.run("Bash", "Put the checkout online", command, ["command": .text(command), "description": "Put the checkout online"], rule: "./deploy.sh production *", takes: 4, "Copied 214 files\nChecked 12 pages\nOnline")
      try await s.say("The new checkout is online. The start page still says that it's coming soon, so I'd like to change that text.")
      try await s.run("Edit", "Edit pages/start.html", "pages/start.html", ["file_path": "~/shop/pages/start.html", "old_string": .text(old), "new_string": .text(new)], rule: "Edit pages/*", takes: 1, "Changed 1 file")
      try await s.say("Done. The checkout is online, and the start page says so.")
    }
  }

  private static let old = """
    <h2>A faster checkout is coming soon</h2>
    <p>We are working on it.</p>
    <a href="/cart">Go to your cart</a>
    """
  private static let new = """
    <h2>Checkout is faster now</h2>
    <p>Two steps, on your phone too.</p>
    <ul>
      <li>Your address is filled in for you</li>
      <li>You see the whole price from the start</li>
      <li>You can go back without losing anything</li>
    </ul>
    <a href="/cart">Go to your cart</a>
    """

  // MARK: Two questions

  private static func notes() -> DemoSession {
    let places: [JSON] = [
      ["label": "In plain files", "description": "Easy to read, copy and back up"], ["label": "In a database", "description": "Faster to search once there are thousands"],
    ]
    let parts: [JSON] = [
      ["label": "Search", "description": "Finds words in every note"], ["label": "Tags", "description": "Keeps notes on one subject together"], ["label": "Reminders", "description": "Brings a note back on a certain day"],
    ]
    let first = "Where should the notes be kept?"
    let input: JSON = ["questions": [
      ["question": .text(first), "header": "Storage", "options": .list(places)], ["question": "What should it have from the start?", "header": "Features", "options": .list(parts), "multiSelect": true],
    ]]
    /// What was chosen, in words. Somebody at the computer takes the first of each.
    func words(_ choice: JSON, _ options: [JSON]) -> String {
      let picked = choice["picked"].list.compactMap { $0.int.flatMap { options[$0]["label"].text?.lowercased() } }, other = choice["other"].text ?? ""
      let own = (other.isEmpty ? [] : ["“\(other)”"]) + (choice["pictures"].list.isEmpty ? [] : ["what you show me"])
      let all = choice.isNull ? [options[0]["label"].text!.lowercased()] : picked + own
      return all.count < 2 ? all.joined() : "\(all.dropLast().joined(separator: ", ")) and \(all.last!)"
    }
    return DemoSession("notes", "Build an app for my notes", in: "~/notes", ago: 4, past: [typed("Build me a small app for my notes."), said("Gladly. There are two things to decide before I begin.")]) { s in
      let choices = try await s.asks("question", "AskUserQuestion", input, ["text": .text(first), "code": false])["choices"].list
      try await s.say("Good: \(words(choices.first ?? .null, places)), with \(words(choices.last ?? .null, parts)). I'll set that up.")
      try await s.run("Write", "Write notes/app.js", "notes/app.js", takes: 4, "Wrote 86 lines")
      try await s.run("Bash", "Run the tests", "make test", takes: 3, "9 tests passed")
      try await s.say("The first version works. Type `make start` on your computer to open it.")
    }
  }

  // MARK: A plan

  private static func photos() -> DemoSession {
    let plan = """
      # Tidy up the photo library

      Nothing is deleted. What is there twice goes into a folder of its own, and you decide about it later.

      1. **Copy the library** to the second disk.
      2. **Find what is there twice**, by what is in the files and not by their names.
      3. **Sort by year and month**, as the camera wrote it down.

      | Folder | What goes there |
      |---|---|
      | `2026/12` | Photos from that month |
      | `Twice` | The second copy of 391 photos |
      | `No date` | 23 photos that don't have one |
      """
    return DemoSession("photos", "Bring order to my photos", in: "~/photos", ago: 3, past: [
      typed("My photos are a mess. How would you bring order to them?"),
      done("Bash", "Count the photos", "./count-photos.sh", "4,812 photos, 391 of them twice, 23 without a date"),
      said("There are 4,812 photos, and 391 of them are there twice. This is what I'd do."),
    ]) { s in
      _ = try await s.asks("plan", "ExitPlanMode", ["plan": .text(plan)], ["text": "Tidy up the photo library", "code": false])
      try await s.say("Then I'll start with the copy.")
      try await s.run("Bash", "Copy the library to the second disk", "cp -R ~/photos /Volumes/Second/photos", takes: 5, "Copied 4,812 files")
      try await s.run("Bash", "Find what is there twice", "./find-twice.sh ~/photos", takes: 4, "391 photos moved to Twice")
      try await s.run("Bash", "Sort by year and month", "./sort-by-month.sh ~/photos", takes: 4, "4,398 photos sorted, 23 moved to No date")
      try await s.say("Your library is tidy. The 391 second copies are in the folder `Twice`. Have a look before you delete them.")
    }
  }

  // MARK: One that works by itself, and is done after a while

  private static func release() -> DemoSession {
    DemoSession("release", "Write the release notes", in: "~/shop", ago: 1, past: [typed("Write the release notes for version 2.5."), said("I'll go through everything that has changed since 2.4.")]) { s in
      try await s.run("Bash", "Look at what has changed since 2.4", "git log --oneline v2.4..HEAD", takes: 12, "38 changes")
      try await s.say("38 changes, and most of them are repairs. What customers notice goes first.", thought: true)
      try await s.run("Read", "Read docs/changes.md", "docs/changes.md", takes: 6, "212 lines")
      try await s.run("Write", "Write docs/release-2.5.md", "docs/release-2.5.md", takes: 10, "Wrote 31 lines")
      try await s.say("""
        The release notes are in `docs/release-2.5.md`. In short:

        - Checkout takes two steps in place of five
        - Search finds words with typing mistakes
        - Pages open faster on old phones
        """)
    }
  }

  // MARK: One that waits to be told what to do

  private static func login() -> DemoSession {
    let s = DemoSession("login", "Fix the test that fails sometimes", in: "~/shop", ago: 42, past: [
      typed("The login test fails sometimes. Can you find out why?"),
      thought("If it only fails sometimes, it probably waits for something. The test itself first."),
      done("Read", "Read tests/login.js", "tests/login.js", "64 lines"),
      thought("It gives the page 2 seconds. On a busy computer that isn't always enough."),
      done("Edit", "Edit tests/login.js", "tests/login.js", "Changed 1 file"),
      done("Bash", "Run the test 50 times", "make test-login TIMES=50", "50 of 50 passed"),
      said("Fixed. It waits for the page itself now. I ran it 50 times, and it passed every time."),
      ["kind": "turn", "ms": 94_000],
    ])
    s.share(false)
    s.suggestions = [suggestion("demo-suggestion", "Can you run it on an old phone as well?", by: "anna")]
    return s
  }
}

import Foundation

/// "Use it away from home": one tap, and this phone reaches a computer from anywhere, through slash-rc Cloud, and sees there what it sees at home.
///
/// The computer hands it a pairing code over the connection at home, and the phone pairs with that by itself. Nobody has seen this code, so the
/// number isn't shown: it is there for a code that somebody else may have seen. Whether it is on, only the computer's word at home says.
///
/// slash-rc Cloud takes computers that are in somebody's account. If this one is in none, the same tap puts it into the one that somebody is signed in to
/// here, and if nobody is, they sign in first (Account.swift).
extension Phone {
  enum Turn { case on, off }

  /// Why it wasn't changed the last time. `code`: "closed" for somebody who has closed the sign-in, which is no trouble.
  struct Refusal: Sendable, Equatable { let words: String, code: String }

  /// How that stands with a computer.
  public struct Away: Sendable, Equatable {
    public enum State: String, Sendable { case off, connecting, on, ending }
    public let state: State
    public let words: String
    /// What went wrong the last time.
    public let problem: String?
    /// … because the account has as many computers as it takes.
    public let isFull: Bool
    /// The computer is there to be asked, so this can be changed now: turned on only at home, and off from anywhere.
    public let isReady: Bool
    /// This phone is connected at home.
    public let isHome: Bool
    /// The computer is in no slash-rc account, and the tap puts it into one: what that means.
    public let account: String?
    /// … and nobody is signed in to one here, so that comes first.
    public let signsIn: Bool
    /// Somebody has to sign in at the computer, so here is nothing to tap.
    public let isUpToComputer: Bool
  }

  /// Nil if the computer can't be reached that way, or only without this: then a phone is let in there by a number.
  public func away(of c: Computer) -> Away? {
    guard let home = home(of: c), home.link.paired, let cloud = home.cloud else { return nil }
    let name = home.called, way = partner(of: home), isOn = cloud.isMine && way != nil
    let isOut = !cloud.signIn.isEmpty, isOurs = isOut && canUse(cloud), said = refusals[home.id]
    let words = if isOn, !home.live, way?.status.state == .down { // the relay doesn't say why a computer isn't there
      "It was on when this iPhone last reached \(name). It may have been turned off there since, or \(name) is asleep or offline."
    } else if isOn, isOurs, home.live {
      "On, but \(name) isn't in a slash-rc account any more. Until it is, this iPhone reaches it only at home."
    } else if isOn {
      "On. \(home.live && !cloud.isWell && !cloud.text.isEmpty ? cloud.text : "This iPhone reaches \(name) from anywhere, as long as it's awake and online.")"
    } else if cloud.isOn, !cloud.isMine {
      "Your other phone uses \(name) away from home already. This iPhone reaches it only on your home network."
    } else if hasOtherWay(home) {
      "Away from home this iPhone reaches only what you share with /slash-rc cloud. With this it's every session you share."
    } else { "This iPhone reaches \(name) only on your home network. \(Words.elsewhere)" }
    let state: Away.State = switch turning[home.id] {
    case .on: .connecting
    case .off: .ending
    case nil: isOn ? .on : .off
    }
    let isReady = turning[home.id] == nil && self.account?.doing != .deleting && (home.live || (isOn && way?.live == true)), isUpToComputer = isOut && !isOurs
    let next = isOn ? "" : isUpToComputer ? " \(cloud.text)" : home.status.state == .down ? " You can turn this on the next time you're home." : ""
    let account: String? = if !isOurs { nil } else if let person = account?.person {
      "slash-rc Cloud needs an account: \(name) goes into yours, \(person.words)."
    } else { "slash-rc Cloud needs an account: \(name) goes into yours. You sign in with \((account?.ways ?? []).map(\.name).joined(separator: " or ")), once for all your computers." }
    let isClosed = said?.code == "closed", first = !isClosed ? "" : isOn ? "You didn't sign in. " : "You didn't sign in, so it's still off. "
    return Away(
      state: state, words: first + words + next, problem: isClosed ? nil : said?.words, isFull: said?.code == "many",
      isReady: isReady, isHome: home.live, account: account, signsIn: isOurs && self.account?.person == nil, isUpToComputer: isUpToComputer)
  }

  /// Whether a tap here can turn it on. If the computer is in no account, that takes the service which this app was built with: the whole address has to be
  /// the same, or what somebody signs in to there would go to somebody else.
  private func canUse(_ cloud: Cloud?) -> Bool { cloud.map { $0.signIn.isEmpty || $0.signIn == account?.origin } ?? false }

  /// The one to offer it for in the list: a computer that is connected at home, and that nobody has paired through Cloud already.
  public var offer: Computer? {
    machines.first { c in c.live && !hasOtherWay(c) && away(of: c).map { !$0.isUpToComputer && ($0.state == .off || $0.state == .connecting) } == true }
  }

  private func home(of c: Computer) -> Computer? { c.way == .cloud ? partner(of: c) : c }

  // MARK: The tap

  /// Turns it on. `way`: how somebody signs in, if that comes first. `pass`: for a relay that wants one.
  public func useAway(_ c: Computer, with way: Account.Way = .github, pass: String? = nil) async {
    guard let home = home(of: c), home.live, home.cloud != nil, turning[home.id] == nil else { return }
    (turning[home.id], refusals[home.id]) = (.on, nil)
    defer { turning[home.id] = nil }
    do {
      do { try await reach(home, pass: pass) } catch let e as LinkError where e.code == "pass" {
        // It is in no account, and says so itself. That can come a moment after its answer.
        for _ in 0..<6 where home.cloud?.signIn.isEmpty == true { _ = await elapsed(.milliseconds(50)) }
        guard let account, home.cloud?.signIn == account.origin else { throw e }
        try await enter(home, account, way)
      }
    } catch is Account.Closed { refusals[home.id] = Refusal(words: "", code: "closed") } catch { refuse(home, error) }
  }

  /// The same tap once more, with what puts the computer into an account.
  private func enter(_ home: Computer, _ account: Account, _ way: Account.Way) async throws {
    let claim = try await account.claim(with: way)
    // Somebody who signs in may have to look into another app for a number, and this phone connects anew after that.
    for _ in 0..<200 where !home.live { _ = await elapsed(.milliseconds(50)) }
    guard home.live else { throw LinkError(message: "You're signed in, but \(home.called) isn't connected right now. Once it is, try again.", code: "network") }
    do { try await reach(home, claim: claim) } catch let e as LinkError where e.code == "pass" { // it would have somebody sign in there
      throw LinkError(message: "\(home.called) couldn't get into your slash-rc account. Try again.", code: "pass")
    }
  }

  /// Said where it was tapped, and to whoever has left Settings by then.
  private func refuse(_ home: Computer, _ error: any Error) {
    guard computers.contains(where: { $0 === home }) else { return } // it has been unpaired meanwhile
    let e = error as? LinkError ?? LinkError(message: "Something went wrong. Try again.")
    let why = e.unsure ? "\(home.called) didn't answer. Try again." : e.message
    refusals[home.id] = Refusal(words: why, code: e.code)
    if !showsRefusals { show(Toast(title: "Away from home", text: why, isError: true)) }
  }

  private func reach(_ home: Computer, pass: String? = nil, claim: String? = nil) async throws {
    /// `way`: the one through Cloud that this phone has.
    func ask(_ way: Computer?, _ claim: String? = nil) async throws -> JSON {
      var body: JSON = ["on": true]
      if case .cloud(let keys) = way?.entry.keys { body = body.with("have", .text(keys.id)) }
      if let pass { body = body.with("pass", .text(pass)) }
      if let claim { body = body.with("claim", .text(claim)) }
      return try await home.decisive("POST", "/api/cloud", body, timeout: .seconds(25)) // the computer waits 15 s for the relay
    }
    let way = partner(of: home), said = try await ask(way, claim)
    if said["on"].bool == true, let way {
      way.link.retry()
      return home.learn(isMine: true)
    }
    guard let code = said["code"].text.flatMap(PairCode.init) else { throw LinkError(message: "\(home.called)'s answer didn't check out. Try again.", code: "answer") }
    home.learn(isMine: false, isOn: home.cloud?.isOn == true) // or it wouldn't take a code
    let new: Computer
    do { new = try await join(code, from: home, instead: partner(of: home)) { _, _ in } } catch { throw LinkError(relay: error).untyped(home.called) }
    new.link.start()
    try await confirm(new, at: home) { try await ask(new) }
    tidy()
  }

  /// The computer says at home that this phone is let in, or why it isn't. It has to write that down first, so it is asked only if nothing comes.
  private func confirm(_ new: Computer, at home: Computer, _ ask: () async throws -> JSON) async throws {
    for n in 0..<200 {
      if home.cloud?.isMine == true { return }
      if n == 60 {
        do {
          if try await ask()["on"].bool == true { return home.learn(isMine: true) }
          throw LinkError(message: "\(home.called) didn't let this iPhone in. Try again.", code: "refused")
        } catch let e as LinkError {
          // Without an answer it says so by itself, as soon as it is connected again.
          if !e.unsure, e.code != "late" {
            drop(new)
            throw e
          }
        }
      }
      _ = await elapsed(.milliseconds(50))
    }
    throw LinkError(message: "\(home.called) hasn't said yet that it's on. Look here again in a moment.", code: "network")
  }

  /// Ends it, for this phone only. Any way to the computer will do.
  public func stopAway(_ c: Computer) async {
    guard let home = home(of: c), let way = partner(of: home), let open = [home, way].first(where: \.live), turning[home.id] == nil else { return }
    (turning[home.id], refusals[home.id]) = (.off, nil)
    defer { turning[home.id] = nil }
    do {
      let said = try await open.link.request("POST", "/api/cloud", ["on": false])
      if partner(of: home) === way { end(way, of: home) }
      if said["unwritten"].bool == true { refuse(home, LinkError(message: "It's off, but \(home.called) couldn't write that down. Its disk may be full. Make room there, or it's on again after a restart.")) }
    } catch {
      if partner(of: home) === way { refuse(home, error) } // or it has ended all the same
    }
  }

  // MARK: What the computer says

  /// `isWhole`: all that holds there now, at the start of a connection.
  func heard(_ word: Cloud?, by c: Computer, isWhole: Bool) {
    if let home = home(of: c), c === home || word != nil {
      if home.cloud?.isMine != word?.isMine { refusals[home.id] = nil }
      home.learn(word)
      // It was turned off at the computer while this phone wasn't connected through Cloud.
      if c === home, isWhole, word?.isMine == false, turning[home.id] == nil, let way = partner(of: home) { retire(way, for: home) }
    }
    tidy()
  }

  /// A pairing is over, and with it the other way: at the computer the two end together. Unless only this has been turned off.
  func ended(_ c: Computer) {
    guard let other = partner(of: c) else { return }
    if c.way == .cloud, c.status.detail == "off" { end(c, of: other) } else { other.link.lost(c.status.detail) }
  }

  private func end(_ way: Computer, of home: Computer) {
    home.learn(isMine: false)
    retire(way, for: home)
  }

  /// A phone that was paired through Cloud with a number before has two ways there after the tap. The older one goes, there as well, once the new
  /// one is on and both are connected.
  private func tidy() {
    func room(_ c: Computer) -> String? { if case .cloud(let keys) = c.entry.keys { keys.room } else { nil } }
    for new in computers where new.live && partner(of: new)?.cloud?.isMine == true {
      for old in computers where old.live && old.entry.from == nil && room(old) == room(new) {
        move(from: old, to: new)
        Task {
          let isDone = (try? await old.link.request("DELETE", "/api/devices/me")) != nil
          if isDone || !old.link.paired { drop(old) }
        }
      }
    }
  }
}

extension Phone {
  /// Nothing is wrong, although it isn't connected: a computer connects to Cloud only while it shares something, and this phone isn't at home.
  public func isResting(_ c: Computer) -> Bool {
    let way = front(of: c)
    guard way.status.state == .down else { return false }
    return way.way == .home ? isOut && way.status.code == "network" : way.entry.from != nil && way.status.code == "away"
  }

  /// What stands in the way to a computer, for as long as this phone can't be connected, and what to do about it.
  public func trouble(of c: Computer) -> String? {
    let way = front(of: c)
    // Of two that belong together the other one is connected. This is about the session on screen, which was opened here, and in a moment goes on
    // over that one if it has it.
    if way !== c, way.live { return conversation.map { way.shares($0.id) } == true ? nil : c.trouble.map { c.way == .home ? "This session is shared only at home." : $0 } }
    guard let trouble = way.trouble, way.status.state == .down else { return way.trouble }
    if way.way == .cloud { return isResting(way) ? "\(way.called) isn't connected. It is while it's awake and online, with a session shared with /slash-rc. “Use it away from home” may also have been turned off there." : trouble }
    guard way.status.code == "network", !hasOtherWay(way) else { return trouble }
    let turnOn = "turn on “Use it away from home” in Settings"
    if isOut { return "This iPhone reaches \(way.called) only at home. \(canUse(way.cloud) ? "Back there, \(turnOn)." : Words.elsewhere)" }
    return "\(trouble) \(canUse(way.cloud) ? "To reach it from elsewhere, \(turnOn) the next time you're home." : Words.elsewhere)"
  }

  /// Nothing is shared there that this phone could see, whichever way.
  public func isEmpty(_ c: Computer) -> Bool { together(with: c).allSatisfy(\.sessions.isEmpty) }

  /// Tries again now, whichever way. One that is connected stays as it is.
  public func retry(_ c: Computer) { together(with: c).filter { !$0.live }.forEach { $0.retry() } }
}

extension Computer {
  /// A way through Cloud that a tap at home has made. What is shared at home can be seen there, too.
  public var isFromHome: Bool { entry.from != nil }

  /// Its name within a sentence.
  var called: String { name.isEmpty ? "your computer" : name }

  /// What this phone has just done says it. How the computer is connected stays as it was.
  fileprivate func learn(isMine: Bool, isOn: Bool? = nil) {
    guard var word = cloud else { return }
    (word.isOn, word.isMine) = (isOn ?? isMine, isMine)
    learn(word)
  }
}

private extension Cloud {
  /// Connected, or not needed right now. Of anything else it has something to say.
  var isWell: Bool { signIn.isEmpty && ["", "on", "off"].contains(state) }
}

import Foundation

/// What became of something that somebody has tapped. It went out once, and nothing repeats it.
public enum Reply: Sendable, Equatable {
  case done
  /// Nothing has gone out yet: it ends or empties something, and these are the computer's words on that. A yes to them is another tap.
  case asks(String)
  case failed(String)

  public var problem: String? { if case .failed(let words) = self { words } else { nil } }
  static func failed(_ e: any Error) -> Reply { .failed((e as? LinkError)?.message ?? "Something went wrong. Try again.") }
}

/// Words that a guest would like the session to have. They are at the computer, and nowhere else, until somebody there or on a phone of the owner's sends them, or
/// an hour has gone by. lib/guests.mjs has the other end.
public struct Suggestion: Identifiable, Sendable, Equatable {
  /// `sending`, `unsure`: this phone's own, without an answer so far, or for good. In the second case the next connection says whether it arrived.
  public enum State: String, Sendable { case open, sent, dismissed, over, sending, unsure }
  /// Whose words the session takes them for.
  public enum From: String, Sendable { case them, me }

  public let id: String
  public let text: String
  /// The same with every character that can't be seen spelled out, if there are any. They are taken out when it is sent.
  public let marked: String?
  /// Who suggests it, by their user name. Empty for this phone's own.
  public let user: String
  public internal(set) var state: State
  public let at: Date
  public let until: Date
  var epoch: String? // for this phone's own: of the session, when it went out

  /// The command that it is, if it is nothing else.
  public var command: String? { text.wholeMatch(of: /\/(\S+)/).map { String($0.1) } }

  init(own text: String, epoch: String?) {
    (id, self.text, marked, user, state, at, until, self.epoch) = (randomId(), text, nil, "", .sending, .now, .now + 3600, epoch)
  }

  init?(_ d: JSON) {
    guard let id = d["id"].text, let text = d["text"].text, let at = d["at"].time, let until = d["until"].time else { return nil }
    (self.id, self.text, self.at, self.until) = (id, text.cut(8000), at, until)
    (marked, user) = (d["marked"].text?.cut(24000), (d["user"].text ?? "").asUser)
    state = d["state"].isNull ? .open : State(rawValue: d["state"].text ?? "") ?? .over
  }
}

extension Computer {
  /// All that there are for a session: for the owner those that wait, and for a guest their own of the last hour, the oldest first.
  public func suggestions(for sid: String) -> [Suggestion] {
    let said = suggested[sid] ?? []
    return said + (suggesting[sid] ?? []).filter { one in !said.contains { $0.id == one.id } }
  }

  func hearSuggestions(_ d: JSON) {
    guard let sid = d["sid"].text else { return }
    let was = suggested[sid] ?? [], now = d["list"].list.compactMap(Suggestion.init)
    suggested[sid] = now.isEmpty ? nil : now
    suggesting[sid]?.removeAll { one in now.contains { $0.id == one.id } }
    guard !isGuest, loaded, let new = now.last(where: { one in !was.contains { $0.id == one.id } }), heard.insert(new.id).inserted else { return } // one whose command didn't run is back, and no news
    onToast(Toast(title: "\(new.user) suggested something", text: sessions.first { $0.id == sid }?.title ?? "", place: Place(computer: id, session: sid)))
  }

  /// It has said all that there are. One that got no answer and isn't among them didn't arrive, and can't any more: the computer takes nothing that was sent on
  /// an earlier connection. If it was started again meanwhile, or that is long ago, it has forgotten them, and nobody can say.
  func settleSuggestions(_ d: JSON) {
    suggested = Dictionary(d["suggestions"].list.compactMap { one in one["sid"].text.map { ($0, one["list"].list.compactMap(Suggestion.init)) } }) { $1 }
    heard.formUnion(suggested.values.joined().map(\.id))
    for (sid, all) in suggesting {
      let epoch = sessions.first { $0.id == sid }?.epoch
      for one in all where one.state == .unsure && suggested[sid]?.contains(where: { $0.id == one.id }) != true {
        let isSure = one.epoch == epoch && one.at.timeIntervalSinceNow > -3000
        giveBack(one.text, to: sid)
        onToast(Toast(title: isSure ? "Your suggestion wasn't sent" : "Your suggestion may not have arrived", text: "It's in the box again.", isError: true))
      }
      suggesting[sid] = all.filter { $0.state == .sending }
    }
  }

  /// From a guest. Without an answer it is up to the next connection to say whether it arrived, and nothing sends it again.
  func suggest(_ text: String, to sid: String, epoch: String?) async -> Bool {
    let one = Suggestion(own: text, epoch: epoch)
    suggesting[sid, default: []].append(one)
    do {
      _ = try await decisive("POST", "/api/sessions/\(sid)/suggest", ["id": .text(one.id), "text": .text(text)])
      if let i = suggesting[sid]?.firstIndex(where: { $0.id == one.id }) { suggesting[sid]![i].state = .open } // until the list says so
      return true
    } catch let e {
      guard let i = suggesting[sid]?.firstIndex(where: { $0.id == one.id }) else { return true } // the list has it
      if (e as? LinkError)?.unsure == true { suggesting[sid]![i].state = .unsure } else {
        suggesting[sid]!.remove(at: i)
        giveBack(text, to: sid)
        say("Not sent", e)
      }
      return false
    }
  }

  func unsuggest(_ one: Suggestion, in sid: String) async -> Reply {
    do {
      _ = try await decisive("POST", "/api/sessions/\(sid)/unsuggest", ["id": .text(one.id)])
      return .done
    } catch {
      guard let e = error as? LinkError, e.code == "gone", !e.isClosed else { return .failed(error) }
      return switch e.data["state"].text {
      case "sent": .failed("It was sent on a moment ago.")
      case "dismissed": .failed("It was dismissed a moment ago.")
      default: .done // an hour is over
      }
    }
  }
}

// MARK: - In a session

extension Conversation {
  /// For the owner: what guests suggest, and nobody has decided. For a guest: their own of the last hour, and what became of each.
  public var suggestions: [Suggestion] { computer.suggestions(for: id) }

  /// Sends on what somebody has suggested, once. `knows`: they have read what the command that it is ends or empties. A computer that says no leaves it open.
  public func accept(_ one: Suggestion, from: Suggestion.From = .them, knows: Bool = false) async -> Reply {
    if let command = one.command, runs(one) {
      if !knows, case .failed(let why) = await menuIfNeeded() { return .failed(why) }
      if !knows, let warning = menu?.commands.first(where: { $0.name == command })?.warning { return .asks(warning) }
      computer.expect(command, in: id)
    }
    let said = await decide(one, ["do": "send", "as": .text(runs(one) ? "me" : from.rawValue)])
    if said.problem != nil, let command = one.command { computer.expected[id]?.remove(command) }
    return said
  }

  public func dismiss(_ one: Suggestion) async -> Reply { await decide(one, ["do": "dismiss"]) }

  private func decide(_ one: Suggestion, _ what: JSON) async -> Reply {
    guard ready else { return .failed("Not connected. Try again once this phone is.") }
    guard computer.deciding.insert(one.id).inserted else { return .failed("Your first tap is still on its way.") }
    defer { computer.deciding.remove(one.id) }
    do {
      _ = try await computer.decisive("POST", "/api/sessions/\(id)/suggestion", what.with("id", .text(one.id)).with("epoch", JSON(copy.epoch)))
      return .done
    } catch {
      guard let e = error as? LinkError, e.code == "gone", !e.isClosed else { return .failed(error) }
      return switch e.data["state"].text {
      case "sent": gone("It has been sent already.")
      case "dismissed": gone("It has been dismissed already.")
      default: gone("An hour has gone by, or \(one.user) has taken it back.")
      }
    }
  }
  /// The card goes with it, so this is said where it can still be read.
  private func gone(_ why: String) -> Reply {
    computer.say(Toast(title: "This suggestion isn’t open any more", text: why))
    return .failed("This suggestion isn’t open any more. \(why)")
  }

  /// A tap on it is on its way.
  public func isDeciding(_ one: Suggestion) -> Bool { computer.deciding.contains(one.id) }

  /// A guest takes one back that is still open.
  public func takeBack(_ one: Suggestion) async -> Reply { await computer.unsuggest(one, in: id) }

  /// How long a suggestion can be, and how many of one guest can be open.
  public static let mostWords = 2000, mostOpen = 5
  /// Why a guest can't suggest anything right now, beside what the computer says.
  var noSuggesting: String? {
    guard let shared = session?.shared else { return nil }
    if !shared.suggests { return "Nothing can be suggested right now." }
    if suggestions.count(where: { $0.state == .open }) >= Self.mostOpen { return "\(Self.mostOpen) of your suggestions are open. Wait, or take one back." }
    let over = draft.unicodeScalars.count - Self.mostWords
    return over > 0 ? "A suggestion can have up to \(Self.mostWords.formatted()) characters. This has \((over + Self.mostWords).formatted())." : nil
  }
}

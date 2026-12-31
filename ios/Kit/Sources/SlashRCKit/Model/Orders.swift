import Foundation

/// Something that a phone of the owner's has told a session to do: to use another model, or to run one of its commands. It is carried out once, or not at all, and
/// the computer says what became of it. lib/orders.mjs has the other end.
public struct Order: Identifiable, Sendable, Equatable {
  public enum What: String, Sendable { case model, command }
  /// `sending`, `unsure`: from this phone, without an answer so far, or for good. In the second case the next connection says whether it arrived.
  public enum State: String, Sendable { case sending, unsure, waits, runs, done, failed, late, unknown }

  public let id: String
  public let what: What
  public let name: String
  public internal(set) var state: State
  public let at: Date
  /// Somebody at this phone has given it.
  public internal(set) var isMine = false
  /// What the model is called now, and its whole id.
  public private(set) var became = "", model = ""
  /// What a command has shown: Markdown or plain, by whoever wrote it.
  public private(set) var text = ""
  public internal(set) var error = ""
  /// Something else happened than was asked for, since a plugin has changed it: `became` has what the model is, and this what ran.
  public private(set) var isOther = false, ran = ""
  /// The session that goes on in place of the one that this has cleared.
  public private(set) var to: String?
  var epoch: String?

  public var isUnderway: Bool { [.sending, .unsure, .waits, .runs].contains(state) }
  public var title: String { what == .command ? "/\(name)" : name }

  init(_ what: What, _ name: String, epoch: String?) { (id, self.what, self.name, state, at, isMine, self.epoch) = (randomId(), what, name, .sending, .now, true, epoch) }

  init?(_ d: JSON) {
    guard let id = d["id"].text, let what = d["do"].text.flatMap(What.init), let name = d["name"].text else { return nil }
    (self.id, self.what, self.name, at) = (id, what, name.line(100), d["at"].time ?? .now)
    state = State(rawValue: d["state"].text ?? "") ?? .unknown
    (became, model, text) = (d["became"].text?.line(100) ?? "", d["model"].text?.line(100) ?? "", d["text"].text?.cut(20000) ?? "")
    (error, isOther, ran) = (d["error"].text?.cut(500) ?? "", d["other"].bool == true, d["ran"].text?.cut(2000) ?? "")
    to = d["to"].text
  }
}

/// What a session has to choose from.
public struct SessionMenu: Sendable, Equatable {
  public struct Command: Identifiable, Sendable, Equatable {
    public enum From: String, Sendable { case claude, user, plugin, mcp, other }
    public let name: String
    /// A line about it, by whoever wrote it.
    public let about: String
    public let from: From
    /// It ends or empties something: what to show before it goes out.
    public let warning: String?
    public var id: String { name }
  }

  /// The whole id of the one in use.
  public internal(set) var model: String
  /// Empty if an organization has set it: then nobody can choose here.
  public let models: [String]
  public let commands: [Command]
  /// Why there are no commands although the model can be switched.
  public let note: String?

  /// To be said wherever the model is chosen: Claude Code has no other way.
  public static let alsoDefault = "New sessions on this computer will start with it, too."

  init(_ d: JSON) {
    (model, models, note) = (d["model"].text?.line(100) ?? "", d["models"].list.compactMap { $0.text?.line(100) }, d["note"].text?.cut(400))
    commands = d["commands"].list.compactMap { c in
      c["name"].text.map { Command(name: $0, about: c["what"].text?.line(200) ?? "", from: Command.From(rawValue: c["from"].text ?? "") ?? .other, warning: c["warn"].text?.cut(400)) }
    }
  }

  /// Those that begin with these letters, and then those that have them further on.
  public func commands(for typed: String) -> [Command] {
    let typed = typed.lowercased()
    guard !typed.isEmpty else { return commands }
    let names = commands.map { ($0, $0.name.lowercased()) }
    return names.filter { $0.1.hasPrefix(typed) }.map(\.0) + names.filter { !$0.1.hasPrefix(typed) && $0.1.contains(typed) }.map(\.0)
  }
}

extension Computer {
  /// A guest's words are such an order, and somebody here has said yes to it. The computer gives that a name of its own.
  func expect(_ command: String, in sid: String) { expected[sid, default: []].insert(command) }

  func hearOrder(_ d: JSON) {
    guard let sid = d["sid"].text, let new = Order(d["order"]) else { return }
    put(new, in: sid)
    follow(sid)
  }

  private func put(_ order: Order, in sid: String) {
    var order = order, all = orders[sid] ?? []
    let i = all.firstIndex { $0.id == order.id }
    order.isMine = i.map { all[$0].isMine } ?? (order.what == .command && expected[sid]?.remove(order.name) != nil)
    if let i { all[i] = order } else { all.append(order) }
    orders[sid] = all.suffix(20)
    if order.state == .done, !order.model.isEmpty, let conversation, conversation.id == sid { conversation.menu?.model = order.model }
  }

  /// It has said which there are. One of this phone's that got no answer and isn't among them didn't arrive, and can't any more. What the computer has forgotten,
  /// nobody can say anything about.
  func settleOrders(_ d: JSON) {
    var there: [String: Set<String>] = [:]
    for one in d["orders"].list {
      guard let sid = one["sid"].text, let order = Order(one["order"]) else { continue }
      there[sid, default: []].insert(order.id)
      put(order, in: sid)
    }
    for (sid, all) in orders {
      let epoch = sessions.first { $0.id == sid }?.epoch
      for (i, one) in all.enumerated() where one.isUnderway && there[sid]?.contains(one.id) != true {
        let isSure = one.state == .unsure && one.epoch == epoch && one.at.timeIntervalSinceNow > -500
        orders[sid]![i].state = isSure ? .failed : .unknown
        orders[sid]![i].error = isSure ? "It didn't reach your computer. Nothing was changed." : "Your computer didn't say how that went. Look at the session before you try again."
      }
    }
  }

  func give(_ what: Order.What, _ name: String, to sid: String, epoch: String?) async -> Reply {
    let order = Order(what, name, epoch: epoch)
    orders[sid, default: []].append(order)
    do {
      let said = try await decisive("POST", "/api/sessions/\(sid)/order", ["id": .text(order.id), "epoch": JSON(epoch), "do": .text(what.rawValue), "name": .text(name)])
      if let now = Order(said["order"]), orders[sid]?.first(where: { $0.id == order.id })?.state == .sending { put(now, in: sid) } // else an event was quicker
      return .done
    } catch let e {
      guard let i = orders[sid]?.firstIndex(where: { $0.id == order.id }), orders[sid]![i].state == .sending else { return .done } // it arrived, or the session is closed
      if (e as? LinkError)?.unsure == true { orders[sid]![i].state = .unsure } else { orders[sid]!.remove(at: i) }
      return .failed(e)
    }
  }

  // MARK: /clear leads to another session

  /// A command from here has emptied that session: `why` it ended, in the computer's words, or the order says already where it goes on. No name of a command is
  /// looked at, since a project can have one of any name.
  func isCleared(_ sid: String, _ why: String?) -> Bool {
    orders[sid]?.last { $0.isMine && $0.what == .command }.map { $0.to != nil || ($0.isUnderway && why == "the conversation was cleared") } == true
  }

  /// The session on screen was closed because somebody here has cleared it. It stays there until the computer names the one that goes on in its place.
  func clears(_ sid: String, _ left: [Message]) {
    clearing = Clearing(sid: sid, left: left, ends: Task { if await elapsed(clearedWithin) { endClearing() } })
    follow(sid)
  }

  /// The computer has said where it goes on: there this phone goes, with what was written and not taken.
  private func follow(_ sid: String) {
    guard let now = clearing, now.sid == sid, let to = orders[sid]?.last(where: { $0.isMine && $0.to != nil })?.to else { return }
    now.ends.cancel()
    clearing = nil
    if let draft = drafts.removeValue(forKey: sid) { put(draft, in: to) }
    show(to)
    onToast(Toast(title: "This is the new conversation.", text: ""))
    bringBack(now.left, to: to)
  }

  /// Nobody has said where it goes on, or somebody has left the screen meanwhile.
  func endClearing(isLeft: Bool = false) {
    guard let now = clearing else { return }
    now.ends.cancel()
    clearing = nil
    if !isLeft {
      if conversation?.id == now.sid { show(nil) }
      onToast(Toast(title: "The conversation was cleared.", text: "Type /slash-rc on your computer to go on here."))
    }
    bringBack(now.left, to: now.sid)
  }
}

/// A session that was cleared from here, until it is known where it goes on.
struct Clearing {
  let sid: String
  let left: [Message]
  let ends: Task<Void, Never>
}

// MARK: - In a session

extension Conversation {
  /// What phones have ordered here lately, the oldest first.
  public var orders: [Order] { computer.orders[id] ?? [] }
  /// It was cleared from here, and the session that goes on in its place isn't there yet.
  public var isClearing: Bool { computer.clearing?.sid == id }

  /// Asks the computer what there is to choose from: when somebody opens the list, since nothing says that it has changed.
  @discardableResult
  public func loadMenu() async -> Reply {
    do {
      let said = try await computer.link.request("GET", "/api/sessions/\(id)/menu")
      guard said["ok"].bool == true else { return .failed(said["error"].text?.cut(500) ?? "This session has no commands for a phone.") }
      menu = SessionMenu(said)
      return .done
    } catch { return .failed(error) }
  }
  func menuIfNeeded() async -> Reply { menu == nil ? await loadMenu() : .done }

  /// Runs a command of the session's, once. `knows`: they have read what it ends or empties.
  public func run(_ command: SessionMenu.Command, knows: Bool = false) async -> Reply {
    if !knows, let warning = command.warning { return .asks(warning) }
    return await give(.command, command.name)
  }

  public func use(model: String) async -> Reply { await give(.model, model) }

  private func give(_ what: Order.What, _ name: String) async -> Reply {
    guard ready else { return .failed("Not connected. Try again once this phone is.") }
    return await computer.give(what, name, to: id, epoch: copy.epoch)
  }
}

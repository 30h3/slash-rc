import Foundation
import Network
import Observation

/// This phone: the computers it is paired with, and which of their sessions is on screen.
@MainActor
@Observable
public final class Phone {
  /// Where pairing with a new computer stands.
  public enum Pairing: Sendable, Equatable {
    /// The computer is in no slash-rc account. Somebody says yes to adding it to theirs, and sees that it's called the same there: "amber falcon".
    case asks(String)
    case talking
    /// The connection was lost. It is made again, and there will be a new number.
    case again
    /// The person types this number on the computer.
    case number(String, computer: String)
    /// `again`: the same code may still work. `blocked`: this app may not use the local network.
    case failed(String, again: Bool, blocked: Bool)
  }

  public private(set) var computers: [Computer] = []
  public private(set) var pairing: Pairing?
  /// Where this phone waits with a number, while it does (AtDoor.swift).
  public internal(set) var door: Door?
  public internal(set) var before: Before?
  @ObservationIgnored var asked = 0 // how often somebody has wanted a number, or none any more
  public private(set) var toasts: [Toast] = []
  /// Why the keys couldn't be read. That isn't the same as not being paired.
  public private(set) var trouble: String?

  /// Notifications, in an app that was built with a service for them.
  public let bell: Bell?
  /// The slash-rc account, in an app that was built with a service for that.
  public let account: Account?
  private let store: any KeyStore
  package var name: String // what a computer lists this phone as
  private(set) var visible = true
  @ObservationIgnored private var isStarted = false // the keys have been read
  @ObservationIgnored private var told: [Toast] = [] // about sessions, lately, and so far from one of the ways to them
  @ObservationIgnored private var halves: [String: CloudPairing.Half] = [:] // by code: the keys this phone is pairing with
  @ObservationIgnored private var attempt: Task<Void, Never>?
  @ObservationIgnored private var yes: ((Account.Way) -> Void)? // to the computer that is asked about
  @ObservationIgnored private var inUse: String? // the code that it is made with
  @ObservationIgnored var connected: [String: Connections] = [:] // by computer (Connections.swift)
  var fresh: [Fresh] = [] // phones that others have let in, and that nobody has seen here
  @ObservationIgnored weak var letsIn: LetIn? // another phone that is being let in from here
  /// "Use it away from home" (Away.swift): with which computers that is being turned on or off, by their entry at home, and what went wrong there.
  var turning: [String: Turn] = [:]
  var refusals: [String: Refusal] = [:]
  /// Settings are open, where these can be read. Once they are closed, that is old news.
  public var showsRefusals = false { didSet { if !showsRefusals { refusals = [:] } } }
  @ObservationIgnored private let network = NWPathMonitor()
  /// It is online over the mobile network alone, so it isn't at home. Over a VPN it could be as good as there.
  var isOut = false
  @ObservationIgnored var arrived = ContinuousClock.now // when the app last came to the front, or the phone to another network
  @ObservationIgnored var turnover: Task<Void, Never>? // until the session on screen goes on over the other way
  /// Tests: the relay to use for a Cloud code in place of the one its address names, and no waiting between tries.
  @ObservationIgnored package var relay: String?
  @ObservationIgnored package var hurried = false
  @ObservationIgnored package var onAdded: (Computer) -> Void = { _ in }

  public init(name: String, keys: any KeyStore, bell: Bell? = nil, account: Account? = nil) {
    (self.name, store, self.bell, self.account) = (name, keys, bell, account)
    bell?.phone = self
    account?.phone = self
  }

  /// Reads the keys and connects to every computer that there are some for.
  public func start() {
    do {
      let kept = try store.entries().compactMapValues { try? JSON(Bytes($0)) }
      for (id, d) in kept.sorted(by: { $0.key < $1.key }) where !computers.contains(where: { $0.id == id }) {
        if let entry = Entry(d) { add(id, entry).link.start() }
      }
      if !isStarted {
        bell?.start(kept[Bell.entry] ?? .null)
        account?.start(kept[Account.entry] ?? .null)
      }
      (isStarted, trouble) = (true, nil)
    } catch { trouble = "This phone's keys can't be read right now. Unlock it, then open slash-rc again." }
    guard network.pathUpdateHandler == nil else { return } // the keys couldn't be read the first time, and this is another try
    network.pathUpdateHandler = { [weak self] path in
      let isOut = path.status == .satisfied && path.usesInterfaceType(.cellular) && ![.wifi, .wiredEthernet, .other].contains(where: path.usesInterfaceType)
      Task { @MainActor in self?.moved(isOut: isOut) }
    }
    network.start(queue: .main)
  }

  /// The app came to the front, or left it.
  public func setVisible(_ visible: Bool) {
    self.visible = visible
    if visible { arrived = .now } else { left = .now }
    if visible, trouble != nil { start() }
    if visible, isStarted { bell?.look() }
    if visible { [door?.wake, letsIn?.wake].forEach { $0?() } }
    for c in computers { c.link.setVisible(visible) }
    goOn()
  }

  // MARK: What is on screen

  /// The session on screen. There is one at most, whatever the number of computers.
  public var place: Place? {
    get { conversation.map { Place(computer: $0.computer.id, session: $0.id) } }
    set {
      if newValue != place { search?.cancel() }
      if let newValue, newValue != place, shows(newValue) { return } // whichever way that names
      for c in computers { c.show(newValue?.computer == c.id ? newValue?.session : nil) }
      if let newValue { takeWords(to: newValue) }
    }
  }

  public var conversation: Conversation? { computers.lazy.compactMap(\.conversation).first }

  /// What was written and hasn't gone goes along when the same session is opened the other way.
  private func takeWords(to place: Place) {
    guard let to = computers.first(where: { $0.id == place.computer }) else { return }
    for from in computers where from !== to && isSame(Place(computer: from.id, session: place.session), place) { from.handOver(place.session, to: to) }
  }

  /// Whether that is the session on the screen, and shows there, or will in a moment: over the other way, which belongs to the one it was opened by.
  private func shows(_ there: Place) -> Bool {
    guard let conversation, let place, isSame(place, there) else { return false }
    return conversation.computer.live || conversation.computer.partner()?.id == there.computer
  }

  func show(_ toast: Toast) {
    if let at = toast.place {
      guard visible, conversation != nil, !shows(at) else { return }
      // Of a session that is shared both ways this phone hears twice.
      if let i = told.firstIndex(where: { $0.title == toast.title && $0.place != at && isSame($0.place!, at) }) {
        told.remove(at: i)
        return
      }
      told.append(toast)
      Task {
        try? await Task.sleep(for: .seconds(10))
        told.removeAll { $0.id == toast.id }
      }
    }
    toasts = toasts.suffix(2) + [toast]
    Task {
      try? await Task.sleep(for: .seconds(toast.isError ? 8 : 5))
      dismiss(toast)
    }
  }

  public func dismiss(_ toast: Toast) { toasts.removeAll { $0.id == toast.id } }

  // MARK: A notification was tapped

  /// How often that was. Whatever lies over the sessions goes then.
  public private(set) var calls = 0
  @ObservationIgnored private var search: Task<Void, Never>?
  @ObservationIgnored private var left: Date? // when the app was last put away, since it was started

  /// It says only which computer it is from. That one has to say anew how things stand there, for as long as that may take: what this phone knew
  /// before can be over. Then what has waited longest opens, or if nothing waits, what was finished last while the app was away, since that rings,
  /// too. What is on the screen stays there if it waits itself, and so does a person who goes somewhere else meanwhile, or puts something in the box.
  /// `came`: when it was shown. `news`: if somebody has shared a session, the latest one that is shared opens, and if somebody suggests something, the session
  /// where that has waited longest.
  public func answer(_ mark: String, from came: Date = .now, about news: Bell.News = .attention) {
    calls += 1
    search?.cancel()
    let tap = ContinuousClock.now
    search = Task {
      while !isStarted { guard await elapsed(.milliseconds(20)) else { return } } // the tap has opened the app
      guard !ways(from: mark).isEmpty else { return place = nil }
      ways(from: mark).forEach { $0.link.renew() }
      let news = ways(from: mark).contains(where: \.isGuest) ? .shared : news // somebody else's computer has nothing else to say, whatever it rang with
      let open = conversation, written = open?.written
      while .now - tap < .seconds(10), open?.written == written {
        let told = ways(from: mark).filter { $0.greeted.map { $0 > tap } == true }, there = (rows + sharedRows).filter { row in told.contains { $0 === row.computer } }
        if news != .attention, !told.isEmpty {
          if let next = news == .shared ? Self.latest(there) : longest(there) {
            if place != next.id { place = next.id }
            return
          }
          if .now - tap > .seconds(3) { return place = nil } // it is over, or taken back
          guard await elapsed(.milliseconds(100)) else { return }
          continue
        }
        let waiting = there.filter(\.isWaiting), isAll = told.contains { $0.entry.ring?.mark.b64u == mark } || .now - tap > .seconds(3) // the other way it may share more
        if let next = waiting.first(where: { row in place.map { isSame($0, row.id) } == true }) ?? waiting.first ?? (isAll ? finished(there, came) : nil) {
          if place != next.id { place = next.id }
          return
        }
        guard await elapsed(.milliseconds(100)) else { return }
      }
    }
  }

  private static func latest(_ rows: [Row]) -> Row? { rows.filter { $0.session.shared != nil }.max { ($0.session.shared?.since ?? .distantPast) < ($1.session.shared?.since ?? .distantPast) } }

  /// Where a guest's suggestion has waited longest, or the one on the screen, if one waits there.
  private func longest(_ rows: [Row]) -> Row? {
    let since = { (row: Row) in row.computer.isGuest ? nil : row.computer.suggestions(for: row.session.id).map(\.at).min() }
    return rows.first { row in since(row) != nil && place.map { isSame($0, row.id) } == true } ?? rows.filter { since($0) != nil }.min { since($0)! < since($1)! }
  }

  /// The one of these that rests, and where something happened last since the app was put away. Or just before: a computer waits some seconds before it
  /// rings, and its clock can be a little off. If the app was closed meanwhile, nobody here knows since when that was, so it goes by the notification.
  private func finished(_ rows: [Row], _ came: Date) -> Row? {
    let since = left.map { $0 - 20 } ?? came - 300
    return rows.filter { !$0.session.isBusy && $0.session.lastActivity > since }.max { $0.session.lastActivity < $1.session.lastActivity }
  }

  // MARK: Pairing

  /// Whether a text has a pairing code in it.
  public static func isCode(_ text: String) -> Bool { HomeKeys(code: text) != nil || PairCode(text) != nil }

  /// Pairs with the computer that a code is from. A code works once, so while it is being used, and for a moment after that, the same one
  /// again changes nothing: a camera goes on seeing it, and at home all of this takes less time than somebody needs to put a phone down.
  public func pair(_ code: String) {
    let id = HomeKeys(code: code)?.id ?? PairCode(code)?.id
    guard id == nil || id != inUse else { return }
    attempt?.cancel()
    inUse = id
    if let new = PairCode(code), let key = new.computer, new.origin == account?.app, whose(new).map({ $0.live && !$0.isGuest }) != true {
      pairing = .asks(Words.computer(key))
      yes = { [weak self] way in self?.go(with: code) { try await self?.account?.add(new, with: way) } }
    } else { go(with: code) }
  }

  /// Yes: that computer goes into the account of whoever is signed in here, and this phone pairs with it by the same code. Whoever isn't signed in does that first.
  public func add(with way: Account.Way = .github) { if case .asks = pairing { yes?(way) } }

  /// `first`: what puts the computer into an account. It takes a moment from there to the relay then, and until it has been there the same code can be tried again.
  private func go(with code: String, first: (() async throws -> Void)? = nil) {
    let asked = pairing
    attempt = Task {
      pairing = .talking
      do {
        try await first?()
        let (computer, known) = try await use(code, patience: first == nil ? .zero : .seconds(15)) { [self] number, computer in pairing = number.map { .number($0, computer: computer) } ?? .again }
        if !Task.isCancelled { pairing = nil }
        if known { show(Toast(title: "Already paired", text: "This phone is already paired with \(computer.name).")) } else { computer.link.start() }
        if await elapsed(.seconds(3)) { inUse = nil }
      } catch {
        guard !Task.isCancelled else { return }
        if error is Account.Closed { return pairing = asked }
        inUse = nil
        let e = error as? LinkError
        // A code that is spent or too old can't be tried again. After a lost connection, with a clock that was off, or with a full disk there, it can.
        let isGood = ["offline", "clock", "network", "restart", "busy", "blocked", "room"].contains(e?.code) || (first != nil && !["taken", "refused", "tampered", "answer", "keys"].contains(e?.code))
        pairing = .failed(e?.message ?? "Something went wrong. Get a new code on your computer and try again.", again: isGood, blocked: e?.code == "blocked")
      }
    }
  }

  /// The computer that such a code is from, if this phone has been paired with it.
  func whose(_ code: PairCode) -> Computer? { computers.first { if case .cloud(let k) = $0.entry.keys { k.room == code.room } else { false } } }

  public func stopPairing() {
    attempt?.cancel()
    (attempt, inUse, pairing, yes) = (nil, nil, nil, nil)
  }

  /// `known`: this phone is paired with that computer already, and connected. The code isn't used up then.
  package func use(_ text: String, patience: Duration = .zero, onNumber: (_ number: String?, _ computer: String) -> Void) async throws -> (computer: Computer, known: Bool) {
    if let code = HomeKeys(code: text) {
      guard isNear(code.base.host() ?? "") else { throw LinkError(message: "This code names an address that isn't on a home network.", code: "code") }
      // Two computers can have the same address, each on a network of its own. Which of them somebody was paired with nobody can tell from here, so
      // its keys stay, unless it has said itself that they are good for nothing.
      let there = computers.filter { if case .home(let k) = $0.entry.keys { k.base == code.base } else { false } }
      if let known = there.first(where: \.live) { return (known, true) }
      let new = try keep(Entry(name: "", keys: .home(try await HomeLink.pair(code, name: name))))
      for old in there where !old.link.paired { together(with: old).forEach(drop) }
      return (new, false)
    }
    guard let code = PairCode(text) else {
      throw LinkError(message: "This isn't a slash-rc code. Type /slash-rc pair or /slash-rc cloud pair on your computer for one.", code: "code")
    }
    let old = whose(code)
    if let old, old.live, !old.isGuest { return (old, true) }
    do { return (try await join(code, instead: old, patience: patience, onNumber: onNumber), false) } catch let e as LinkError where e.code == "away" && code.computer != nil && patience == .zero {
      throw LinkError(message: "That computer is in no slash-rc account yet. Open the link that it shows below the code, and sign in there. Then scan the code once more.", code: "offline")
    }
  }

  /// Pairs through Cloud. `from`: a tap in this app has brought the code, over that way at home. `patience`: how long the computer may take to the relay.
  func join(_ code: PairCode, from home: Computer? = nil, instead old: Computer?, owner: String? = nil, patience: Duration = .zero, onNumber: (_ number: String?, _ computer: String) -> Void) async throws -> Computer {
    let begun = ContinuousClock.now
    while true {
      do { return try await join(code, from: home, instead: old, owner: owner, onNumber) } catch let e as LinkError where e.code == "away" && .now < begun + patience { try await Task.sleep(for: .seconds(1)) }
    }
  }

  private func join(_ code: PairCode, from home: Computer?, instead old: Computer?, owner: String?, _ onNumber: (_ number: String?, _ computer: String) -> Void) async throws -> Computer {
    let me = halves[code.id] ?? CloudPairing.Half()
    halves[code.id] = me
    let relay = if let relay = relay.flatMap(RelayAddress.init) { relay } else { try await CloudPairing.relay(for: code) }
    let new = try await CloudPairing(code, relay: relay, name: name, as: me).pair(onNumber: onNumber) { [self] keys, computer in
      if let home, !computers.contains(where: { $0 === home }) { throw CancellationError() } // somebody has unpaired it meanwhile
      var entry = Entry(name: owner.map { "@\($0)" } ?? computer, keys: .cloud(keys), from: home?.id)
      entry.owner = owner
      return try keep(entry, instead: old)
    }
    halves[code.id] = nil
    return new
  }

  /// `instead`: the old pairing with the same computer, which has proved that it is that one. It goes once the new one works.
  private func keep(_ entry: Entry, instead old: Computer? = nil) throws -> Computer {
    let id = randomId()
    var entry = entry
    entry.since = .now
    do { try store.save(Data(entry.json.bytes), as: id) } catch { throw LinkError(message: "This phone couldn't keep its keys, so it isn't paired. Unlock it and get a new code on your computer.", code: "keys") }
    let new = add(id, entry)
    if let old { retire(old, for: new) }
    return new
  }

  /// One way to a computer goes, and another one stays.
  func retire(_ old: Computer, for new: Computer) {
    move(from: old, to: new)
    drop(old)
  }

  /// What was written there goes along, and so does the session on screen if the other way is connected. The screen goes first: words that come back go
  /// to wherever their session is open.
  func move(from old: Computer, to new: Computer) {
    let front = front(of: new), to = front === old ? new : front
    if let open = conversation, open.computer === old {
      if let way = [to, new].first(where: { $0.live && $0.shares(open.id) }) { old.goOn(over: way) } else { place = nil }
    }
    old.handOver(to: to)
  }

  @discardableResult
  package func add(_ id: String, _ entry: Entry) -> Computer {
    let c = Computer(id: id, entry)
    c.onToast = { [weak self] in self?.show($0) }
    c.onChange = { [weak self, weak c] in if let c { self?.changed(c) } }
    c.onHello = { [weak self, weak c] in
      if let c {
        self?.bell?.tell(c)
        if !c.isGuest { self?.connections(of: c).hears() } // a guest hears nothing of that
      }
      self?.goOn()
    }
    c.onConnections = { [weak self, weak c] in if let c { self?.connections(of: c).hears() } }
    c.onWay = { [weak self] in self?.goOn() }
    c.partner = { [weak self, weak c] in c.flatMap { self?.partner(of: $0) } }
    c.onCloud = { [weak self, weak c] in if let c { self?.heard($0, by: c, isWhole: $1) } }
    c.onEnd = { [weak self, weak c] in if let c { self?.ended(c) } }
    c.onBack = { [weak self, id] sid in if let self, let place, place.session == sid, place.computer != id { takeWords(to: place) } }
    c.whoHas = { [weak self] picture, sid in self?.computers.first { $0.has(picture, in: sid) } }
    if hurried { c.link.random = { 0 } }
    c.link.setVisible(visible)
    computers.append(c)
    arrange()
    onAdded(c)
    return c
  }

  private func arrange() { computers.sort { ($0.name.lowercased(), $0.order, $0.id) < ($1.name.lowercased(), $1.order, $1.id) } }

  /// A computer has a new name, or this phone isn't paired with it any more.
  private func changed(_ c: Computer) {
    arrange()
    if c.link.paired { save(c.entry.json, as: c.id) } else { remove(c.id) }
  }

  /// Returns whether it could be kept.
  @discardableResult
  func save(_ json: JSON, as id: String) -> Bool { (try? store.save(Data(json.bytes), as: id)) != nil }
  func remove(_ id: String) { try? store.remove(id) }

  /// Something else that has to outlast the app, by its name there. Null: nothing.
  func kept(_ entry: String) -> JSON { (try? store.entries()[entry]).flatMap { try? JSON(Bytes($0)) } ?? .null }
  func keep(_ it: JSON, as entry: String) -> Bool {
    if !it.isNull { return save(it, as: entry) }
    remove(entry)
    return true
  }

  func drop(_ c: Computer) {
    c.link.stop()
    c.close()
    remove(c.id)
    computers.removeAll { $0 === c }
  }

  /// Ends the pairing with a computer, here and there. Two ways that belong together end together there, over whichever is open.
  public func unpair(_ c: Computer) async {
    let ways = together(with: c)
    if let way = ways.first(where: \.live) ?? ways.first(where: \.link.paired) {
      let rings = ways.contains { $0.entry.ring != nil }
      do { try await way.link.unpair() } catch {
        let isStrange = (error as? LinkError)?.code == "unpaired" // whoever is at its address, that isn't its own word
        if let owner = c.owner { show(Toast(title: "Removed", text: "@\(owner)'s computer couldn't be reached, so it may still list this phone.\(rings ? " Until it hears of this it can still ring this iPhone while notifications are on, for 45 days at most." : "")")) } else { show(Toast(
          title: isStrange ? "Removed" : "Unpaired here only",
          text: "\(isStrange ? "If \(c.name) still lists this phone, remove it there too" : "\(c.name) couldn't be reached. Remove this phone there too"): ~/.slash-rc/slash-rc devices, then unpair and its id.\(rings ? " Until then it can still ring this iPhone while notifications are on, for 45 days at most." : "")", isError: !isStrange)) }
      }
    }
    ways.forEach(drop)
  }
}

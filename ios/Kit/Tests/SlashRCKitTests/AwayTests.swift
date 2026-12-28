import Foundation
import Testing
@testable import SlashRCKit

/// The connections are played here: what a computer says, and when it is gone. The tap itself is tried by ios/test/away.test.mjs, against a computer
/// that is made up and against a real one with a relay.
@Suite("a computer that this phone uses away from home as well") @MainActor struct AwayTests {
  let store = MemoryKeys(), phone: Phone, near: Computer

  init() {
    phone = Phone(name: "Phone", keys: store)
    near = phone.add("n", home)
  }

  private func through(_ from: String?, _ id: String = "bbbbbbbbbbbb", room: String = "R") -> Entry {
    Entry(name: "studio", keys: .cloud(CloudKeys(relay: "wss://relay.example.org/v1", origin: "https://app.example.org", room: room, id: id, key: .random(32), route: .random(32), peer: .random(32), psk: .random(32))), from: from)
  }
  /// The way that a tap at home has made.
  private func far() -> Computer { phone.add("f", through("n")) }
  private func connect(_ c: Computer, as name: String = "studio", cloud: JSON? = nil, _ sessions: String...) {
    c.link.onStatus(Link.Status(state: .live))
    c.link.onEvent("hello", ["computer": .text(name), "sessions": .list(sessions.map { ["sid": .text($0), "online": true, "state": "idle"] }), "cloud": cloud ?? .null])
  }
  private func lose(_ c: Computer, _ code: String = "", _ detail: String = "") { c.link.onStatus(Link.Status(state: .down, detail: detail, code: code)) }
  private func cloud(on: Bool, mine: Bool, _ state: String = "on", _ text: String = "") -> JSON { ["on": .bool(on), "mine": .bool(mine), "state": .text(state), "text": .text(text)] }
  private var on: JSON { cloud(on: true, mine: true) }
  private var off: JSON { cloud(on: false, mine: false, "off") }
  private var rows: [String] { phone.rows.map { "\($0.session.id) \($0.computer.way)" }.sorted() }
  private var kept: [String: Entry] { store.entries().compactMapValues { (try? JSON(Bytes($0))).flatMap(Entry.init) } }

  @Test("what belongs together is kept with the keys, and an entry from before has none of it") func entries() throws {
    var one = home
    one.cloud = Cloud(["on": true, "mine": false, "state": "down", "text": "Your computer is offline."])
    #expect(try Entry(JSON(one.json.bytes))?.cloud == Cloud(isOn: true, isMine: false)) // and not how it was connected then
    let two = through("n")
    #expect(try Entry(JSON(two.json.bytes)) == two)
    #expect(try Entry(JSON(home.json.bytes))?.cloud == nil && Entry(JSON(through(nil).json.bytes))?.from == nil)
    for none in [.null, [:], ["on": "yes"], []] as [JSON] { #expect(Cloud(none) == nil) }
    #expect(Cloud(["on": true, "text": .text(String(repeating: "long ", count: 900) + "\u{202E}")])!.text.count <= 300)
  }

  @Test("two ways that belong together are one computer, whatever it calls itself on them") func one() {
    let far = far()
    connect(near, "both", "near")
    connect(far, as: "laptop", "both", "far")
    #expect(rows == ["both home", "far cloud", "near home"])
    #expect(phone.machines.map(\.id) == ["n"] && phone.headings.map(\.id) == ["n"] && phone.rows(phone.rows, of: far).count == 3)
    #expect([near, far].map(phone.mark) == [nil, nil] && !phone.hasOtherWay(near) && !phone.hasOtherWay(far))
    lose(near)
    #expect(rows == ["both cloud", "far cloud", "near home"] && phone.headings.map(\.id) == ["f"] && !phone.isSpare(near))
    #expect(phone.isSame(Place(computer: "n", session: "s"), Place(computer: "f", session: "s")) && !phone.isSame(Place(computer: "n", session: "s"), Place(computer: "f", session: "t")))
    // Another one of the same name is another computer.
    let other = phone.add("o", Entry(name: "laptop", keys: .home(HomeKeys(base: URL(string: "http://192.0.2.8:9480")!, id: "cccccccccccc", key: .random(32)))))
    #expect(phone.machines.map(\.id) == ["o", "n"] && phone.headings.map(\.id) == ["o", "f"] && [far, other].map(phone.mark) == ["slash-rc Cloud", "Home network"])
  }

  @Test("the way that is shown for both is the one that is connected, or that can say why none is") func front() {
    let far = far()
    func front() -> String { phone.front(of: near) === phone.front(of: far) ? phone.front(of: near).id : "two" }
    connect(near, cloud: on)
    #expect(front() == "n")
    connect(far)
    #expect(front() == "n")
    lose(near)
    #expect(front() == "f")
    lose(far, "away")
    #expect(front() == "f") // it is what counts away from home
    near.link.onStatus(Link.Status(state: .refused))
    #expect(front() == "n")
    #expect(phone.front(of: phone.add("o", through(nil))).id == "o")
  }

  @Test("how it stands, in words") func words() {
    func away(_ c: Computer? = nil) -> Phone.Away? { phone.away(of: c ?? near) }
    #expect(away() == nil)
    connect(near) // an older slash-rc, or one without Cloud
    #expect(away() == nil && phone.offer == nil)
    connect(near, cloud: off)
    #expect(away()?.state == .off && away()?.words == "This iPhone reaches studio only on your home network. Away from home it takes slash-rc Cloud or your own VPN.")
    #expect(phone.offer === near && away()?.isHome == true && away()?.isReady == true)
    connect(near, cloud: cloud(on: true, mine: false))
    #expect(away()?.state == .off && away()?.words == "Your other phone uses studio away from home already. This iPhone reaches it only on your home network.")
    connect(near, cloud: on)
    #expect(away()?.state == .off) // the computer says so, but the keys for it aren't here
    connect(near, cloud: off)
    lose(near)
    #expect(away()?.words == "This iPhone reaches studio only on your home network. Away from home it takes slash-rc Cloud or your own VPN. You can turn this on the next time you're home." && away()?.isReady == false)
    let far = far()
    connect(near, cloud: on)
    #expect(away()?.state == .on && away(far) == away() && away()?.words == "On. This iPhone reaches studio from anywhere, as long as it's awake and online." && phone.offer == nil)
    near.link.onEvent("cloud", cloud(on: true, mine: true, "refused", "slash-rc Cloud has no room for your computer right now. It keeps trying."))
    #expect(away()?.state == .on && away()?.words == "On. slash-rc Cloud has no room for your computer right now. It keeps trying.")
    lose(near)
    #expect(away()?.words == "On. This iPhone reaches studio from anywhere, as long as it's awake and online." && away()?.isHome == false && away()?.isReady == false)
    connect(far, cloud: on)
    #expect(away()?.isHome == false && away()?.isReady == true)
    let other = phone.add("o", through(nil, "cccccccccccc", room: "S"))
    connect(other)
    #expect(away(other) == nil) // somebody has let it in with a number, and it stays as it is
  }

  @Test("a computer that is paired both ways one by one is two, and the tap would show more than now") func separate() {
    phone.add("o", through(nil))
    connect(near, cloud: off)
    #expect(phone.machines.count == 2 && phone.hasOtherWay(near) && phone.offer == nil)
    #expect(phone.away(of: near)?.words == "Away from home this iPhone reaches only what you share with /slash-rc cloud. With this it's every session you share.")
  }

  @Test("if it was turned off at the computer, that way goes as soon as home says so, and what was written there comes along") func gone() {
    let far = far()
    connect(near, cloud: on, "s")
    connect(far, "s")
    phone.place = Place(computer: "f", session: "s")
    phone.conversation!.draft = "Half a sentence"
    near.link.onEvent("cloud", off) // an event can be older than the tap that turned it on
    #expect(phone.computers.count == 2)
    connect(near, cloud: off, "s")
    #expect(phone.computers.map(\.id) == ["n"] && kept.keys.sorted() == ["n"] && kept["n"]?.cloud == Cloud(isOn: false, isMine: false))
    #expect(phone.place == Place(computer: "n", session: "s") && phone.conversation?.draft == "Half a sentence")
  }

  @Test("turned off is only that way, and unpaired is both") func bye() {
    var far = far()
    connect(near, cloud: on, "s")
    connect(far, cloud: on, "s")
    far.link.lost("off")
    #expect(phone.computers.map(\.id) == ["n"] && near.link.paired && phone.away(of: near)?.state == .off && rows == ["s home"])
    far = self.far()
    connect(near, cloud: on, "s")
    connect(far, cloud: on, "s")
    far.link.lost("revoked")
    #expect(!near.link.paired && !far.link.paired && phone.away(of: near) == nil && phone.trouble(of: near) == "This phone was unpaired on the computer." && rows.isEmpty)
    #expect(phone.machines.count == 1)
  }

  @Test("turned off while the phone is away, what was written there is at home") func left() {
    let far = far()
    connect(near, cloud: on, "s")
    connect(far, cloud: on, "s")
    lose(near)
    phone.place = Place(computer: "f", session: "s")
    phone.conversation!.draft = "Half a sentence"
    far.link.lost("off")
    #expect(phone.conversation == nil && near.drafts["s"]?.words == "Half a sentence")
    connect(near, cloud: off, "s")
    #expect(near.drafts["s"]?.words == "Half a sentence")
    phone.place = Place(computer: "n", session: "s")
    #expect(phone.conversation?.draft == "Half a sentence")
  }

  @Test("a pairing that ends at home takes the way through Cloud with it") func unpaired() {
    let far = far()
    connect(near, cloud: on)
    lose(far, "away")
    near.link.lost("revoked")
    #expect(!far.link.paired && phone.trouble(of: far) == "This phone was unpaired on the computer.")
  }

  @Test("a way through Cloud that was paired with a number goes on by itself") func alone() {
    let own = phone.add("o", through(nil))
    connect(near, cloud: off, "s")
    connect(own, "s")
    near.link.lost("revoked")
    #expect(own.link.paired && own.live && rows == ["s cloud"])
  }

  @Test("what is said while a computer can't be reached") func trouble() {
    let blunt = "Couldn't reach your computer. Is it awake, and is this phone on the same Wi-Fi?"
    connect(near)
    #expect(phone.trouble(of: near) == nil)
    lose(near, "network", blunt)
    #expect(phone.trouble(of: near) == "\(blunt) Away from home it takes slash-rc Cloud or your own VPN." && !phone.isResting(near))
    phone.isOut = true
    #expect(phone.trouble(of: near) == "This iPhone reaches studio only at home. Away from home it takes slash-rc Cloud or your own VPN." && phone.isResting(near))
    connect(near, cloud: off)
    lose(near, "network", blunt)
    #expect(phone.trouble(of: near) == "This iPhone reaches studio only at home. Back there, turn on “Use it away from home” in Settings.")
    phone.isOut = false
    #expect(phone.trouble(of: near) == "\(blunt) To reach it from elsewhere, turn on “Use it away from home” in Settings the next time you're home.")
    lose(near, "blocked", "This phone keeps slash-rc off the local network.")
    #expect(phone.trouble(of: near) == "This phone keeps slash-rc off the local network." && !phone.isResting(near))

    let far = far()
    connect(near, cloud: on)
    lose(near, "network", blunt)
    lose(far, "away", "Your computer isn't connected to slash-rc Cloud.")
    for c in [near, far] { #expect(phone.trouble(of: c) == "studio isn't connected. It is while it's awake and online, with a session shared with /slash-rc. “Use it away from home” may also have been turned off there." && phone.isResting(c)) }
    lose(far, "network", "Can't reach the relay. Is this phone online?")
    #expect(phone.trouble(of: near)?.hasPrefix("Can't reach the relay.") == true && !phone.isResting(near))
    connect(far, cloud: on)
    #expect(phone.trouble(of: near) == "This session is shared only at home." && phone.trouble(of: far) == nil)
  }

  @Test("with a number, what is said of a way through Cloud stays as it was") func number() {
    let own = phone.add("o", through(nil))
    lose(own, "away", "Your computer isn't connected to slash-rc Cloud.")
    #expect(phone.trouble(of: own) == own.trouble && !phone.isResting(own))
    lose(near, "network", "Couldn't reach your computer.")
    #expect(phone.trouble(of: near) == "Couldn't reach your computer.") // there is another way to it
  }

  @Test("what can go wrong with a tap, without a word of a code or of typing, and with what to do") func problems() {
    let said: [(code: String, why: String, message: String)] = [
      ("away", "", "x"), ("refused", "replaced", "x"), ("refused", "room", "x"), ("refused", "expired", "x"), ("refused", "used", "x"), ("refused", "drops", "x"), ("tampered", "", "x"), ("answer", "", "x"), ("keys", "", "x"),
      ("restart", "", "The relay is starting again."), ("busy", "", "The relay is busy."), ("limit", "", "That was too much."), ("network", "", "The connection was lost."),
    ]
    var all: Set<String> = []
    for (code, why, message) in said {
      let e = LinkError(message: message, code: code, data: ["k": "refused", "why": .text(why)]).untyped("studio")
      #expect(e.message.contains(/ry again| then try again|Tell whoever/) && !e.message.contains(/\bcode\b(?! from| at)|[Tt]ype|[Ss]can|\/slash-rc/), "\(e.message)")
      all.insert(e.message)
    }
    #expect(all.count == 11) // the three that say nothing more than no are one
    #expect(LinkError(message: "This phone has no internet connection.", code: "network").untyped("studio").message == "This phone has no internet connection.")
  }
}

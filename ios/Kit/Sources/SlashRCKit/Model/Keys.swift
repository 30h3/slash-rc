import Foundation

/// What this phone has for one computer at home: where it is, the phone's id there, and the key they share. A pairing code is the
/// same thing with an id and a key of its own.
package struct HomeKeys: Sendable, Equatable {
  package var base: URL
  package let id: String
  package let key: Bytes

  package init(base: URL, id: String, key: Bytes) { (self.base, self.id, self.key) = (base, id, key) }

  /// The code in a link from the computer's screen. Its fragment never leaves the phone.
  package init?(code text: String) {
    guard let m = text.firstMatch(of: /(https?:\/\/[^\/\s#?]+)[^\s#?]*#p=([A-Za-z0-9_\-]{8,24})\.([A-Za-z0-9_\-]{43})(?![A-Za-z0-9_\-])/), let base = address(m.1), let key = Bytes(b64u: String(m.3)) else { return nil }
    (self.base, id, self.key) = (base, String(m.2), key)
  }
}

/// What this phone has for one computer behind a relay: the computer's room there, this phone's own two keys, the computer's, and
/// one that both have.
package struct CloudKeys: Sendable, Equatable {
  package let relay: String
  package let origin: String // where the app for that relay lives, which the relay asks for
  package let room: String
  package let id: String
  package let key: Bytes
  package let route: Bytes
  package let peer: Bytes
  package let psk: Bytes
}

package enum Keys: Sendable, Equatable {
  case home(HomeKeys), cloud(CloudKeys)
  case demo // a made-up computer, which needs none and is kept nowhere
}

/// What a computer says of slash-rc Cloud to this app: whether some phone uses it away from home, let in by a tap there, whether this one does, and
/// how the computer is connected to the relay, in its own words.
package struct Cloud: Sendable, Equatable {
  package var isOn: Bool, isMine: Bool
  package var state = "", text = ""
  package var signIn = "" // the account service where somebody has to sign in first, for as long as that is so

  package init(isOn: Bool, isMine: Bool) { (self.isOn, self.isMine) = (isOn, isMine) }
  /// Nil if Cloud isn't set up there, or slash-rc is older than this.
  package init?(_ d: JSON) {
    guard let on = d["on"].bool else { return nil }
    (isOn, isMine, state, text, signIn) = (on, d["mine"].bool == true, d["state"].text ?? "", d["text"].text?.line(300) ?? "", d["signIn"].text?.cut(300) ?? "")
  }

  /// What holds until the computer says something else, and how it is connected doesn't.
  var kept: Cloud { Cloud(isOn: isOn, isMine: isMine) }
  var json: JSON { ["on": .bool(isOn), "mine": .bool(isMine)] }
}

/// One computer in the key store.
package struct Entry: Sendable, Equatable {
  package var name: String
  package var keys: Keys
  package var since: Date? // when they were paired. What was kept before this app wrote that down doesn't have it
  package var ring: Bell.Ring? // what it has to ring this phone with
  package var cloud: Cloud? // of a way at home: what the computer said last of the other one
  package var met: [String]? // the phones that are paired with it and that somebody has seen here, by their ids there
  package var from: String? // of a way through Cloud that was made by a tap at home: the name of that entry here. The two belong together

  package var owner: String? // the user name of whoever has let this phone in as a guest. Nil: it is the person's own computer
  package var seen: [String]? // of what it says about who was let in, what somebody has seen here, by kind, name and time

  package init(name: String, keys: Keys, since: Date? = nil, from: String? = nil) { (self.name, self.keys, self.since, self.from) = (name, keys, since, from) }

  package var json: JSON {
    let since = since.map { JSON(Int($0.timeIntervalSince1970 * 1000)) } ?? .null, ring = ring?.json ?? .null, met = met.map { JSON.list($0.map { .text($0) }) } ?? .null, seen = seen.map { JSON.list($0.map { .text($0) }) } ?? .null
    return switch keys {
    case .home(let k):
      [
        "v": 1, "way": "home", "name": .text(name), "since": since, "ring": ring, "met": met, "seen": seen, "cloud": cloud?.json ?? .null, "base": .text(k.base.absoluteString), "id": .text(k.id), "key": .text(k.key.b64u),
      ]
    case .cloud(let k):
      [
        "v": 1, "way": "cloud", "name": .text(name), "since": since, "ring": ring, "met": met, "from": JSON(from), "owner": JSON(owner), "seen": seen, "relay": .text(k.relay), "origin": .text(k.origin), "room": .text(k.room), "id": .text(k.id),
        "key": .text(k.key.b64u), "route": .text(k.route.b64u), "peer": .text(k.peer.b64u), "psk": .text(k.psk.b64u),
      ]
    case .demo: .null
    }
  }

  package init?(_ d: JSON) {
    guard d["v"].int == 1, let id = d["id"].text, let key = Bytes(key: d["key"].text) else { return nil }
    (name, since, ring, met, cloud, from) = ((d["name"].text ?? "").brief, d["since"].time, Bell.Ring(d["ring"]), d["met"].isNull ? nil : d["met"].list.compactMap(\.text), Cloud(d["cloud"]), d["from"].text)
    (owner, seen) = (d["owner"].text, d["seen"].isNull ? nil : d["seen"].list.compactMap(\.text))
    if d["way"].text == "home", let base = d["base"].text.flatMap(URL.init(string:)) {
      keys = .home(HomeKeys(base: base, id: id, key: key))
    } else if let relay = d["relay"].text, let origin = d["origin"].text, let room = d["room"].text, let route = Bytes(key: d["route"].text), let peer = Bytes(key: d["peer"].text), let psk = Bytes(key: d["psk"].text) {
      keys = .cloud(CloudKeys(relay: relay, origin: origin, room: room, id: id, key: key, route: route, peer: peer, psk: psk))
    } else { return nil }
  }
}

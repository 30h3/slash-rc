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

/// One computer in the key store.
package struct Entry: Sendable, Equatable {
  package var name: String
  package var keys: Keys
  package var since: Date? // when they were paired. What was kept before this app wrote that down doesn't have it
  package var ring: Bell.Ring? // what it has to ring this phone with

  package init(name: String, keys: Keys, since: Date? = nil) { (self.name, self.keys, self.since) = (name, keys, since) }

  package var json: JSON {
    let since = since.map { JSON(Int($0.timeIntervalSince1970 * 1000)) } ?? .null, ring = ring?.json ?? .null
    return switch keys {
    case .home(let k): ["v": 1, "way": "home", "name": .text(name), "since": since, "ring": ring, "base": .text(k.base.absoluteString), "id": .text(k.id), "key": .text(k.key.b64u)]
    case .cloud(let k):
      [
        "v": 1, "way": "cloud", "name": .text(name), "since": since, "ring": ring, "relay": .text(k.relay), "origin": .text(k.origin), "room": .text(k.room), "id": .text(k.id),
        "key": .text(k.key.b64u), "route": .text(k.route.b64u), "peer": .text(k.peer.b64u), "psk": .text(k.psk.b64u),
      ]
    case .demo: .null
    }
  }

  package init?(_ d: JSON) {
    guard d["v"].int == 1, let id = d["id"].text, let key = Bytes(key: d["key"].text) else { return nil }
    (name, since, ring) = ((d["name"].text ?? "").brief, d["since"].time, Bell.Ring(d["ring"]))
    if d["way"].text == "home", let base = d["base"].text.flatMap(URL.init(string:)) {
      keys = .home(HomeKeys(base: base, id: id, key: key))
    } else if let relay = d["relay"].text, let origin = d["origin"].text, let room = d["room"].text, let route = Bytes(key: d["route"].text), let peer = Bytes(key: d["peer"].text), let psk = Bytes(key: d["psk"].text) {
      keys = .cloud(CloudKeys(relay: relay, origin: origin, room: room, id: id, key: key, route: route, peer: peer, psk: psk))
    } else { return nil }
  }
}

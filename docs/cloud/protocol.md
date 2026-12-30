# slash-rc Cloud protocol, version 1

Three layers, each with its own job and keys:

1. **Relay admission**: who may open which socket (Ed25519 signatures over a fresh challenge).
2. **End-to-end channel**: Noise between the phone and the daemon, inside the relayed bytes.
3. **Application**: the same small API that local mode uses, in typed envelopes.

Text in `code` is literal. `b64u` is base64url without padding.

## 1. Relay

`wss://relay.<domain>/v1`, subprotocol `slash-rc.v1`, compression off. The `Host` header must match exactly. A connection
with an `Origin` header must carry exactly the app's origin and may only be a phone; one without may only be a computer.

A computer's **room id** is the first 16 bytes of `SHA-256("slash-rc room v1" ‖ 0x00 ‖ public key)`, b64u (22 characters). Only the
holder of that Ed25519 key can open the room.

```
relay  → {"t":"hello","v":1,"n":<24 random bytes>}
client → {"t":"auth","as":"host"|"link"|"phone"|"pair","room":…,"key":<public key>,"sig":…,"c"?:…,"invite"?:…}
relay  → {"t":"ok"}   or a close code
```

For a `host` the answer also says how many phones it may list: `{"t":"ok","phones":8}`.

`sig` signs `"slash-rc relay v1"`, `as`, the relay's host name **as the client knows it**, `room`, `n` and `c` (or an empty
string), joined with a zero byte. A signature is therefore good for one connection to one relay in one role.

| `as` | Who | Admitted when |
|---|---|---|
| `host` | the daemon's control connection | the key matches the room id, and the relay's admission mode allows it |
| `link` | the daemon's data connection for one phone | as `host`, and `c` names a call that is waiting in that room |
| `phone` | a paired phone | the room is open and lists this key |
| `pair` | a phone with a QR code | the room is open and its pairing key is this one |

The host sends its whole access list, and sends it again after every reconnect, so the relay stores nothing durable:

```
host  → {"t":"acl","seq":7,"phones":[<key>…],"pair":{"key":<key>,"ttl":<seconds>}|null}
relay → {"t":"ack","seq":7}
```

A key that disappears from the list loses its open connections at once. At most three connections at a time may use a
pairing key; a paired phone has one, and the newest counts.

When a phone is admitted, the relay sends the host `{"t":"call","c":<id>,"as":"phone"|"pair","key":…}`. The host answers with a new
`link` connection for `c` (or `{"t":"drop","c":…}`). The relay then sends both sides `{"t":"open"}` and from there
forwards **binary** frames unchanged, in both directions, until either side closes.

| Close code | Meaning |
|---|---|
| 4400 | malformed or unexpected message |
| 4401 | not authenticated in time, or a bad signature |
| 4403 | the relay isn't accepting this computer (closed, or an invite is needed) |
| 4404 | unavailable: the computer isn't connected **or** doesn't accept this key. One answer for both, on purpose |
| 4408 | too slow |
| 4409 | replaced by a newer connection |
| 4429 | over a limit |
| 4430 | as many computers as one invite, or in mode `open` one network, may have are connected already |
| 1013 | full: every place is taken |
| 1001 | the relay is restarting: reconnect with jitter |
| 1013 | overloaded: try again later |

## 2. End-to-end channel

[Noise](https://noiseprotocol.org/noise.html) revision 34 with X25519, ChaCha20-Poly1305 and SHA-256, from the @noble libraries.
The phone is the initiator.

| | Handshake | Keys |
|---|---|---|
| Pairing | `Noise_XXpsk0_25519_ChaChaPoly_SHA256` | psk from the QR code |
| Every later connection | `Noise_KKpsk0_25519_ChaChaPoly_SHA256` | both static keys, and a psk created at pairing |

The phone's first frame starts with two clear bytes, version (`0x01`) and purpose (`0x01` pairing, `0x02` session). The prologue is
`"slash-rc e2e v1"`, purpose (`pair` or `session`), relay host name, room id and device id (empty when pairing), joined with a zero byte. A
different version, relay, room, device or purpose on either side makes the handshake fail.

The computer treats a connection as a phone, and changes any state, only after the first transport message opens: a
replayed first handshake message gets no further than that.

**Frames.** Each transport message is one WebSocket frame of at most 65,535 bytes. Its plaintext is
`flags (1) ‖ padding length (2, big endian) ‖ data ‖ zero padding`; flag bit 0 marks the last fragment, other bits must be zero.
Data is at most 60,000 bytes per frame. Padding rounds up to 256 bytes, and above that by the Padmé rule (at most 12%).
A reassembled message is one JSON object. Any failure to open, parse or fit closes the connection.

Messages to the computer are at most 256 KiB, messages to the phone at most 8 MiB. Only the last fragment of a message may
be shorter than 60,000 bytes, so nothing is made of countless empty frames.

[Pictures](../sync.md#pictures) go to the computer in pieces of 40,000 bytes. Each is a message of its own and waits for the answer to the one before,
so everything else gets through in between, and the relay's limits slow a picture down without cutting anything off.

### Pairing

The QR code is `https://app.<domain>/#c=1.<room id>.<secret>`; the secret is 32 random bytes and only ever travels in the
fragment. From it, with HKDF-SHA-256 (salt `slash-rc pair v1`): the psk (info `psk`) and the seed of a one-time Ed25519 key for relay
admission (info `route`). A computer that is [in no account](#a-computer-in-no-account) yet has one more part in its code.

1. The phone connects as `pair` and runs the XX handshake. Message 2 carries `{"name","v"}`, the computer's name and version;
   message 3 `{"name","ua","route"}`, the phone's name, browser and new relay key.
2. The first phone to finish claims the code. Another phone with the same code is refused. A phone that loses its connection
   may come back with the same static key, which gives a new number.
3. The computer proves that it made the code: it sends its relay key, whose hash is the room id in the QR code, and signs
   `"slash-rc computer v1" ‖ 0x00 ‖ h` with it, where `h` is the hash of this handshake. A phone that doesn't get that stops here.
4. The two compare a short code that also covers `h`:
   computer → `commit = SHA-256("slash-rc sas commit v1" ‖ Nc)`, along with its proof; phone → `Np`; computer → `Nc`, which the phone
   checks. Code = the first 8 bytes of `SHA-256("slash-rc sas v1" ‖ h ‖ Np ‖ Nc)` as a number, modulo 1,000,000.
5. The phone shows the code. The person types it on the computer (`/slash-rc confirm` or `slash-rc confirm`). The computer never shows or returns it. Three
   wrong tries, or 10 minutes, cancel the pairing.
6. The computer stores the phone (static key, relay key, a fresh psk, and that it is [the person's own](threat-model.md#a-phone-of-your-own)) and sends it the psk and its device id. Once the phone
   says it has them, the pairing key leaves the relay, and the phone reconnects with KK. A phone that never got its keys is
   forgotten when the code expires.

```
computer → {"k":"commit","c":…,"room":{"key":…,"sig":…}}   phone → {"k":"nonce","n":…}   computer → {"k":"reveal","n":…}
computer → {"k":"paired","device":{…},"psk":…}   phone → {"k":"stored"}
computer → {"k":"refused","why":"used"|"tries"|"expired"|"replaced"|"drops"|"room"}
```

`room`: the computer couldn't write the phone down, for example because its disk is full.

**Somebody in the middle who also has the QR code** can't play the computer: the proof takes the computer's key, and the one it makes
for them is good for their own connection only. So nothing they send reaches the phone's screen. They can knock as a phone and
work out the number the computer waits for, as any phone can. That gets them in only if the person types that number, and the
person's own phone never shows it: it shows its own, which is the same by one chance in a million per attempt. Attempts are few: a
code takes six connections, and a phone goes on by itself five times after a dropped one.

### A computer in no account

Where the relay takes only the computers of people with an account, a computer that is in none can't connect yet. It shows its code all the same, with the first
eight characters of its key at the [account service](../accounts.md) as a third part: `https://app.<domain>/#c=1.<room id>.<secret>.<key>`. An app that
doesn't know that part leaves it out. A phone that is signed in to an account can bring the computer in:

```
claim = b64u(HKDF-SHA-256(secret, salt "slash-rc pair v1", info "claim", 32 bytes))       hash = b64u(SHA-256(the 43 characters of claim))
phone    → account service: POST /v1/claims {"hash":…,"key":<the third part>}            once its person said yes
computer → account service: POST /v1/computers {…,"claim":…}                            every 3 seconds, until it is in
```

1. The app asks its person first: "Add amber falcon to octocat's account?" The computer shows the same [two words](../accounts.md#signing-in-and-adding-a-computer).
   They come from the first two bytes of its key, so the phone has them from the code.
2. Whoever says a claim first has it. The service lets only a computer in with it whose key begins as the phone said.
3. The computer gets a pass, connects to the relay, and the phone goes on to pair, by the same code and with the number, as above. That code is over like
   any other: once a phone has come in with it, after 10 minutes, or when somebody types `/slash-rc cloud leave`.

The service learns nothing about the psk or the pairing key: the three are separate outputs of HKDF. And being in an account lets no phone in.

### By a tap at home

slash-rc's iPhone app has a button at home, **Use it away from home**. It lets the app in here as well, by the same handshakes and without the number:
the computer makes the code for that one phone and gives it to it over their sealed connection at home, so nobody else can have seen it.

```
app      → POST /api/cloud {"on":true,"have"?:<its device id here>,"pass"?:"rc1.…","claim"?:<from the account service>}
computer → {"code":"https://app.<domain>/#c=1.<room id>.<secret>","expires":<ms>}   or {"on":true}: it is in already, as `have`
app      → POST /api/cloud {"on":false}   on either way          computer → {"on":false}
```

- **Who.** A phone that said `"app":"ios"` in its sealed request when it was paired at home, on its open connection there, from an address that may pair and
  isn't this computer's own. [Why not a browser](threat-model.md#one-tap-in-the-iphone-app).
- **Pairing** goes as above up to `reveal`, and then on to step 6 at once. The app shows no number for a code that it has just asked for itself. For any other
  it always does. The code is good for 3 minutes.
- **An account.** Where the relay takes only the computers of people with an account, a computer that is in none answers 409 `pass`: the app has
  the person sign in, has the [account service](../accounts.md) make a claim, and asks again with it. If the computer was showing [a code to sign in
  with](#a-computer-in-no-account), that one is over then. A computer that is in an account needs no claim.
  With one all the same, while it is in somebody else's account, it answers 409 `taken`, with whose account and the way out in its words: a claim
  takes no computer out of an account.
- **A tap makes no phone [the person's own](threat-model.md#a-phone-of-your-own)**, whatever else is in the request: the computer can't tell who holds that iPhone. For that it
  asks for a number, [`POST /api/own`](../sync.md#what-is-connected), and somebody types it at the computer. That is kept with its pairing at home, so it stays when this
  is turned off and on.
- **Nothing is on before the phone has said `stored`.** If it asks again before that got through, with `have`, that counts as well.
- **One phone, two ways.** The computer keeps it with `from`, its id at home, and by the name that it has there. `hello` has that id as well (`device.from`).
  It counts for as long as the phone is paired at home, and once it has new keys here, the ones before are gone. What it wrote or answered on one way
  is its own on the other.
- **What it sees**: the sessions shared at home, but for those that somebody took out with `/slash-rc cloud off`, and the ones shared with `/slash-rc cloud`.
  A phone that was let in with a number can open only the latter. [What else it hears of](../sync.md#what-is-connected).

How things stand the app hears in `hello`, in `GET /api/state` and by the event `cloud`, on both ways: `null` if this computer has no relay, else
`{ on, mine, state, text }`. A browser doesn't get it. `on`: some phone comes this way. `mine`: this one does. `state`: `on`, `off` (nothing is shared right
now), `connecting`, `down` or `refused`. `text`: the same in a sentence for somebody on a phone. As long as somebody has to sign in before this computer can
connect, there is `signIn` as well, the address of the [account service](../accounts.md) that it goes by, such as `https://account.slash-rc.ai`: the app can have
the person sign in there and bring a claim with the tap. It signs in only at the address that it was built with, whatever a computer names. With a relay of one's own
and no account service, or with a pass of one's own, `signIn` is never there.

| Refused with | |
|---|---|
| 403 `app`, `network` | It isn't the iPhone app. It doesn't come from home |
| 409 `setup` | This computer has no relay |
| 409 `late` | It didn't come on the app's open connection |
| 409 `pass`, `full`, `offline` | The relay wants an invite, or another one, or somebody has to sign in. It has no place. It can't be reached |
| 409 `over`, `many` | The account's time is over. It has as many computers as it takes |
| 409 `busy` | Somebody is pairing a phone with a number right now, and that code stays |
| 409 `replaced` | Another phone asked at the same moment |
| 409 `phones` | As many phones as a relay takes are in already |
| 507 `room` | This computer couldn't write its keys down |

### Revoking

At the computer, by the phone itself, or on another phone [that may do that](../sync.md#what-is-connected). The daemon deletes the device, tells it over the
open channel, closes its connections, drops its push subscription and pending answers, and sends the relay a list without its key. The daemon's own device list is the authority: a relay that
kept the old list would still end in a handshake that fails.

### Several computers in one app

An app that is paired with several computers has keys, a routing key and a connection for each of them, and nothing goes from one to another. In the web app:

- **Its pairings** are in the browser's storage: the first under `slash-rc.cloud`, where version 0.4.0 has its only one, and each further one under `slash-rc.cloud.<room id>`.
- **A session's address** is `#/s/<sid>` for the first computer and `#/s/<sid>@<room id>` for a further one: two computers can have a session with the same id.
- **Notifications.** A browser has one push subscription for each registration of a service worker, and a subscription is good for one computer's key. So each further
  computer has a registration of its own, with the scope `/c/<room id>/`, where no page ever is.

## 3. Application envelopes

One JSON object per message. `k` is its kind; an unknown kind is ignored, a malformed one closes the connection.

```
phone    → {"k":"open","app":<version>,"api":1,"watch":{"sid","epoch","c"}|null,"visible":true}
phone    → {"k":"req","id":<n>,"m":"GET"|"POST"|"DELETE","p":"/api/…","b":{…}}
computer → {"k":"res","id":<n>,"s":<status>,"b":{…}}
computer → {"k":"ev","e":"hello"|"session"|"gone"|"sync"|"notice"|"cloud"|"connections"|"bye","d":{…}}
both     → {"k":"ping"} / {"k":"pong"}
```

Paths are names in a fixed table inside the daemon, not HTTP: there is no way to name a host, a port, a file or a command.
The API itself, sessions, epochs and cursors are described in [sync.md](../sync.md); local mode uses the same one.

## 4. Limits

Every limit is a setting of the relay; [`relay/src/config.mjs`](../../relay/src/config.mjs) has them all. The defaults:

| | |
|---|---|
| Connections | 600 in all, 100 of them not signed in yet, 60 per address, 120 new ones a minute per address. When the 100 are taken, the network that holds the most of them loses its oldest |
| Per computer | 8 phones, 64 KiB/s sustained with a 2 MiB burst, 256 MiB a day |
| Per network, in mode `open` | 4 computers at a time, and as much a day as four may pass. A network is an IPv4 /24 or an IPv6 /48. New keys cost nothing, so counting keys wouldn't stop anybody |
| In all | 1.25 MB/s forwarded, with an 8 MiB burst |
| Time | 5 s to sign in, 10 s for a computer to pick up a call, a ping every 25 s and out after two missed, 150 s for a pair that carries nothing |
| Memory | 256 KiB waiting for one reader before its sender is held back, 48 MiB in all; a reader held up for 30 s is dropped |
| Small traffic | A connection that sends less than 1 KiB/s, with a 16 KiB burst, never waits for the shared budget: approvals and phones coming back go ahead of long replies |
| Frames | 65,535 bytes. Each counts for 64 bytes more than it has, so tiny ones aren't free. No compression |

**Holding back.** A computer has at most 128 KiB on its way to a phone. It then sends a `ping` and waits for the `pong`, so what a
slow phone hasn't got yet waits at the computer, where it goes out in its latest form, and not at the relay. If 4 MiB pile up all the
same, the computer drops the connection. A phone takes its computer for gone after 50 s of silence. The computer gives a phone 150 s,
because a long reply can hold up the answers behind it. When a relay has closed on everybody, they come back spread over some seconds.

**What the relay counts**, for its operator: `computers_total` and `joined_total` (new, or back after a break), `pairing_codes_total`,
`paired_total`, refusals and closed connections by reason, bytes, frames, and how often it held somebody back. No addresses, rooms or
keys.

The computer has limits of its own, whatever a relay does (it hangs up on one that asks for connections or pings without end, or
that doesn't read the answers): twelve connections being set up at a time, twenty calls in a go and
then one a second, sixteen requests at a time per phone.

**Room for what matters.** Once 256 MiB have gone in a day, a relay closes a computer's connections, and requests and answers would
stop with the films. So the computer sends 150 MiB a day of whole pictures, films and files, for all its phones together, and refuses
more of them (429 `enough`). Previews and the pictures in a conversation go on. The day is the relay's: it begins at midnight UTC.

## 5. Admission

The operator's switch is a small file the relay reads again every two seconds: `{"mode":…,"maxRooms":…,"denyInvites":[…]}`. `open`
takes any computer, up to `maxRooms` and to so many from one network, `invite` those with an invite, `closed` no new ones, and `off` cuts everybody off. A missing or broken
file counts as `closed`.

An invite is `rc1.<payload>.<signature>`: the payload is b64u JSON `{"i":<id>,"x":<expiry, seconds>,"r":<computers at once>}`, signed
with the operator's Ed25519 key over `slash-rc invite v1` ‖ 0x00 ‖ payload. The relay holds only the public key. An invite admits a
computer to the relay and does nothing else: it opens no session and pairs no phone.

A computer can have two: one that the iPhone app has brought (`pass`, [above](#by-a-tap-at-home)), which goes first, and the one in its settings
(`cloud.invite`). It keeps the app's one, in `cloud.json`, once the relay has let it in with that. After 4403 it tries the other one at once, and
only then waits as usual.

## 6. One relay

Rooms live in the memory of one process, so there is one relay per host name. More than one would need a way for a phone to
reach the process its computer is connected to: routing by room id at the edge (a consistent hash of the room in the path or
a header), or a shared directory of which process has which room and a forwarding hop between them. Neither is built. Until
then a second relay is a second host name with its own computers and its own admission file.

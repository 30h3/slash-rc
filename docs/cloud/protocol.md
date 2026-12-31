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
| 4429 | over a limit. For a phone the reason in the close frame says which: `day`, the computer's amount for the day is used up, until midnight UTC, or `calls`, it has called too often. Only one that the computer lets in gets that far. Older relays give no reason |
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

### At the door

A new phone gets in by a number, also with no computer near it. It is signed in to its person's [account](../accounts.md), waits at that account's door and
shows six digits. The person types them on a device that is in already, a computer or another phone, and that one has the computers make pairing codes for it.
In what follows *the phone* is the one that wants in, and *the device* the one on which its number is typed.

The account service carries what the two say, and somebody else may be signed in to the same account. Neither gets in by that. The digits are the password of an
exchange, [CPace](https://www.ietf.org/archive/id/draft-irtf-cfrg-cpace-21.txt) with X25519 and SHA-512, in which whoever takes the place of one end has one
guess for each run and learns only whether it was right. The two ends count the runs themselves, whatever the service says: three at the phone and three at the
device, so for each number that a person types six guesses in a million at most.

[`web/door.js`](../../web/door.js) is both ends, for the web app and for computers. What follows is enough to write them a second time:
[`door-paper.test.mjs`](../../test/door-paper.test.mjs) has done it, from this text alone. [`door-vectors.json`](../../test/fixtures/door-vectors.json) has
whole conversations to compare with, and every value in between.

**What both ends know**

| | |
|---|---|
| `number` | Six ASCII digits. The phone takes 4 random bytes as a big-endian number, others if that is 4,294,000,000 or more, and of that the rest modulo 1,000,000, with zeros in front |
| `door` | 16 random bytes, which the phone makes for each number. In a request b64u, 22 characters |
| `visit` | 16 random bytes, which the device makes for each door that it comes to. The same |
| `host` | The account service's, in lower case, as it stands behind `https://` in the address that the app was built with. With a port it is `account.example.org:8443`; 443, or 80 behind `http://`, is left out |

**The exchange.** `lv(x)` is the length of `x` in bytes, seven bits in a byte, the lowest first, with the eighth set if another one follows (LEB128), and then
`x`.

```
sid  = door ‖ visit
text = lv("CPace255") ‖ lv(number) ‖ lv(111 zero bytes) ‖ lv("slash-rc door v1" ‖ 0x00 ‖ host) ‖ lv(sid)
r    = the first 32 bytes of SHA-512(text), as a little-endian number, without its highest bit
G    = x as 32 bytes, little endian, with p = 2^255 - 19 and A = 486662, all modulo p (Elligator 2):
       x = -A / (1 + 2r²). If x³ + Ax² + x is no square, which is if its power of (p - 1) / 2 is p - 1, then -A - x instead

device:  a = 32 random bytes, Ya = X25519(a, G)          phone:  b = 32 random bytes, Yb = X25519(b, G)          for this one run and never again
K    = X25519(a, Yb) = X25519(b, Ya)                     if that is 32 zero bytes, the run is over
ISK  = SHA-512(lv("CPace255_ISK") ‖ lv(sid) ‖ lv(K) ‖ lv(Ya) ‖ lv("visit") ‖ lv(Yb) ‖ lv("door"))
M    = SHA-512("CPaceMac" ‖ sid ‖ ISK)                   no lengths here
Ta   = HMAC-SHA-512(M, lv(Ya) ‖ lv("visit"))             the device's tag, 64 bytes
Tb   = HMAC-SHA-512(M, lv(Yb) ‖ lv("door"))              the phone's
ka   = HKDF-SHA-256(ISK, salt "slash-rc door v1", info "visit", 32 bytes)          what the device seals with
kb   = the same with info "door"                                                   what the phone seals with
```

`X25519` is the function in RFC 7748, which clamps the secret itself. **Zeros for `K` have to end the run**: there are points that make it so with any secret,
and whoever sent one would know the key without the number.

**Sealed** is one message as JSON, in one [frame](#2-end-to-end-channel) as everywhere else: `0x01 ‖ length of the zeros (2, big endian) ‖ JSON ‖ zeros`, and
that with ChaCha20-Poly1305, without further data. The nonce is four zero bytes and a counter in eight, little endian. It begins at 0 for each of the two keys
and goes up by one with each message. A frame is 256 bytes long before it is sealed. If it takes more, its length is rounded up to a multiple of 2^(e − ⌊log₂ e⌋
− 1), with e = ⌊log₂ of the length⌋ (Padmé). Sealing adds 16.

**What the two say.** Each is one text, b64u. `n` counts what one end says on one visit.

| | n | | Bytes | Characters |
|---|---|---|---|---|
| Device | 0 | `0x01 ‖ Ya` | 33 | 44 |
| Phone | 0 | `Yb ‖ Tb ‖ sealed {"k":"name","name":"Ada's iPhone"}` | 368 | 491 |
| Device | 1 | `Ta ‖ sealed {"k":"in","from":"studio","codes":[]}` | 336 | 448 |
| Device | 2, 3 … | `sealed {"k":"in","codes":["#c=1.…"]}`, and the last one with `"missing":["attic"],"end":true` as well | 272, more from four codes on | 363 |
| Phone | 1 | `sealed {"k":"got","codes":1}`, how many it has | 272 | 363 |

A name is what the two are called (`name`, `from`) and the computers that couldn't be reached (`missing`). In each, every run of spaces and of what doesn't show
(Unicode's White_Space and category C) becomes one space, those at either end go, and the first 40 characters stay, counted in UTF-16. If that cuts one in half,
the half goes too. Whoever gets a name does that as well. What a phone is called here is what the computers' lists call it later (`iPhone app`, `iPhone web`), also
in "… let this phone in", so that its person finds it there. `codes` and `missing` are 20 at most, all together. Whatever else is in a message is left alone.

**The phone**

1. It makes a door and a number, tells the service about the door (`doors`), and only then shows the number. Both are good for ten minutes.
2. It asks what is said there (`doors/talk`), again and again.
3. **Each visit gets one answer**, with a secret `b` of its own, whatever comes on that visit afterwards. If the first text isn't `0x01` and 32 bytes, or `K` is
   zeros, it gets none and counts all the same, and the person hears of it at once. **Before the first answer for a number** the phone writes down that others have come for one more, so that this
   holds when the app starts anew.
4. **After three visits** it shows the number no longer. The third has 12 seconds to say its next. Then there is another number at another door.
5. The next text on a visit begins with a tag. **If it isn't `Ta`, that visit is over for good, and nothing behind it is opened**: a sealed text can be made so
   that it opens under many keys. If it is, this is the device, and nobody else at the door is heard any more.
6. The phone goes to the computer of each code at once, because a code is good for three minutes: [see below](#the-codes).
7. After `"end":true`, or a minute without a word, it leaves (`doors/leave`), with its last word if it was let in. If the connection fails for good after the right
   tag, what it has by then counts, and without a code that is `cut`.

**After six numbers in a row** for which others have come and nobody got in, there is no further one for ten minutes, unless the phone's person taps for one.
The row ends when somebody gets in, with that tap, or when nobody has come for ten minutes.
After six numbers it stops in any case, until somebody taps. The person also hears when somebody has come with another number: at once if the tag was wrong, or
once 12 seconds have gone by since the phone's answer, because whoever has another number says nothing more. If the phone [was asleep](#while-the-phone-is-asleep)
when they came, it says that instead.

**The device**

1. **A number that was typed in the last ten minutes isn't tried again, and that it was typed is written down before anything is sent.** If nobody has answered,
   it is taken off that list again.
2. It asks which doors there are (`look`) and comes to **three of them at most**, on a visit and with a secret `a` for each (`visits`).
3. It waits 25 seconds for their answers, and 5 for the others once one was right. **What is behind a tag is opened only if that is `Tb`.**
4. **If the number was right at two doors, nobody gets in.** Otherwise the one where it was hears so at once, still without codes.
5. It gets the codes and passes them on as they come: what is there after 1.5 seconds, then after 4, 6 and 8.5 more, and after these 20 seconds, or once it has
   them all, the last ones with the names of the computers that are missing.
   A computer that refuses to make one is missing as well, like one that is away.
6. The phone has 15 seconds to say how many it has. As long as it hasn't, the device can't say that it is in. If the connection fails for good after the right tag,
   that is `cut`, too.

If nobody was let in and the phones have answered differently, the device says the first of these that is so for any of them: `silent`, `full`, `wrong`, `gone`.

What is in bold is what the six guesses rest on. Everything else is there so that nobody waits for nothing.

#### The requests

Each is a `POST` to `https://<host>/v1/…` with JSON, 4 KB at most, and 8 KB for the two that wait. The iPhone app adds `Authorization: Bearer <its sign-in>` and
the web app `signin` to what it says. A computer signs `look` and `visits`, [as it does everything there](../accounts.md#what-a-computer-sends).

| | | Answer |
|---|---|---|
| `doors` | `{ door }` | 204. The phone waits there now, and at no other door. Saying it twice changes nothing, the ten minutes neither · 404 `door`: somebody else has one with that name |
| `doors/talk` | `{ door, say: [[visit, n, text]], have: [[visit, n]], wait }` | `{ said: [[visit, text]] }`, on every visit there · 404 `door`: it isn't there any more · 409 `elsewhere`: with this same sign-in somebody waits at another one |
| `doors/leave` | `{ door, say? }` | 204. The door is gone. With a last word it stays for a minute, for the device that this is for, and nobody new comes to it |
| `look` | `{}` | `{ doors: [door] }`, where others wait in this account, the newest first, three at most. Also `handle` and `guests`: [a guest's door](#a-guests-door) |
| `visits` | `{ say: [[door, visit, n, text]], have: [[door, visit, n]], wait }` | `{ said: [[visit, text]], gone: [visit], full: [visit] }`, on the visits in `have`. `gone`: the door isn't there any more, and nothing is left to hear. `full`: three others had come before |

- **`say`**: `n` is how many texts this end has said on this visit before, 0 to 7. The service takes one only if it has exactly as many from this end. So
  whoever got no answer sends the same request again, and nothing is there twice. A device's text with `n` 0 is what makes the visit.
- **`have`**: `n` is how many texts of the other end one has from this visit, 0 to 8. `said` has all that came after them, each visit's in its order. A phone
  hears of a visit that it doesn't know by its first text.
- **`wait`**: for how many seconds the service may hold the request until there is something new, 0 to 25. After that `said` is empty. With no visit in `have`
  it answers a device at once.
- A list has three entries at most, and a text 4,096 characters.

| Refused with `{"error":{"code":…}}` | |
|---|---|
| 401 `signin` | This app is signed out |
| 404 `computer` | This computer is in no account |
| 429 `often` | Too much from this account or this address: [the limits](../accounts.md#what-it-has-to-withstand). It can come without a code, from Cloudflare. After 12 seconds the same request again, and after the fifth time no more |
| 503 `later` | Something is wrong there. The same again after 1 second, then 2, 4, 8 and 10, as if no answer had come |
| 400 `bad`, 413 `size` | It isn't as described here |

#### While the phone is asleep

iOS stops an app soon after it has left the screen, and with it the request that waits. An app should keep the screen on as long as it shows a number.

- **A door is there for ten minutes** from the first `doors`, whether the phone asks or not, and a visit for as long as its door. So nothing that was said is
  lost, only the device doesn't wait: after 25 seconds it says that the phone may be asleep. The same number can be typed again then, because nobody has
  answered.
- **Back on the screen the app first sends the same `doors/talk` once more**, with what it wanted to say and what it has, also if its time is over by then. The
  answer has all that came meanwhile. After 404 `door` it makes a new number at a new door. If more than a minute was left, others have taken its place, and it
  says so (`place`) and doesn't come back by itself, or two phones would take turns.
- **It may find a visit whose device has given up**, and that was hardly a stranger: its own person has typed the right number. So if the phone hadn't looked for
  more than 20 seconds before it heard of a visit, and that one doesn't go on in the 12 seconds after its answer, it doesn't say that somebody has come with
  another number. It says that one was typed while it was asleep (`asleep`), and takes a new number at a new door, because that is what the device has told its
  person to type; but only once no other visit is open at the old one. It counts as one of the six all the same, since the phone can't know who it was.
  *Looking*: what an answer brings within 5 seconds of its request was there before, and may have come since the answer before that. What it brings later has just
  come. An answer that takes 5 seconds more than `wait` came to a phone that didn't look.
- It counts by a clock that goes on while it sleeps. The number and the secrets are in memory only: if iOS has ended the app, there is a new number at a new
  door, and that one takes the place of the old.

#### The codes

A computer makes a code itself. A phone that manages computers has each of them make one, by [`POST /api/devices`](../sync.md#what-is-connected) on the
connection that it has there, with the new phone's name. What goes into `codes` is that address from its `#` on. An app puts the address in front that it is hosted at itself, or was built for, and
leaves alone whatever comes with another one.

The new phone pairs with each as [above](#pairing) up to `reveal`, and then goes on to step 6 at once. It shows no number for such a code, and the computer
waits for none: it has shown that code to nobody, and two devices had the six digits before. The phone is one of the person's own from then on, as the one that
let it in.

Such a code is good for one phone and 3 minutes, and a computer has one at a time. **A computer that lets a phone in by itself says that it is in only once the two have
paired**, and not when the phone has the code. If anything goes wrong after the code was made, the computer withdraws it, because the phone may have it all the
same; one that is just getting its keys has 5 seconds more. A code that was on the computer's screen is over once a phone is let in this way.

#### A guest's door

A phone can also wait at the door of somebody else with whom its person is [connected](../accounts.md#user-names-and-people). The owner of the computers types
its number, and it comes in as a guest. `of` is the owner's user name and `as` the guest's, both in lower case and without `@`. Everything is as above, but for
this:

| | One's own phone | A guest's |
|---|---|---|
| In `text`, and the salt of `ka` and `kb` | `slash-rc door v1` | `slash-rc guest door v1` |
| In `text` behind it | 0x00 ‖ `host` | 0x00 ‖ `host` ‖ 0x00 ‖ `of` ‖ 0x00 ‖ `as` |
| The device's first text | `0x01 ‖ Ya` | `0x02 ‖ Ya` |
| `doors` | `{ door }` | `{ door, of, as }` · 409 `handle`: this account isn't called `as` (any more) · 404 `person`: it isn't connected with `of`, whatever the reason |
| `look` | `doors` | `guests: [[door, as, id]]`, and `handle`, what the device's own account is called |

So the two agree on a key only if both take it for the same kind of door, with the same two people. If the service passes a guest's door off as one's own, or
says that it is somebody else's, the right number is as good as a wrong one. The first byte only saves the time: a phone gives no answer to the other kind.

**That holds as long as neither end takes the names from what the service says about a door.**

- **The phone** has `of` from its person, who chose whom to visit, and `as` is what its own account is called. It shows both beside the number.
- **At the device** the person says whose number it is, and then types it. `of` is what its own account is called, as it shows that. If `handle` is something
  else, it stops (`renamed`).
- **A number is tried only at the kind of door that it was typed for**, at a guest's one only at the door with that `as`, and at one door at most. With the
  three visits that the phone lets come, that is four guesses in a million for each number.
- **What a code lets its phone do is settled at the computer that makes it**, and not by what the phone says when it comes. For a guest's door only codes for a
  guest are made.

`id` is what the service calls the connection between the two people. It stays when one of them takes another user name, and isn't part of the exchange: it
is the service's word, and no more.

The door is over (404 `door`) once the two aren't connected any more or one of them has a new name. Of one guest there is one door at a time at each owner. It
takes no place of the owner's own phones. Only devices of the owner's account can come to it.
[`guest-door-vectors.json`](../../test/fixtures/guest-door-vectors.json) has whole conversations, right and wrong ones.

What goes wrong is called the same, with sentences of its own, `atGuestDoor` in [`web/guest.js`](../../web/guest.js). `two` can't happen. Two more can:

| At a guest's door | |
|---|---|
| `renamed` | Either end: its own account is called something else now |
| `stranger` | The phone: the two people aren't connected |

#### What went wrong

[`web/words.js`](../../web/words.js) has a sentence for each of these, `atDoor("phone" or "device", code, about)`, and both apps take it from there. `about` is
what is known by then: `account`, the name of the account that one is signed in to, and what stands with the code below. What the account service refuses, each
app says as it does otherwise.

| The phone | |
|---|---|
| `tries` | Others have come for six numbers in a row |
| `nobody` | Six numbers are over, and nobody has got in |
| `place` | Newer phones have taken its place |
| `empty` | It was let in, and there was no code at the end. `from`, `missing` |
| `cut` | It was let in, and heard nothing more before there was a code. `from` |
| `changed` | Something sealed didn't open, after the right tag |
| `disk` | It couldn't write down that somebody has come |
| `asleep` | No error. It stands beside a new number: one was typed while the phone was asleep, or had no connection |

| The device | |
|---|---|
| `number` | These aren't six digits |
| `used` | It was typed before |
| `none` | No phone waits in this account |
| `wrong` | All that wait have answered, and none has this number |
| `silent` | One of them hasn't answered. `others`: another one has |
| `full` | Three others had come to that door |
| `two` | Two have this number |
| `gone` | The phone has left. `right`: after it was let in |
| `cut` | It was let in, and hasn't said what it got. `phone` |
| `changed` | Something sealed didn't open, after the right tag. `right`: after it was let in |
| `disk` | It couldn't write down that this number was typed |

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
| Calls to a computer | 18 at once, then 0.9 a second. Nearly all of that is in equal parts, one for each key that may reach it, the pairing code's as well. The rest is for whoever comes first. With eight phones each has two at once, then one in ten seconds. A call that comes earlier waits for that, up to 12 seconds (a phone waits 15 to be let in), and beyond that it is refused with 4429. A newer call of the same key takes its place. So one that calls again and again costs the others nothing. slash-rc on a computer takes 60, then one a second (older versions 20), and counts those that it turns away for themselves |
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

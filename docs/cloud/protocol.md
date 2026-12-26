# Slash-RC Cloud protocol, version 1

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
relay  → {"t":"ok",…}   or a close code
```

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

A key that disappears from the list loses its open connections at once.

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
`"slash-rc e2e v1"`, purpose, relay host name, room id and device id (empty when pairing), joined with a zero byte. A
different version, relay, room, device or purpose on either side makes the handshake fail.

The computer treats a connection as a phone, and changes any state, only after the first transport message opens: a
replayed first handshake message gets no further than that.

**Frames.** Each transport message is one WebSocket frame of at most 65,535 bytes. Its plaintext is
`flags (1) ‖ padding length (2, big endian) ‖ data ‖ zero padding`; flag bit 0 marks the last fragment, other bits must be zero.
Data is at most 60,000 bytes per frame. Padding rounds up to 256 bytes, and above that by the Padmé rule (at most 12%).
A reassembled message is one JSON envelope, at most 1 MiB. Any failure to open, parse or fit closes the connection.

### Pairing

The QR code is `https://app.<domain>/#c=1.<room id>.<secret>`; the secret is 32 random bytes and only ever travels in the
fragment. From it, with HKDF-SHA-256 (salt `slash-rc pair v1`): the psk (info `psk`) and the seed of a one-time Ed25519 key for relay
admission (info `route`).

1. The phone connects as `pair` and runs the XX handshake. The computer's name travels in message 2; the phone's name, browser and
   new relay key in message 3.
2. The first phone to finish claims the code. Another phone with the same code is refused.
3. The two compare a short code that also covers the handshake hash `h`:
   computer → `commit = SHA-256("slash-rc sas commit v1" ‖ Nc)`; phone → `Np`; computer → `Nc`, which the phone checks.
   Code = the first 8 bytes of `SHA-256("slash-rc sas v1" ‖ h ‖ Np ‖ Nc)` as a number, modulo 1,000,000.
4. The phone shows the code. The person types it on the computer (`/slash-rc confirm` or `slash-rc confirm`). The computer never
   shows or returns it. Three wrong tries, or 10 minutes, cancel the pairing.
5. The computer stores the phone (static key, relay key, a fresh psk), closes the pairing key at the relay, and sends the
   psk and device id. The phone reconnects with KK.

### Revoking

The daemon deletes the device, tells it over the open channel, closes its connections, drops its push subscription and
pending answers, and sends the relay a list without its key. The daemon's own device list is the authority: a relay that
kept the old list would still end in a handshake that fails.

## 3. Application envelopes

One JSON object per message. `k` is its kind; an unknown kind is ignored, a malformed one closes the connection.

```
phone    → {"k":"open","app":<version>,"api":1,"watch":{"sid","epoch","c"}|null,"visible":true}
phone    → {"k":"req","id":<n>,"m":"GET"|"POST"|"DELETE","p":"/api/…","b":{…}}
computer → {"k":"res","id":<n>,"s":<status>,"b":{…}}
computer → {"k":"ev","e":"hello"|"session"|"gone"|"sync"|"notice"|"bye","d":{…}}
both     → {"k":"ping"} / {"k":"pong"}
```

Paths are names in a fixed table inside the daemon, not HTTP: there is no way to name a host, a port, a file or a command.
The API itself, sessions, epochs and cursors are described in [sync.md](../sync.md); local mode uses the same one.

## 4. Limits

Defaults, all configurable on the relay: 65,535-byte frames; 5 s to authenticate; 8 phones and 1 host per room; 10 s for a host to
pick up a call; ping every 25 s, dropped after two missed; 256 KiB buffered per direction before reading pauses, and
30 s paused before the slow side is dropped; 64 KiB/s sustained per room with a 2 MiB burst; 60 connections per address.

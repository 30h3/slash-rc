# The slash-rc Cloud relay

Joins a phone and a computer that can't reach each other directly. Both connect out to it over WebSocket, it checks who
they are, and then it passes their encrypted frames along. It can't read them, keeps nothing on disk, and forgets
everything when it stops.

It sees which addresses connect, which computer a phone belongs to (as random-looking names), when, and how much data
goes by. [../docs/cloud/threat-model.md](../docs/cloud/threat-model.md) says what that means and what happens if the relay is
compromised; [../docs/cloud/protocol.md](../docs/cloud/protocol.md) has the messages.

## Run it on this computer

```sh
npm ci
echo '{"mode":"open","maxRooms":5}' > admission.json
RELAY_HOST=127.0.0.1:8080 APP_ORIGIN=http://127.0.0.1:8081 BIND=127.0.0.1 ADMISSION_FILE=admission.json npm start
```

To run one that phones can reach, with the app and TLS, see
[../docs/cloud/self-hosting.md](../docs/cloud/self-hosting.md).

## Settings

All from the environment. Anything malformed stops it at the start, with the reason.

| | |
|---|---|
| `RELAY_HOST` | The public host name. Requests for any other are refused, and clients sign it |
| `APP_ORIGIN` | The app's origin. No other page can use the relay |
| `ADMISSION_FILE` | Who may use it (below). Without one, nobody |
| `INVITE_PUBLIC_KEY` | Checks invites. From `tools/invite.mjs`. Up to three, with commas between them (below) |
| `TRUSTED_PROXIES`, `CLIENT_IP_HEADER` | The proxies in front, as addresses or CIDRs, and the header in which they name the client. Without the first, every client counts as the proxy's one address; the first without the second stops the relay at the start |
| `PORT` (8080), `ADMIN_PORT` (9090), `BIND` (0.0.0.0) | The admin port has `/healthz`, `/readyz` and `/metrics`. Keep it private |
| `DRAIN_SECONDS` (10) | How long a stop may take |
| `LIMIT_…` | Every limit in [`src/config.mjs`](src/config.mjs), as in `LIMIT_CONNECTIONS=200` |

## Who may use it

One small JSON file, read again every two seconds:

```json
{"mode": "invite", "maxRooms": 20, "denyInvites": []}
```

`invite` takes computers that bring an invite you signed, `open` takes any, `closed` takes no new ones, and `off` cuts
everybody off. `maxRooms` is how many computers can be connected at once. With `open`, one network gets four of them at most
(`LIMIT_COMPUTERS_PER_NETWORK`), which only works if the relay sees who comes from where. Phones aren't admitted by the relay's
operator but by their own computer.

```sh
node tools/invite.mjs key ~/relay-invites.pem             # once: prints INVITE_PUBLIC_KEY
node tools/invite.mjs make ~/relay-invites.pem --days 30  # an invite, and the id that takes it back
```

The person puts it in with `slash-rc cloud invite <code>`.

Up to three public keys can be good at the same time: your own, the one of an [account service](../docs/accounts.md) that
gives out passes, and a new key while it takes an old one's place. For that, add the new one and start the relay again, sign
with it from then on, and take the old one out when the last invite that it signed has run out.

## Tests

`npm test` starts real relays, and real slash-rc daemons for the end-to-end ones, all on this computer.

# Running your own slash-rc Cloud

With your own relay and your own copy of the app, nobody but you can see who connects, and nobody but you can change the
app's code. It takes one small server and two host names. For a Kubernetes cluster, see [operations.md](operations.md).

You need this only to reach a session over the internet without a VPN. `/slash-rc` on your own network, or through your own
VPN, uses none of it.

## What you need

- A server that the internet can reach on ports 80 and 443, with Docker 25.0.5 or later (`docker version`): in older ones, a
  container without a way out could still ask DNS servers outside (CVE-2024-29018). 512 MB of memory is enough: the relay may
  use 256 MB, the rest a few dozen
- Two names that point at it, one for the app and one for the relay, such as `app.example.org` and `relay.example.org`. Give
  the app a name with nothing else on it: a browser keeps what belongs to the app apart by name
- Node 22 or later on your own computer, for the invites

If the server only has an IPv4 network for its containers, which is Docker's default, publish an A record and no AAAA record.
Otherwise everybody who comes over IPv6 looks like one visitor to the relay's limits.

## Set it up

On your own computer, in a copy of the repository, make the key that signs invites. It stays there; the server only gets the
public half.

```sh
node relay/tools/invite.mjs key ~/relay-invites.pem         # prints INVITE_PUBLIC_KEY=…
```

On the server:

```sh
git clone https://github.com/30h3/slash-rc && cd slash-rc/deploy/compose
cp .env.example .env                                        # your two names and INVITE_PUBLIC_KEY
mkdir config && echo '{"mode":"invite","maxRooms":5}' > config/admission.json
docker compose up -d --build
```

If your upload is less than 20 Mbit/s, or shared with something else, also give the relay a smaller budget:
[capacity.md](capacity.md) says which. It is one more line in `.env`, such as `LIMIT_BYTES_PER_SEC=625000`.

Caddy gets the certificates by itself. Certificates are listed publicly, so both names can be found by anybody; that is why
the relay asks for an invite.

Then check it, from your own computer and the same version of the repository:

```sh
node tools/verify-app.mjs https://app.example.org           # "serves this checkout's app"
curl -s -o /dev/null -w '%{http_code}\n' https://relay.example.org/      # 404: it answers one path, to clients that sign in
```

## Connect a computer

On each computer that runs Claude Code, add the two addresses to `~/.slash-rc/config.json`:

```json
{
  "cloud": {
    "relay": "wss://relay.example.org/v1",
    "app": "https://app.example.org/"
  }
}
```

With an [account service](../accounts.md#running-one) of your own, `"account": "https://account.example.org"` goes beside them, and people sign in
instead of getting an invite. Addresses of your own count whole: a computer never mixes them with slash-rc's own service. The app has to know that
service as well, so that people can sign in on their phones: `ACCOUNT_URL=https://account.example.org` and `SIGN_IN_BY=github` in `.env`, and then
`docker compose up -d --build`. With `CONTACT=name@example.org` there as well, people can report somebody: "Report" opens a mail to that address, and without
one it isn't in the app. The service in its turn sends people back to the app only at the address under `APPS` in its `wrangler.jsonc`.

Make an invite for it, and save that on the computer:

```sh
node relay/tools/invite.mjs make ~/relay-invites.pem --days 365      # where the key is; it also prints the invite's id
~/.slash-rc/slash-rc cloud invite rc1.…                              # on the computer that gets it
```

Now `/slash-rc cloud` in Claude Code shares that session through your relay and shows a QR code. Scan it, and type the
number that your phone shows.

## Look after it

**Who may use it** is in `config/admission.json`, which the relay reads again every two seconds:

| `mode` | |
|---|---|
| `invite` | Computers with an invite you signed, until it expires. An invite's id in `denyInvites` takes it back at once |
| `closed` | No new computers. The ones that are connected stay until their connection ends |
| `off` | Nobody, and everybody is cut off |
| `open` | Anyone, up to `maxRooms`, and up to four from one network (`LIMIT_COMPUTERS_PER_NETWORK` in `.env`). Somebody with many networks can still take every place, and then `invite` is the way back |

**Updating.** Phones and computers reconnect by themselves within a few seconds. Read the release notes first.

```sh
git pull && docker compose up -d --build && docker compose restart caddy
```

Caddy reads its settings when it starts, so a new version of them counts only after the last command.

**Going back** to a version: `git checkout <version>`, then `docker compose up -d --build && docker compose restart caddy`. To
update again later, `git checkout main` first. If a version of the app was tampered with, going back isn't enough: see
[incidents.md](incidents.md).

**Looking inside.** `docker compose logs relay` has events and counts, no addresses. Caddy writes no access log unless you turn
one on, and leaves addresses out when it writes that something failed. The relay's numbers:

```sh
docker compose exec relay /nodejs/bin/node -e "fetch('http://127.0.0.1:9090/metrics').then(async (r) => console.log(await r.text()))"
```

**Switching it off.** `docker compose down` stops all of it. Local mode isn't affected.

**How many computers** it carries depends on your line far more than on the server: see [capacity.md](capacity.md).

## Without Docker, or behind a proxy you already have

Three things have to run, and the two addresses are the ones people use, not the internal ones:

```sh
node tools/build-app.mjs --relay wss://relay.example.org/v1 --origin https://app.example.org --out dist/app   # with an account service: --account … --by github, and --contact name@… for "Report"
node tools/static.mjs serve dist/app --port 8081            # the app, with its security headers
(cd relay && npm ci --omit=dev --ignore-scripts && RELAY_HOST=relay.example.org APP_ORIGIN=https://app.example.org \
  BIND=127.0.0.1 ADMISSION_FILE=admission.json INVITE_PUBLIC_KEY=… TRUSTED_PROXIES=127.0.0.1/32 CLIENT_IP_HEADER=x-forwarded-for npm start)
```

Your proxy has to:

- end TLS for both names, and send `app.` to the first and `relay.` to the second
- pass WebSockets on, keep the `Host` header, and let a quiet connection live for well over 25 seconds
- **set** `X-Forwarded-For` to the client's address, not pass on what a client claims. Without that, leave
  `TRUSTED_PROXIES` and `CLIENT_IP_HEADER` out, and set `LIMIT_CONNECTIONS_PER_ADDRESS=0`, `LIMIT_NEW_PER_ADDRESS_PER_MIN=0` and
  `LIMIT_COMPUTERS_PER_NETWORK=0`: otherwise all visitors share the allowance of one. Then don't use `open` on the internet

Any static hosting can serve the app instead, if it can send the headers listed in `dist/app/_serve.json`. Then it is that
company that could change the app's code.

## At home

The server can stand at home, but don't forward a port to a machine or a proxy that also serves private things: it answers
for them to anybody who sends the right host name. Give this a machine of its own, in a network that can't reach your other
devices. Never forward port 9480 of a computer that runs slash-rc.

The app and the relay have no way out to the internet, can't reach each other, and can't be reached except through Caddy. But they
can still reach the server they run on. The Kubernetes setup closes that as well.

## What was tested

On 2026-12-26, on one computer: the Compose setup with a private certificate, a real daemon with an invite, and the app in
Chromium and WebKit; pairing, reading, a decision, the limit per address with forged headers, an update of Caddy's settings, and
that the app and the relay reach neither each other nor anything outside. **Not tested:** a server on the internet, a public
certificate, and a phone.

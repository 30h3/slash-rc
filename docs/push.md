# Notifications in the iPhone app

An iPhone with slash-rc's app rings when a session needs somebody and the app isn't open: a session at home as well as one through Cloud. The end
of a turn rings, too. Only once somebody turned that on in the app, and always with the same words: "A session needs your attention." Where people
share sessions with each other there are two more: "Someone shared a session with you." and "Someone suggested something for a session." None has a name
in it.

Apple takes notifications for an app from whoever made the app, and from nobody else. So your computer can't send one to it, as it does to
the service of a browser. In between is a small server, [`push/`](../push), that passes it on. It is one for everybody who has the app from
the App Store. As long as nobody has turned notifications on, nothing goes to it. Once they are off again, the iPhone shows none any more.
A computer that wasn't connected just then goes on asking until it is, and then stops.

**State: running since 2026-12-30, and no real iPhone has rung through it yet.** The app offers notifications only when it was built with
the address of such a server.

## Who learns what

| | Learns | Doesn't learn |
|---|---|---|
| The push service | That a computer at this internet address rang this iPhone, when, and with which of the three sentences. It could tell that it is the same computer as before, also on another network, by the key that signs, and by the kind of address whether this iPhone is a guest there | Its name, whose it is, and which session, project or tool it was about, and what is wanted. It can't be told: a request with content is refused |
| Apple | That slash-rc on this iPhone got that sentence, and when. A mark tells one of your computers from another, so Apple can count them | Which computers these are, and the rest |
| Your computer | A sealed address for each phone, which only the push service can open, and a name for the phone that is for this computer alone | Where the phone is at Apple |

The push service has no storage and writes no log. It runs at Cloudflare, which sees the same requests, counts for about a minute how many came from
an internet address and went to a phone, and keeps statistics.

**What you trust.** That nobody else gets at the two secrets of the push service. With them somebody could read the phones' addresses at Apple out of
requests, and with Apple's key send any words to these phones, under slash-rc's name. Revoking that key in Apple's developer portal ends it.

**An unpaired computer.** The address goes from the computer when you unpair. If it couldn't be reached just then, or somebody kept a copy of
its files, that computer can still ring the phone, with the one sentence, until the address is 45 days old. While notifications are off, the phone
shows none of that. But iOS may give the app the same address at Apple once they are on again. To be rid of it at once, delete the app, install it
again and pair anew: then it has another one.

**When nobody opens the app for 38 to 45 days,** notifications end, until somebody does.

## An address

To your computer the service is one more push service of a browser ([RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), signed as in
[RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)), so it needs nothing new for it. What is different is where the address comes from: the
phone makes it by itself, one for each computer, and the service keeps none.

`https://push.slash-rc.ai/1/` (or `/2/`, see "Which sentence") and then, in base64url:

| Bytes | What |
|---|---|
| 1 | Which key of the service this is for. The app is built with its public half |
| 65 | A P-256 key that the phone made for this one address, uncompressed (it begins with 4) |
| the rest | Sealed with AES-256-GCM, the tag at the end |

What seals it are 44 bytes of HKDF-SHA256 over the X coordinate that both keys have in common: 32 for the key, then 12 for the nonce. The
salt is the phone's key and then the service's, 65 bytes each. The info is `slash-rc push 1`.

Inside:

| Bytes | What |
|---|---|
| 1 | 0 for an app from the App Store or TestFlight, 1 for one from Xcode: Apple has two places |
| 2 | The day in UTC, counted from 2026-01-01, high byte first. An address is good for 45 days, and the app makes a new one when it is a week old |
| 16 | The beginning of the SHA-256 of the key that this computer signs with, all 65 bytes of it. From any other computer the address is refused |
| 8 | A mark that means something to this phone only: which of its computers it is, so that a tap opens the right one |
| 16 or more | The phone's address at Apple, its device token |

`test/push-service.test.mjs` and the app's tests hold the same example.

The app gets that key with `GET /api/push` and leaves the address with `POST /api/push { endpoint, phone }`. `phone` is a name for this iPhone at
this computer, so that one that is paired at home and through Cloud rings once: the first 16 bytes of an HMAC-SHA256 of the computer's key, with a
secret that never leaves the iPhone. So two computers can't tell that they know the same phone. `DELETE /api/push { phone }` ends both ways at once.
If the computer can't write something down, as on a full disk, the answer is 507 `room`. Then nothing has changed, but for `DELETE`: they are off, and
the app asks again the next time it connects, because a restart of slash-rc would bring them back.

## Which sentence

The address as it is says that a session needs somebody. With `/shared` behind it, or `/suggested`, it is one of the other two. Any other word is 404. A server
from before these two says 404 to them as well, and no computer forgets an address for that.

**A guest's address.** For a computer where this iPhone is only a guest, the app makes an address of a second kind: `/2/` in the place of `/1/`, and `slash-rc push 2` as the info of what seals it.
Everything else is the same. It is good for `/shared` alone, and anything else gets 403. So somebody else's computer can't ring with "A session needs your attention.", and because the kind is part of the
key, nobody can turn one kind into the other. A server from before this says 404 to all of `/2/`: that phone doesn't ring until the server is a newer one, and nothing is lost. Addresses of the first kind that a guest's
app has given out before are good for all three sentences until they are 45 days old.

## What gets through

A `POST` without content, to an address with nothing or one of these two words behind it, as far as its kind allows, with a `TTL`, signed by the computer for this service and for no longer than a day, to an address that is for this
computer. Not more than 60 a minute from one internet address (for IPv6 its first 64 bits) and 12 from one computer to one phone, as counted at each
of Cloudflare's places. Nothing else reaches Apple. The answers are those of a browser's service: 201, 429 and 503 for later, and 410 once the app
has gone from the phone, or if the address is too old, or from a day that is still to come. Only after 410 does a computer forget an address. No
mistake in the service's settings gives that, and a 404 from another server that got its name counts for nothing.

## Running one

Only for an iPhone app that you built and signed yourself, with an Apple Developer account of your own: Apple takes notifications for an app
from its own developer alone. For yourself Cloudflare's free plan is enough. It takes 100,000 requests a day, refused ones as well, and after that the
service stands still until midnight UTC. A rate limiting rule for the host name, in Cloudflare's dashboard, helps against a single visitor who
uses them up: 10 requests in 10 seconds from one address. It doesn't help against many, so for other people take the paid plan.

1. In Apple's developer portal, turn on **Push Notifications** for the app's identifier and make a key for Apple Push Notifications. Keep the
   name of the file.
2. Put a host name of yours into `push/wrangler.jsonc`.
3. Give it its two secrets, and publish it:

```sh
npm ci --prefix site/cloudflare        # Cloudflare's tool, pinned. Needs Node 22.19 or later
cd push
npm exec --prefix ../site/cloudflare -- wrangler login
node keys.mjs seal | npm exec --prefix ../site/cloudflare -- wrangler secret put SEAL
node keys.mjs apple --team ABCDE12345 --topic org.example.slash-rc production=AuthKey_XXXXXXXXXX.p8 | npm exec --prefix ../site/cloudflare -- wrangler secret put APPLE
npm exec --prefix ../site/cloudflare -- wrangler deploy
```

`seal` shows a line for the app, `1.…`. `apple` takes `development=…` as well, for an app that you run from Xcode.

For a new key later on: `node keys.mjs seal 2`, as the secret `SEAL_2`, and an app with that line, `2.…`. Both keys are good then. Once every phone
has the new app, and 45 days have passed, `… wrangler secret delete SEAL`, and `SEAL_2` in its place in `wrangler.jsonc`. If somebody else may have got at
the old one, delete it right away: phones ring again once they have the new app.

4. Build the app with that line and the address: [ios/README.md](../ios/README.md).
5. On each computer, `"notify": { "service": "push.example.org" }` in `~/.slash-rc/config.json`, and `~/.slash-rc/slash-rc restart`.

If computers are turned away with 403 and Cloudflare's error 1010, turn **Browser Integrity Check** off for that host name.

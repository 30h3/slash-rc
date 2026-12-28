# Notifications in the iPhone app

An iPhone with slash-rc's app rings when a session needs somebody and the app isn't open: a session at home as well as one through Cloud. Only
once somebody turned that on in the app, and always with the same words: "A session needs your attention."

Apple takes notifications for an app from whoever made the app, and from nobody else. So your computer can't send one to it, as it does to
the service of a browser. In between is a small server, [`push/`](../push), that passes it on. It is one for everybody who has the app from
the App Store. While notifications are off, nothing goes to it.

**State: written and tried against a stand-in for Apple, not running anywhere yet.** The app offers notifications only when it was built with
the address of such a server.

## Who learns what

| | Learns | Doesn't learn |
|---|---|---|
| The push service | That a computer at this internet address rang this iPhone, and when | Which session, project or tool it was about, and what is wanted. It can't be told: a request with content is refused |
| Apple | That slash-rc on this iPhone got that sentence, and when | Which computer it came from, and the rest |
| Your computer | A sealed address for each phone, which only the push service can open | Where the phone is at Apple |

The push service has no storage and writes no log. It runs at Cloudflare, which sees the same requests and keeps statistics about them.

## An address

To your computer the service is one more push service of a browser ([RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), signed as in
[RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)), so it needs nothing new for it. What is different is where the address comes from: the
phone makes it by itself, one for each computer, and the service keeps none.

`https://push.slash-rc.ai/1/` and then, in base64url:

| Bytes | What |
|---|---|
| 1 | Which key of the service this is for. The app is built with its public half |
| 65 | A P-256 key that the phone made for this one address, uncompressed |
| the rest | Sealed with AES-256-GCM. Key and nonce are the 44 bytes of HKDF-SHA256 over what both keys have in common, with both public keys as the salt and `slash-rc push 1` as the info |

Inside:

| Bytes | What |
|---|---|
| 1 | 0 for an app from the App Store or TestFlight, 1 for one from Xcode: Apple has two places |
| 2 | The day, counted from 2026-01-01. An address is good for 45 days, and the app makes a new one when it is a week old |
| 16 | The beginning of the SHA-256 of the key that this computer signs with. From any other computer the address is refused |
| 8 | A mark that means something to this phone only: which of its computers it is, so that a tap opens the right one |
| 16 or more | The phone's address at Apple, its device token |

`test/push-service.test.mjs` and the app's tests hold the same example.

The app gets that key with `GET /api/push` and leaves the address with `POST /api/push { endpoint, phone }`. `phone` is a random name that
the app has on this iPhone, so that one that is paired at home and through Cloud rings once.

## What gets through

A `POST` without content, with a `TTL`, signed by the computer for this service and for no longer than a day, to an address that is for this
computer. Not more than 60 a minute from one internet address and 12 to one phone, as counted at each of Cloudflare's places. Nothing else reaches
Apple. The answers are those of a browser's service: 201, 410 once the app has gone from the phone, 429 and 503 for later.

## Running one

Only for an iPhone app that you built and signed yourself, with an Apple Developer account of your own: Apple takes notifications for an app
from its own developer alone. Cloudflare's free plan is enough. It takes 100,000 requests a day, refused ones as well, and after that the service
stands still until midnight UTC: a rate limiting rule for the host name, in Cloudflare's dashboard, keeps one visitor from using them up.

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

`seal` shows a line for the app, `1.…`. If you lose it, or make a new key, every phone has to turn notifications on again with an app that
has the new line. `apple` takes `development=…` as well, for an app that you run from Xcode.

4. Build the app with that line and the address: [ios/README.md](../ios/README.md).
5. On each computer, `"notify": { "service": "push.example.org" }` in `~/.slash-rc/config.json`, and `~/.slash-rc/slash-rc restart`.

If computers are turned away with 403 and Cloudflare's error 1010, turn **Browser Integrity Check** off for that host name.

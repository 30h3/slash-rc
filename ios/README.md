# The iPhone app

slash-rc on an iPhone, without a browser: what the app in [`web/`](../web) does, by the same rules, in Swift and SwiftUI. It pairs with
the same codes and speaks to the same computers, which need nothing new for it.

**State: new, and not in the App Store.** It has run in Apple's simulator, with real daemons at home and through a real relay. On a real iPhone
it has started, paired at home, sent messages and allowed commands, on 2026-12-27. What else only a real iPhone can show is on
[the list](../docs/iphone-checklist.md#d-the-iphone-app).

What differs from the web app:

- **Several computers in one app**, at home and through Cloud. What needs you comes first, whichever computer it is from.
- **One computer both ways.** A session that you share at home and through Cloud is in the list once. It opens at home while that is
  connected, else through Cloud, with what you had typed. A conversation that is open doesn't go over by itself yet: it says that the
  computer is connected the other way, and you go back and open the session again.
- **It scans the code itself.** The iPhone's own Camera opens the web app with it.
- **Keys are in the Keychain**, on this iPhone only: not in iCloud, and of no use in a backup on another one. Deleting the app forgets them.
- **Photos are chosen on the system's own screen**, so the app never asks for your library. It asks for the camera once you take a picture with
  it. What you chose and didn't send is only in memory, like the words.
- **A computer that turns this phone away stays in the list**, as "Not let in", with its keys and what you had typed. On another network
  another computer can have its address, and anybody there can say that this phone isn't paired. Only the computer's own goodbye, sealed
  with this phone's keys, takes them away, or you do, with **Remove**.
- **It only goes where the code says.** A code for the home network has to name an address that can be on one, or a name, and nobody who
  answers there can send the app on to another address.
- **A demo without a computer**, from the first screen: made-up sessions that answer inside the app. Nothing of it is sent or kept.
- **It has a name of its own on the computer's list**: "iPhone app", where the web version is "iPhone web". One iPhone can be paired as both.
- **No notifications on a locked phone.**

## Put it on your iPhone

You need a Mac with Xcode 26 or later, and iOS 18 or later on the iPhone. The project downloads nothing: it has no packages from elsewhere.

1. Open `ios/SlashRC.xcodeproj`. For the target SlashRC, under Signing & Capabilities, choose your team and a bundle identifier of your own,
   such as `org.example.slash-rc`. Never use `ai.slash-rc.app`: an identifier can stay with the Apple Account that signs with it first, and
   the App Store needs that one.
2. Choose your iPhone at the top and press Run. The first time, the iPhone wants **Developer Mode** turned on, in its Settings under Privacy &
   Security, and then your account trusted, under General, VPN & Device Management.
3. `/slash-rc pair` in a session, then **Scan the code** in the app. iOS asks whether slash-rc may find devices on your local network:
   without that it can't reach a computer at home.

With a free Apple Account iOS opens the app for seven days. After that, press Run again.

## What is where

| Path | What |
|---|---|
| `Kit/` | Everything but the screens, as a Swift package for iPhone and Mac: the encryption, both ways to a computer, staying in step, messages, requests, keys. No dependencies |
| `Kit/Sources/SlashRCKit/Web/` | Links to files of the web app: `plain.js` says what a request is, `words.js` what became of it and what a session is at, `markdown.js` with `marked.js` reads a plan. Both apps do that with the same code, here in JavaScriptCore. Text goes in, parts come out, and none of them is ever read as HTML |
| `Kit/Sources/rc-phone/` | A phone without a screen, for the tests |
| `App/` | The screens. Every colour, size and font is in `Theme.swift`; the colours are those of `web/look.css`, and a test compares them. [DESIGN.md](../DESIGN.md) says how they are used |
| `Store.xcconfig` | The identifier for the App Store. The project has another one, for trying the app |
| `STORE.md` | What it takes to put the app into the App Store: texts, pictures, risks, and what only the owner can do |
| `App/Fonts/`, `tools/fonts.mjs` | The website's typeface, and what unpacks it into files that iOS reads |
| `test/` | The tests below |

## Tests

```sh
npm run setup:tests                                              # once, for the relay
swift test --package-path ios/Kit                                # encryption against published vectors, texts, limits
node --test ios/test/*.test.mjs                                  # against real daemons and a real relay
xcrun simctl list devices                                        # for the id of a simulated iPhone that nothing else uses
SLASH_RC_SIMULATOR=<id> node --test ios/test/screens.test.mjs    # the app itself, tapped, against a real daemon
node ios/test/pictures.mjs <id> <folder>                         # a picture of every state, with made-up names
SLASH_RC_SIMULATOR=<id> node --test ios/test/safari.mjs          # not this app: the web app in the simulated iPhone's Safari
```

`same.test.mjs` runs this repository's own tests of a phone with the Swift code in place of the JavaScript, so it also compares the words
of the two apps. `outside.test.mjs` has a computer that lies. Without a Mac or without Swift, the tests that need it skip themselves and
say so. Nothing is signed with an account, and no window opens. `screens.test.mjs` and `pictures.mjs` forget the computers that the
simulated iPhone was paired with.

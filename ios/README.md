# The iPhone app

slash-rc on an iPhone, without a browser: what the app in [`web/`](../web) does, by the same rules, in Swift and SwiftUI. It pairs with
the same codes and speaks to the same computers, which need nothing new for it.

**State: new. It has run in Apple's simulator, with real daemons at home and through a real relay. It hasn't been on a real iPhone yet,
and it isn't in the App Store.** What only a real iPhone can show is on [the list](../docs/iphone-checklist.md#d-the-iphone-app).

What differs from the web app:

- **Several computers in one app**, at home and through Cloud. What needs you comes first, whichever computer it is from.
- **It scans the code itself.** The iPhone's own Camera opens the web app with it.
- **Keys are in the Keychain**, on this iPhone only: not in iCloud, and of no use in a backup on another one. Deleting the app forgets them.
- **An unpaired phone keeps its keys until you tap Remove**, unless the computer said it in a sealed message. Anybody on the network can
  claim to be a computer that no longer knows this phone.
- **No notifications on a locked phone yet.**

## Put it on your iPhone

Nobody has done this with this version yet. You need a Mac with Xcode 26 or later, and iOS 18 or later on the iPhone. The project
downloads nothing: it has no packages from elsewhere.

1. Open `ios/SlashRC.xcodeproj`. For the target SlashRC, under Signing & Capabilities, choose your team and a bundle identifier of your own.
2. Choose your iPhone at the top and press Run.
3. `/slash-rc pair` in a session, then **Scan the code** in the app. iOS asks whether slash-rc may find devices on your local network:
   without that it can't reach a computer at home.

## What is where

| Path | What |
|---|---|
| `Kit/` | Everything but the screens, as a Swift package for iPhone and Mac: the encryption, both ways to a computer, staying in step, messages, requests, keys. No dependencies |
| `Kit/Sources/SlashRCKit/Web/` | Links to `web/plain.js` and `web/words.js`. Both apps say what a request is with the same code, here in JavaScriptCore. Text goes in, parts come out, and none of them is ever read as markup |
| `Kit/Sources/rc-phone/` | A phone without a screen, for the tests |
| `App/` | The screens. Every colour, size and font is in `Theme.swift`; the colours are those of `web/look.css`, and a test compares them. [DESIGN.md](../DESIGN.md) says how they are used |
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
```

`same.test.mjs` runs this repository's own tests of a phone with the Swift code in place of the JavaScript. Without a Mac or without
Swift, the tests that need it skip themselves and say so. Nothing is signed with an account, and no window opens. The last two forget
the computers that the simulated iPhone was paired with.

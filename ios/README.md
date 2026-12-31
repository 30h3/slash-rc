# The iPhone app

slash-rc on an iPhone, without a browser: what the app in [`web/`](../web) does, by the same rules, in Swift and SwiftUI. It pairs with
the same codes and speaks to the same computers, which need nothing new for it.

**State: new, and not in the App Store.** It has run in Apple's simulator, with real daemons at home and through a real relay. On a real iPhone
it has started, paired at home, sent messages and allowed commands, on 2026-12-27, and worked through a relay on the internet after one tap, on
2026-12-28. Signing in to an account has run in the simulator only, with a page in GitHub's place. That a new iPhone gets in by the number that it
shows, and that it lets in another phone by theirs, has run in the simulator. What else only a real iPhone can show is on
[the list](../docs/iphone-checklist.md#d-the-iphone-app).

User names, people, sharing a session, suggestions, commands and the model are as in the web app, and in the same words. They have run in the
simulator, with a real relay and account service on the same Mac and a second phone played by a program, and on no real iPhone. A computer with
slash-rc 0.5.0 or older has none of it, and then the app doesn't show it.

What differs from the web app:

- **Several computers in one app**, at home and through Cloud. What needs you comes first, whichever computer it is from.
- **One tap at home, and it works from anywhere.** In Settings, **Use it away from home** lets this iPhone in at slash-rc Cloud as well, without a
  code or a number, because the connection at home already says who is who. It takes a computer that has a relay. It counts for every session you
  share, until **Turn off**, which ends it for this iPhone only. A code that you scan or paste is confirmed with its number, as ever.
- **The same tap signs you in**, if that computer is in no [slash-rc account](../docs/accounts.md) yet. The app opens GitHub in the system's own window
  for that, where you may be signed in already, and then puts the computer into your account by itself. Nothing is typed there, and the session goes
  on. One sign-in does for all your computers. It lies in the Keychain, as the keys do. **Your account** under *Connections* says who is signed in,
  and has *Sign out*, which unpairs nothing, and *Delete account*. Before you tap something that needs it, the app doesn't speak to the account
  service at all.
- **It signs in where it was built to, and nowhere else.** A computer that goes by another account service says what to do there, without a button. What
  comes back from GitHub's page is a code that only the app which began can use, once.
- **One computer both ways.** A session that you share at home and through Cloud is in the list once. It opens at home while that is
  connected, else through Cloud, with what you had typed. With **Use it away from home** a conversation that is open goes on over the other way by
  itself, when you leave home and when Cloud goes. It stays the same screen, and nothing is sent twice. If you paired the two ways one by one, it
  says that the computer is connected the other way, and you go back and open the session again.
- **It scans the code itself.** The iPhone's own Camera opens the web app with it.
- **Keys are in the Keychain**, on this iPhone only: not in iCloud, and of no use in a backup on another one. Deleting the app forgets them.
- **Photos are chosen on the system's own screen**, so the app never asks to see your library. It asks for the camera once you take a picture with
  it, and to add to your photos once you save one there. What you chose and didn't send is only in memory, like the words.
- **Files that a session sends open on the phone**: a text in the app, a film on the whole screen, and a PDF or a table in the system's own viewer. For that a
  file lies in the app's temporary folder, locked with the phone, until you close the conversation. A page that was sent as a file loads nothing from
  the internet there, and its scripts don't run.
- **An artifact opens over the conversation**, from its row or from a link in a reply. iOS would hand it to the Claude app. The system's own browser
  shows it (`SFSafariViewController`), so slash-rc learns nothing of what is on it. If it asks you to sign in, you do so there once, apart from Safari.
- **A computer that turns this phone away stays in the list**, as "Not let in", with its keys and what you had typed. On another network
  another computer can have its address, and anybody there can say that this phone isn't paired. Only the computer's own goodbye, sealed
  with this phone's keys, takes them away, or you do, with **Remove**.
- **It only goes where the code says.** A code for the home network has to name an address that can be on one, or a name, and nobody who
  answers there can send the app on to another address.
- **A demo without a computer**, from the first screen: made-up sessions that answer inside the app. Somebody who watches is among them, with a
  suggestion, and a session that somebody else shares. Nothing of it is sent or kept.
- **It has a name of its own on the computer's list**: "iPhone app", where the web version is "iPhone web". One iPhone can be paired as both.
- **Notifications while it is closed**, for sessions at home as well: one switch in Settings for all computers. They say "A session needs your
  attention.", also when a turn is over, or in one general sentence that somebody shares or suggests something. A computer where you are a guest can only
  say that a session is shared with you. A tap opens what has waited longest at that computer, or if nothing waits, what was finished last. Apple takes
  them for an app only from whoever made it, so they go through [a small server](../docs/push.md) that learns nothing about your work. That one runs
  nowhere yet. An app that you build yourself has none, unless you [give it a service of your own](#notifications-in-your-own-build).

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

### Notifications in your own build

They need a paid Apple Developer account, and [a push service of your own](../docs/push.md#running-one) with a key for `development`, because the app comes
from Xcode. Then, for the target SlashRC:

1. Under Signing & Capabilities add **Push Notifications**.
2. Under Build Settings fill in `PUSH_HOST`, such as `push.example.org`, without `https://`, and `PUSH_KEY`, the line `1.…` that the service gave you for the
   app.
3. Run it. Settings in the app has the switch now. If it isn't there, one of the two isn't right. If it says that a computer needs a newer slash-rc,
   the service isn't in that computer's `config.json` yet.

## What is where

| Path | What |
|---|---|
| `Kit/` | Everything but the screens, as a Swift package for iPhone and Mac: the encryption, both ways to a computer, staying in step, messages, requests, keys. No dependencies |
| `Kit/Sources/SlashRCKit/Door/` | [The number at the door](../docs/cloud/protocol.md#at-the-door), after that paper: the phone that shows it, and the device that somebody types it on |
| `Kit/Sources/SlashRCKit/Web/` | Files of the web app, copied as they are, and `npm test` says so when one has changed there: `plain.js` says what a request is, `words.js` what became of it and what a session is at, `names.js` what a computer is called in an account, `markdown.js` with `marked.js` reads a plan. Both apps do that with the same code, here in JavaScriptCore. Text goes in, parts come out, and none of them is ever read as HTML |
| `Kit/Sources/rc-phone/` | A phone without a screen, for the tests |
| `App/` | The screens. Every colour, size and font is in `Theme.swift`; the colours are those of `web/look.css`, and a test compares them. [DESIGN.md](../DESIGN.md) says how they are used |
| `Store.xcconfig`, `Store.entitlements` | For the App Store: the identifier, the push service, Apple's sign-in beside GitHub's, and the rights for the two. The project has another identifier, for trying the app, and none of the others |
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
SLASH_RC_SIMULATOR=<id> node --test ios/test/rings.test.mjs      # its notifications, from the switch to the lock screen. The test rings
SLASH_RC_SIMULATOR=<id> node --test ios/test/signin.test.mjs     # signing in: iOS's question, its window, and the way back
SLASH_RC_SIMULATOR=<id> node --test ios/test/sharing.test.mjs    # people, sharing, suggestions and commands, in the demo and for real
node ios/test/pictures.mjs <id> <folder>                         # a picture of every state, with made-up names
SLASH_RC_SIMULATOR=<id> node ios/test/pictures-store.mjs <folder> # those for the App Store
SLASH_RC_SIMULATOR=<id> node --test ios/test/safari.mjs          # not this app: the web app in the simulated iPhone's Safari
```

`shown.test.mjs` is about what a session sends: pictures, films, files. `same.test.mjs` runs this repository's own tests of a phone with the
Swift code in place of the JavaScript, so it also compares the words of the two apps, and tries the rules at the door with the Swift code at either
end and at both. `account.test.mjs` signs in at the account service's own code, with somebody in GitHub's place. `door.test.mjs` goes on from there:
new phones, computers that are in no account, a phone that sleeps, a service that doesn't answer. `outside.test.mjs` has a computer that lies.
`people.test.mjs`, `guests.test.mjs` and `orders.test.mjs` are about user names, guests and their suggestions, and models and commands.
`bell.test.mjs` plays iOS and Apple, and opens the phone's addresses with the push service's own code. Without a Mac or without Swift, the tests
that need it skip themselves and say so. Nothing is signed with an account, and no window opens. `screens.test.mjs`, `rings.test.mjs`,
`signin.test.mjs`, `pictures.mjs` and `pictures-store.mjs` forget the computers that the simulated iPhone was paired with, and the first and the last leave pictures in its
library.

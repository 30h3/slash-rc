# The iPhone app in the App Store

**State: prepared, not submitted.** Nothing of this has been sent to Apple. What is here: the texts, the notes for whoever reviews the app, the
pictures it takes, what in Apple's rules could stand in the way, and what only the owner can do, in order. Apple's rules and limits were
read on 2026-12-27; they change.

## To decide before the first version

1. **Is slash-rc Cloud in the first version?** It is open now, as a free beta, and the app signs in to it by itself. That brings three of Apple's
   rules with it: a second way to sign in beside GitHub's, deleting the account in the app, and a service that runs while they look. It is also what
   the rule for remote desktops could be held against (see [Risks](#risks)). My pick: with it, as the texts below have it. Apple's own sign-in needs
   the company's team at Apple, and so does the store. **Without it**: a line `ACCOUNT_SERVICE =` in `ios/Store.xcconfig`, so that nobody signs in
   to anything, the sentence about Cloud off the first screen, "AWAY FROM HOME" out of the description, "SIGNING IN" out of the notes, and "Data Not
   Collected" as the privacy answer, also in `PrivacyInfo.xcprivacy`.
2. **Are the other tools named?** Their names belong to others. They are in no field where Apple forbids it: not in the name, the
   subtitle, the keywords or the icon. My pick: name them once in the description, as the website does, and in no picture.
3. **Where is it on sale?** In the EU, Apple shows the address, the phone number and the e-mail address of whoever is a trader there. Whether
   the company is one is for the owner to say. It can also start without the EU.
4. **Is its encryption exempt from US export papers?** `Info.plist` says so for now (`ITSAppUsesNonExemptEncryption`: no). Apple leaves the answer, and
   what follows from a wrong one, to whoever publishes the app. What speaks for it: all algorithms are the ones in Apple's own CryptoKit, the way
   they are used is the published Noise protocol, the app costs nothing, and its source is public. What to look up: whether the US export
   office wants an e-mail about the public source first (15 CFR 742.15(b)), or a short report once a year.

## What the store shows

| Field | Most | |
|---|---|---|
| Name | 30 characters | `slash-rc` |
| Subtitle | 30 characters | `Control your AI sessions` |
| Category | | Developer Tools. Second: Productivity |
| Price | | Free, with nothing to buy in it |
| Age rating | | No to every question gives 4+. Nobody meets anybody in it. One question is the owner's: "Unrestricted Web Access" ("any webpage within the app") gives 16+. Artifacts open in the system's browser within the app. It has no field for an address, but links on such a page lead on |
| Privacy | | **User ID**, linked to the person, for "App Functionality", not for tracking. It is who somebody is at GitHub or at Apple, and only from whoever signs in to use their computers away from home ([every line of what is kept](../docs/accounts.md#what-is-kept)). Nothing for notifications: their service gets this iPhone's address at Apple sealed, uses it while it passes one on, and keeps nothing. Apple [doesn't count that](https://developer.apple.com/app-store/app-privacy-details/) as collecting |
| Copyright | | `2026 30h3 LLC` |
| Support address | | `https://slash-rc.ai` (its last line has the e-mail address, and Apple wants one there) |
| Marketing address | | `https://slash-rc.ai` |
| Privacy policy | | `https://slash-rc.ai/privacy`. **It has to be online before the app is submitted**, and the app's settings lead to it |

Keywords, at most 100 bytes. None repeats the name or the subtitle, which the store searches anyway:

```keywords
coding,agent,terminal,remote,developer,command,approve,permission,prompt,computer,assistant,server
```

The line above the description, at most 170 characters. It can change without a new version:

```promotion
Read along, send the next message, allow or deny a command, answer a question, or stop it. The session stays where it is: on your computer.
```

The description, at most 4,000 characters:

```description
slash-rc puts the AI session that is open on your computer on your iPhone. Read along, send the next message, answer its questions, allow or deny what it wants to run, or stop it. The window on your computer keeps working as before, and the first answer counts.

FROM YOUR IPHONE
• See the command, change or plan itself before you decide, with hidden characters marked
• Say what to do instead: that denies the request, and your words go to the session
• Send pictures along: a screenshot of what looks wrong, or a photo
• Look at what it sends you: screenshots, films, documents
• Answer questions with a choice, with several, or in your own words
• Have all your sessions in one list, from one computer or several. What needs you comes first
• Stop what is running
• Be told while the app is closed that a session needs you, if you turn that on. The notification never says what it is about

WHAT YOU NEED
A computer with macOS or Linux and slash-rc on it. That is free and open source: slash-rc.ai shows how. It works with Claude Code, Codex, OpenCode, Copilot CLI, Antigravity, Hermes Agent and OpenClaw, and with whatever model yours runs on.

No computer at hand? Try the demo in the app.

HOW IT CONNECTS
Straight to your computer, on your own Wi-Fi or over your own VPN. You scan one code, once.

AWAY FROM HOME
Tap "Use it away from home" while you're there, and sign in once, with Apple or GitHub. From then on your sessions reach you anywhere, through slash-rc Cloud. The service passes them on and can't read them. It's a free beta.

PRIVATE
What goes between your iPhone and your computer is encrypted, wherever you are. There are no ads and no analytics, and at home there is no account. The app's keys are in the iPhone's Keychain, and it never writes a conversation down.

slash-rc is an independent project. It isn't made by or affiliated with the makers of the tools it works with.
```

## Notes for the reviewer

At most 4,000 bytes. Beside them Apple wants a name, a phone number and an e-mail address of somebody who answers. What stands in `<>` is still to be
filled in. The video is one of the phone and the computer, taken with a camera: Apple doesn't take a recording of the screen for an app that
[needs another device](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/).

```notes
slash-rc is a companion for the AI coding session that somebody has open on their own computer. The app shows that conversation, and sends messages, answers and decisions back to it. It is free, sells nothing, works at home without an account, and is open source: https://github.com/30h3/slash-rc

WITHOUT A COMPUTER
On the first screen, tap "Try it without a computer". Five made-up sessions answer inside the app as a computer would. Everything the app does with a session can be tried there:
1. "Put the new checkout online" asks to run a command. "Allow once" runs it, "Deny" refuses it, and words written in the field below refuse it and say what to do instead. A change to a file comes next.
2. "Build an app for my notes" asks two questions.
3. "Bring order to my photos" shows a plan to agree to.
4. "Write the release notes" works by itself and is done after half a minute.
5. "Fix the test that fails sometimes" is ready for a message.
"Leave", at the top, ends the demo. Nothing of it is sent or kept.

An account alone would show you nothing: the app needs a computer of your own with a developer tool on it. So we ask you to accept this demo in place of a demo account (guideline 2.1). The attached video shows an iPhone as it pairs with a real computer and works with it.

TESTED ON
<iPhone model, iOS version>; <another one>

WITH A COMPUTER, IF YOU LIKE
You need a Mac with Node.js 20 or later and one of the tools listed on https://slash-rc.ai, on the same Wi-Fi as the iPhone. The site has the commands for each tool. Then type /slash-rc pair in a session, tap "Scan the code" in the app, and scan the code that the computer shows.

WHAT IT ASKS FOR
The camera, to scan that code, which can be pasted as well, and to take a picture for a message. The local network, to reach the computer. Notifications, only once somebody turns them on in the app's settings. To add to the photos, only once somebody saves a picture there that a session sent. Nothing else: photos are chosen on the system's own screen, and go to the person's own computer.

SIGNING IN
For one thing only: "Use it away from home", in Settings, once a computer is paired. It goes through our relay, slash-rc Cloud, and takes a slash-rc account, with Apple or with GitHub (4.8). "Your slash-rc account" in Settings has Sign out and Delete account, which deletes it at once (5.1.1(v)). The account holds who somebody is there, a key for each computer, and some dates.

NOTIFICATIONS
They are off until somebody taps "Turn on" in Settings. The demo hasn't got that part, because nothing in it could send one: it takes a paired computer. Then lock the iPhone and have the tool ask for permission. After ten seconds the iPhone shows "A session needs your attention.", always these words and nothing about the work, and a tap opens that session. Everything else works without them (4.5.4).

NOT A REMOTE DESKTOP
The app shows no screen of the computer and mirrors no software (4.2.7). It shows one conversation that its owner has shared, with the pictures and files in it, in its own interface, like a chat or a terminal app. Everything runs on the person's own computer. The app loads no code (2.5.2): what the computer sends is shown, and never run. A web page that a session published on claude.ai opens in SFSafariViewController.

ENCRYPTION
Only Apple's CryptoKit, used as in the published Noise protocol, to protect what goes between the phone and the computer.
```

## Pictures

PNG or JPEG without transparency, one to ten for each size, of the app itself. Two of [Apple's
sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) will do; it makes the smaller ones from them:

| Apple's name for it | Pixels | Simulated iPhone |
|---|---|---|
| iPhone with Dynamic Island (medium display) | 1206 × 2622 | iPhone 17 |
| iPhone with Dynamic Island (large display) | 1320 × 2868 | iPhone 17 Pro Max |

From April 2027 on, an app built with the iOS 27.1 SDK or later also needs pictures for the iPhone Duo: 1398 × 2034 outside and 2007 × 2853 inside.

The first three are what people see in a search. In this order:

1. A command, with **Deny** and **Allow once**: what the app is for
2. The conversation, with an answer and the field for the next message
3. The list, with one session that needs you
4. A question with its choices
5. A plan
6. The first one again, at night

`node ios/test/pictures.mjs <id> <folder> store` takes these six on the simulated iPhone that you name, with made-up names and no other company's.

## Risks

What in [Apple's guidelines](https://developer.apple.com/app-store/review/guidelines/) could be held against the app, the likeliest first:

| Rule | What it says | How it stands |
|---|---|---|
| 2.1(a) | A reviewer has to be able to try everything. A demo inside the app may stand in for an account "with prior approval by Apple" | The app does nothing without a computer, so the demo carries the review. The notes ask for that approval. To ask before: [half an hour with App Review](https://developer.apple.com/help/app-review/before-submitting-for-review/app-review-appointment/), by video, which promises nothing |
| 4.2.7 | An app that mirrors "specific software or services" of a computer has to stay on the local network | slash-rc shows no screen and mirrors no program. But a reviewer may see it that way. At home it keeps to the rule even then; **slash-rc Cloud wouldn't**. If Apple insists, the app goes without Cloud ([how](#to-decide-before-the-first-version)). Apps that do the same over the internet are in the store |
| 4.8 | An app that signs people in through another company also has to offer a way that asks for a name and an address at most, lets them hide that address, and doesn't follow them | **With GitHub's alone it would be refused.** Apple's own is built in and doesn't show until `APPLE_SIGN_IN` in `ios/Store.xcconfig` says so. It asks for no name and no address |
| 5.1.1(v) | Whoever can make an account in the app has to be able to delete it there | *Delete account* in Settings, and on the first screen for whoever has unpaired every computer. It asks once, and says what follows |
| 2.3.1, 2.1 | Nothing may be promised that isn't there, and what is there has to work while they look | The account service and the relay have to run, and take Apple's sign-in, from the day the app is submitted |
| 5.2.1, 2.3.7 | No names or brands of others without their leave | Only as the names of the tools it works with, in the description and in the app, with the sentence that slash-rc isn't theirs. Not in the name, subtitle, keywords, icon or pictures |
| 5.1.2(i) | Who shares personal data with an AI company has to say so and ask | The app sends to nobody but the person's own computer. The tool there goes on using the company that the person chose for it. The privacy page says so |
| 2.4.1 | iPhone apps should run on an iPad | It does, in the iPhone's shape. A layout of its own for the iPad doesn't exist |
| 2.5.5 | It has to work on a network with IPv6 only | The demo needs no network. At home the phone uses the address in the code that it scanned |
| 4.5.4 | Notifications may not be needed for the app to work, and may not carry anything confidential | They are off until somebody turns them on, say the same sentence always, and nothing depends on them |
| 4.2 | More than a website in a frame | It's written in Swift and has no web view |

## What only the owner can do, in order

1. **Decide** the four points at the top.
2. **Put the privacy page online**, and open the support address once to see that both work.
3. **Join the Apple Developer Program as a company** (99 USD a year). Apple wants its D-U-N-S number, a website and an e-mail address on a domain that
   belongs to it, and somebody who may sign for it. That can take a while, so begin with it. With a person's own membership, the store shows
   that person's name as the seller.
4. **Try the app on a real iPhone**: [the list](../docs/iphone-checklist.md#d-the-iphone-app). Apple asks for that, and no simulator has a camera or the
   question about the local network. Film the video for the reviewer on the way: the pairing, a command, a message.
5. **Register `ai.slash-rc.app`** with the company's team, and with no other, and turn on Push Notifications and Sign in with Apple for it. An
   identifier can stay with the Apple Account that uses it first.
6. **Set up the push service** ([how](../docs/push.md#running-one)), and put the line that it gives you for the app into `ios/Store.xcconfig`, as `PUSH_KEY`.
   As long as that is empty the app has no notifications. To begin without them, take their line out of the description, and their paragraph and their
   sentence out of the notes.
7. **Turn on Apple's sign-in**: give the account service what it needs from Apple ([how](../docs/accounts.md)), and once it is online, put
   `APPLE_SIGN_IN = YES` into `ios/Store.xcconfig`. Try it on a real iPhone, with TestFlight: no simulator has shown more of it than the button.
8. **Make the app's record in App Store Connect**: the name, English, that identifier. If the name is taken, this is where it shows. Accept Apple's
   agreement for free apps.
9. **Fill in** the texts above, the pictures, the age rating, the privacy answer, the countries, and in the EU whether the company is a trader.
10. **Build and upload.** In Xcode, signed in with the company's team, or in a terminal from the repository's folder:
    ```sh
    xcodebuild archive -project ios/SlashRC.xcodeproj -scheme SlashRC -destination generic/platform=iOS \
      -xcconfig ios/Store.xcconfig DEVELOPMENT_TEAM=<id> -archivePath <folder>/SlashRC.xcarchive
    ```
    then Window, Organizer, **Distribute App**. Every upload needs a higher build number (`CURRENT_PROJECT_VERSION`).
11. **Try that build with TestFlight** on your own iPhone first, notifications too: only this build gets them the way the store's does. Up to 100 people
    of the company's own team can.
12. **Submit it**, with the notes above and the video. Choose to release it yourself, so that it doesn't appear by surprise.

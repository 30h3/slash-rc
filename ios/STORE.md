# The iPhone app in the App Store

**State: in App Store Connect as a draft, not submitted.** Build 3 (1.0) of version 0.6.0 is uploaded, on 2026-12-31. The company is in Apple's developer program since 2026-12-30. What is here:
[what is still missing](#what-is-still-missing), the texts, the notes for whoever reviews the app, the pictures it takes, what in Apple's rules could stand
in the way, and what only the owner can do, in order. Apple's rules and limits were read on 2026-12-27, those on people (1.2), privacy and age on 2026-12-31; they change.

## What is still missing

For the first version: with slash-rc Cloud, both ways to sign in, and not in the EU, as the owner decided on 2026-12-30. The numbers are the steps [below](#what-only-the-owner-can-do-in-order).

| | What | Who | Step |
|---|---|---|---|
| **At Apple** | The key for signing in and the key for notifications. The identifier `ai.slash-rc.app` is registered, with both capabilities | Owner | 4 |
| | The draft still has the texts, pictures and privacy answers from before people could share sessions, and build 2 | Owner | 9 |
| **Services** | The account service takes Apple's sign-ins, and one has worked, on a real iPhone | Owner, then a test | 5 |
| | The push service runs, and its line is in `ios/Store.xcconfig`. Or the first version goes without notifications | Owner | 6 |
| | The web app, the relay and the account service that this version talks to are online: getting in by a number and *Connections* need all three, and slash-rc on the computer in the version that has them | Whoever publishes | 7 |
| **On a real iPhone** | [The list](../docs/iphone-checklist.md#d-the-iphone-app), also for getting in by a number, letting in another phone, Connections and Apple's button, and [with two people](../docs/iphone-checklist.md#f-two-people-with-two-iphones). A simulator has shown most of it, but neither Apple's sheet nor the page for reporting | Owner | 7 |
| **People** | Somebody reads hello@slash-rc.ai and answers in time. The notes promise 2 days, as the owner chose | Owner | 1 |
| **Texts** | In the notes: the iPhones it was tested on. For the review: a name, a phone number and an e-mail address | Owner | 9 |
| | The video for the reviewer, taken with a camera | Owner | 7 |
| **Pictures** | Taken on 2026-12-31 with 0.6.0, seven in each of the two sizes, not in App Store Connect yet. The seventh is a proposal. Again if one of these screens has changed by then | Owner | 9 |
| **Answers** | [Privacy](#the-privacy-answers), age, encryption, and the countries without those of the EU | Owner | 1, 9 |

## To decide before the first version

1. **Is slash-rc Cloud in the first version?** Decided: yes. The app signs in to it by itself, on its first screen, and a new phone finds its computers
   that way. That brings three of Apple's rules with it: a second way to sign in beside GitHub's, deleting the account in the app, and services that run while
   they look. It is also what the rule for remote desktops could be held against (see [Risks](#risks)). **Without it**: a line `ACCOUNT_SERVICE =` in
   `ios/Store.xcconfig`, so that nobody signs in to anything, "AWAY FROM HOME" and "SHARE A SESSION" out of the description, "SIGNING IN" and "PEOPLE" out of the notes, the second sentence out of the line above the description, and "Data Not
   Collected" as the privacy answer, also in `PrivacyInfo.xcprivacy`.
2. **Are the other tools named?** Their names belong to others. They are in no field where Apple forbids it: not in the name, the
   subtitle, the keywords or the icon. My pick: name them once in the description, as the website does, and in no picture.
3. **Where is it on sale?** In the EU, Apple shows the address, the phone number and the e-mail address of whoever is a trader there. Whether
   the company is one is for the owner to say. Decided: not in the EU for now, so nothing has to be said about that yet.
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
| Age rating | | **16+**, as the owner chose. The [terms of Cloud](https://slash-rc.ai/terms) ask for 16 years, and then Apple [wants](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/) at least that: "Override to Higher Age Rating", 16+. "Messaging and Chat": **yes**, two people can write to each other by way of a session. "User-Generated Content": **no**, Apple means "broad distribution", and here one person shares with another. If a reviewer sees that otherwise, a yes changes nothing: both give 4+ by themselves. "Unrestricted Web Access": yes is the safe answer, and gives 16+ as well. Artifacts open in the system's browser within the app, and links there lead on. Parental controls and age assurance: no |
| Privacy | | **User ID** and **Contacts**, linked to the person, for "App Functionality", not for tracking. They are who somebody is at GitHub or at Apple, their user name, and whom they are connected with, and only from whoever signs in. [Row by row](#the-privacy-answers) |
| Copyright | | `2026 30h3 LLC` |
| Support address | | `https://slash-rc.ai` (its last line has the e-mail address, and Apple wants one there) |
| Marketing address | | `https://slash-rc.ai` |
| Privacy policy | | `https://slash-rc.ai/privacy`. **It has to be online before the app is submitted**, and the app's settings lead to it |

### The privacy answers

"Do you or your third-party partners collect data from this app?" **Yes.** Then, for each kind that Apple asks about:

| Apple's kind | Answer | Why |
|---|---|---|
| Identifiers: **User ID** | Yes. For "App Functionality", linked to the person, not for tracking | The number and name at GitHub, or the number at Apple, of whoever signs in, and the user name that they pick, with a key and two dates for each of their computers ([every line of what is kept](../docs/accounts.md#what-is-kept)) |
| Contacts: **Contacts** | Yes. For "App Functionality", linked to the person, not for tracking | Who is connected with whom, who asks, and who is blocked, by user name. Apple [means](https://developer.apple.com/app-store/app-privacy-details/) "a list of contacts in the user's phone, address book, or social graph", and the last is what the service keeps. **Fairly sure**: Apple gives no example of such a list that the app made itself. To name it is the safe side. The app never asks for the iPhone's address book |
| Identifiers: Device ID | No | The push service gets this iPhone's address at Apple sealed, uses it while it passes a notification on, and keeps nothing. Apple [doesn't count that](https://developer.apple.com/app-store/app-privacy-details/) as collecting |
| Contact Info | No | Neither GitHub nor Apple is asked for a name or an e-mail address. A name at GitHub is a handle, which Apple counts as a User ID |
| User Content: messages, photos, other | No | They go to the person's own computer, and what is shared or suggested to the other person's. The relay passes it on, can't read it and keeps nothing. Apple calls it collecting only if we could "access it for a period longer than what is necessary". **Quite sure** |
| User Content: Customer Support | No | A report is a mail that somebody writes in their own app for mail and sends themselves. This app sends nothing. **Fairly sure**: a form in the app would be another matter |
| Location, Usage Data, Diagnostics, Browsing, Search, Purchases, Financial, Health, Sensitive | No | Nothing of it is asked for or sent. There are no analytics |
| Tracking | No | |

`PrivacyInfo.xcprivacy` in the app says the same, and a test compares it with the row above for the store.

Keywords, at most 100 bytes. None repeats the name or the subtitle, which the store searches anyway:

```keywords
coding,agent,terminal,remote,developer,command,approve,permission,prompt,computer,assistant,server
```

The line above the description, at most 170 characters. It can change without a new version:

```promotion
Read along, allow or deny a command, answer a question, or stop it, from anywhere. New: share a session with somebody you know. What they suggest waits for your yes.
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
• With slash-rc Cloud, give a session a name of your own and, in Claude Code, switch models and run commands
• Be told while the app is closed that a session needs you, if you turn that on. The notification never says what it is about, and names nobody

WHAT YOU NEED
A computer with macOS or Linux and slash-rc on it. That is free and open source: slash-rc.ai shows how. It works with Claude Code, Codex, OpenCode, Copilot CLI, Antigravity, Hermes Agent and OpenClaw, and with whatever model yours runs on.

No computer at hand? Try the demo in the app.

HOW IT CONNECTS
At home, straight to your computer, on your own Wi-Fi or over your own VPN. You scan one code, once, and need no account.

AWAY FROM HOME
Sign in once, with Apple or GitHub, and let the phone in with a number that you type on your computer. From then on it finds your computers by itself, on any network, through slash-rc Cloud. The service passes your sessions on and can't read them.

SHARE A SESSION
Let somebody watch a session of yours: from now on, or from its beginning. You connect by user name, both of you agree, and you type the number that their phone shows, once. They can make suggestions, and nothing they suggest reaches the session until you send it. Stop sharing, block or report somebody at any time. Nobody can be searched for. Both of you sign in for this.

WHAT IS CONNECTED
With slash-rc Cloud, see by computer which phones and chat apps are connected, and where each session is open. End a connection with a tap, or let in another phone of yours.

PRIVATE
What goes between your iPhone and your computer is encrypted, wherever you are. There are no ads and no analytics, and at home there is no account. The app's keys are in the iPhone's Keychain, and it never writes a conversation down.

slash-rc is an independent project. It isn't made by or affiliated with the makers of the tools it works with.
```

## Notes for the reviewer

At most 4,000 bytes. Beside them Apple wants a name, a phone number and an e-mail address of somebody who answers. What stands in `<>` is still to be
filled in. The video is one of the phone and the computer, taken with a camera: Apple doesn't take a recording of the screen for an app that
[needs another device](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/).

```notes
slash-rc is a companion for the AI coding session that somebody has open on their own computer. The app shows that conversation, and sends messages, answers and decisions to it. Free, nothing to buy, open source: https://github.com/30h3/slash-rc

WITHOUT A COMPUTER
On the first screen, tap "Try it without a computer". Made-up sessions answer inside the app:
1. "Put the new checkout online" asks to run a command: "Allow once", "Deny", or write what to do instead. A change to a file follows.
2. "Build an app for my notes" asks two questions.
3. "Bring order to my photos" shows a plan to agree to.
4. "Write the release notes" works by itself for half a minute.
5. "Fix the test that fails sometimes" is shared with "anna", who suggests something: "Send" or "Dismiss". Type / for commands. Its menu has the name and the model.
6. "Plan the summer trip" is shared by "ben": you only watch and suggest. Its menu has "Report ben".
"Leave" ends the demo. The app sends and keeps nothing of it.

An account alone shows little: the app needs a computer with a developer tool. So please accept this demo in place of a demo account (2.1). The video shows an iPhone with a real computer.

TESTED ON
<iPhone model, iOS version>; <another one>

WITH A COMPUTER, IF YOU LIKE
A Mac with Node.js 20 or later and a tool listed on https://slash-rc.ai, on the iPhone's Wi-Fi. The site has the commands. Type /slash-rc pair in a session, tap "Scan the code", and scan it. No account needed.

PEOPLE (1.2)
Sharing is private, between two people who know each other. Nobody can be searched for, there is no public content, and no chat with strangers: one types the other's whole user name, the other has to accept, and then a six-digit number is typed once for each phone.
- Filter: nothing a guest writes reaches a session until its owner has read it and taps "Send". Hidden characters are marked. User names that insult or pass for somebody official can't be picked.
- Block: on a person's page and at each request. It ends what the two share.
- Report: in the same places and where a guest watches. It opens a mail to us with the user names filled in. Sessions are encrypted end to end, so we know what we are told. We answer within 2 days, and can take a user name away or block the account.
- Contact: hello@slash-rc.ai, in the app and on https://slash-rc.ai

SIGNING IN
Optional: a code and the demo work without it. With Apple or GitHub (4.8), it finds one's computers from any network through our relay, and gives a user name and people. "Your account", under Connections, has Sign out and Delete account, which deletes at once (5.1.1(v)).

WHAT IT ASKS FOR
Camera: to scan the code, or take a picture for a message. Local network: to reach the computer. Notifications: once turned on in Settings. Adding to photos: once a picture is saved.

NOTIFICATIONS
Off until turned on in Settings, which takes a computer: one's own, or one that somebody shares a session from (4.5.4). They say one of three fixed sentences and never what it is about: "A session needs your attention.", "Someone shared a session with you.", "Someone suggested something for a session."

NOT A REMOTE DESKTOP
The app shows no screen of the computer and mirrors no software (4.2.7). It shows conversations in its own interface, like a chat app, and runs no code that it receives (2.5.2). A page published on claude.ai opens in SFSafariViewController.

ENCRYPTION
Only Apple's CryptoKit, used as in the published Noise protocol.
```

## Pictures

PNG or JPEG without transparency, one to ten for each size, of the app itself. Two of [Apple's
sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) will do; it makes the smaller ones from them:

| Apple's name for it | Pixels | Simulated iPhone |
|---|---|---|
| iPhone with Dynamic Island (medium display) | 1206 × 2622 | iPhone 17 |
| iPhone with Dynamic Island (large display) | 1320 × 2868 | iPhone 17 Pro Max or 18 Pro Max |

From April 2027 on, an app built with the iOS 27.1 SDK or later also needs pictures for the iPhone Duo: 1398 × 2034 outside and 2007 × 2853 inside.

The first size is the one that Apple requires for an iPhone app. With a headline above the phone, as in the set for the store, the second can be made from the same pictures: the
screen is scaled down into the frame either way.

The first three are what people see in a search. In this order:

1. A command, with **Deny** and **Allow once**: what the app is for
2. The conversation, with an answer and the field for the next message
3. The list, with one session that needs you
4. A question with its choices
5. A plan
6. The first one again, at night
7. A session that somebody watches, with what they suggest: a proposal, with the headline "Share your session. Stay in charge."

`SLASH_RC_SIMULATOR=<id> node ios/test/pictures-store.mjs <folder>` takes them as JPEG on the simulated iPhone that you name, with made-up names and no other company's.

## Risks

What in [Apple's guidelines](https://developer.apple.com/app-store/review/guidelines/) could be held against the app, the likeliest first:

| Rule | What it says | How it stands |
|---|---|---|
| 2.1(a) | A reviewer has to be able to try everything. A demo inside the app may stand in for an account "with prior approval by Apple" | The app does nothing without a computer, so the demo carries the review. Apple wants it to show "your app's full features": it has sharing, suggestions, commands and reporting, but not user names, requests, blocking, notifications and signing in. Those the reviewer sees by signing in, or in the video. The notes ask for that approval. To ask before: [half an hour with App Review](https://developer.apple.com/help/app-review/before-submitting-for-review/app-review-appointment/), by video, which promises nothing |
| 4.2.7 | An app that mirrors "specific software or services" of a computer has to stay on the local network | slash-rc shows no screen and mirrors no program. But a reviewer may see it that way. At home it keeps to the rule even then; **slash-rc Cloud wouldn't**. If Apple insists, the app goes without Cloud ([how](#to-decide-before-the-first-version)), and without people. Apps that do the same over the internet are in the store |
| 1.2 | Where people send each other something there have to be a filter before it is posted, a way to report it "and timely responses", blocking, and a published contact. Nothing in the rule exempts private sharing | All four are there, and the notes have a paragraph on them. The filter is a person: nothing a guest writes reaches a session until its owner sends it. User names are filtered as well: insults, and names that pass for the service or for a company, can't be had. After a report the owner can [take a name away](../docs/accounts.md#taking-a-user-name-away) or [shut the account out](../docs/accounts.md#shutting-somebody-out). **The weakest points**: what an owner shares goes to the guest unfiltered, the filter for names is a list of clear cases in some languages, and an answer in time takes somebody who reads the mail. Without all this: no people in the first version |
| 4.8 | An app that signs people in through another company also has to offer a way that asks for a name and an address at most, lets them hide that address, and doesn't follow them | **With GitHub's alone it would be refused.** Apple's own button is the first of the two in the build for the store (`APPLE_SIGN_IN` in `ios/Store.xcconfig`). It asks for no name and no address |
| 5.1.1(v) | Whoever can make an account in the app has to be able to delete it there | *Delete account* under *Connections*, and on the first screen for whoever is signed in and has no computer. It asks once, and says what follows. And nobody is made to sign in: a code and the demo do without |
| 2.3.1, 2.1 | Nothing may be promised that isn't there, and what is there has to work while they look | The account service and the relay have to run, and take Apple's sign-in, from the day the app is submitted |
| 2.2 | No betas, trials or tests in the store | Neither the texts nor the app call Cloud a beta, though the web app does. That it will cost something one day brings in rule 3.1.1, Apple's own way of paying, on the day it does |
| 5.2.1, 2.3.7 | No names or brands of others without their leave | Only as the names of the tools it works with, in the description and in the app, with the sentence that slash-rc isn't theirs. Not in the name, subtitle, keywords, icon or pictures |
| 5.1.2(i) | Who shares personal data with an AI company has to say so and ask | The app sends to nobody but the person's own computer. The tool there goes on using the company that the person chose for it. The privacy page says so |
| 2.4.1 | iPhone apps should run on an iPad | It does, in the iPhone's shape. A layout of its own for the iPad doesn't exist |
| 2.5.5 | It has to work on a network with IPv6 only | The demo needs no network. At home the phone uses the address in the code that it scanned |
| 4.5.4 | Notifications may not be needed for the app to work, and may not carry anything confidential | They are off until somebody turns them on, say one of three fixed sentences with nobody's name, and nothing depends on them |
| 4.2 | More than a website in a frame | It's written in Swift and has no web view |

## What only the owner can do, in order

1. **Decide** what is open at the top: 2 and 4. And who reads the mail to hello@slash-rc.ai, and how fast they answer.
2. **Put the privacy page online**, and open the support address once to see that both work.
3. **Accept the agreements** that Apple shows the company in the developer portal and in App Store Connect. The first one there who may sign for the company
   does that. Note the Team ID, ten letters and digits.
4. **Register, under Certificates, Identifiers & Profiles**, with the company's team and no other. The first line is done.

   | What | With | For |
   |---|---|---|
   | *App ID*, explicit, `ai.slash-rc.app` | The capabilities **Sign in with Apple** (as a primary App ID) and **Push Notifications** | The app. Its entitlements are in `ios/Store.entitlements` |
   | *Key* with **Sign in with Apple**, configured for that App ID | The file `AuthKey_….p8`. It can be downloaded once | The account service |
   | *Key* with **Apple Push Notifications**, production | Another file, or the same key with both | The push service |
   | *Services ID*, such as `ai.slash-rc.account`, with Sign in with Apple for that App ID, the domain `account.slash-rc.ai` and the return URL `https://account.slash-rc.ai/in/apple/back` | | Apple's button on the website. **Not now**: Apple [allows it](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple) only once an app that has it is in the store |

   The app needs no return URL, no associated domain and no address for private e-mails: it asks Apple for neither a name nor an address.
5. **Open Apple's sign-in at the account service** ([how](../docs/accounts.md#apple)): `node keys.mjs apple` in `accounts/` asks for the file, the Team ID and
   the app's ID, and puts them in as the secret `APPLE`. Leave the Services ID empty until the app is in the store: the website goes on with GitHub alone.
   The build for the store already has the button (`APPLE_SIGN_IN = YES` in `ios/Store.xcconfig`), so without this step it leads to an error.
   What nobody knows yet: whether Apple's answer to the app's code has the `nonce` in it. If it doesn't, the service writes `wrong_nonce` and lets nobody
   in with Apple, and has to be changed before anything is submitted.
6. **Set up the push service** ([how](../docs/push.md#running-one)), and put the line that it gives you for the app into `ios/Store.xcconfig`, as `PUSH_KEY`.
   As long as that is empty the app has no notifications. To begin without them, take their line out of the description, and their paragraph and their
   sentence out of the notes.
7. **Try the app on a real iPhone**, with the services that it will use: [the list](../docs/iphone-checklist.md#d-the-iphone-app). Apple asks for that, and no
   simulator has a camera, Apple's sign-in or the question about the local network. Film the video for the reviewer on the way: the pairing, a command,
   a message, and with a second person a request, accepting it, sharing, a suggestion, and blocking.
8. **Make the app's record in App Store Connect**: the name, English, that identifier. If the name is taken, this is where it shows.
9. **Fill in** the texts above, the pictures, the age rating, the privacy answers, the countries, without those of the EU.
10. **Build and upload.** In Xcode, signed in with the company's team, or in a terminal from the repository's folder:
    ```sh
    xcodebuild archive -project ios/SlashRC.xcodeproj -scheme SlashRC -destination generic/platform=iOS \
      -xcconfig ios/Store.xcconfig DEVELOPMENT_TEAM=<id> -archivePath <folder>/SlashRC.xcarchive
    ```
    then Window, Organizer, **Distribute App**. Every upload needs a higher build number (`CURRENT_PROJECT_VERSION`).
11. **Try that build with TestFlight** on your own iPhone first, Apple's sign-in and notifications too: only this build gets them the way the store's does. Up to 100 people
    of the company's own team can.
12. **Submit it**, with the notes above and the video. Choose to release it yourself, so that it doesn't appear by surprise.

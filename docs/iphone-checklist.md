# Trying it on a real iPhone

Everything else is tested by script and in WebKit, the iPhone's browser engine, on a computer. That can't show what the camera, the
Home Screen, a locked screen and a change of network do. This list is for that, about 20 minutes with one phone.

**Status: of A to C only the pairing through Cloud and messages over mobile data have been done with version 0.4.0 (2026-12-30), D has only
begun, and E and F are new.**

Write down the date, the phone and its iOS version, then a result per line: **passed**, **failed** (and what happened), or **not tried**.
Leave a line empty rather than guess.

You need: Claude Code running in tmux with a throwaway project, the phone on the same Wi-Fi, and for part B a relay and app that the
phone can reach over HTTPS ([self-hosting](cloud/self-hosting.md)).

## A. At home

| | Do this | It should | Result |
|---|---|---|---|
| A1 | `/slash-rc`, then point the Camera at the code in the terminal, about 30 cm away | Offer to open it in Safari | |
| A2 | Open it | Ask to be added to the Home Screen, with the steps | |
| A3 | Safari's menu (the lines in its bar), Share, View More, Add to Home Screen, Add: that is iOS 27.3. Open slash-rc from the Home Screen | Open without Safari's bars, pair by itself, and show the session | |
| A4 | Scan the same code again | Say that the code was used | |
| A5 | Send "What's in this folder?" | Show it once, then what Claude is doing, then its reply, in one piece once it's written | |
| A6 | Have Claude run a command that needs permission. Tap **Allow once** | Run it, and close the prompt in the terminal | |
| A7 | The same, and tap **Deny** | Not run it, stop there, and ask what Claude should do instead. Write that, and Claude goes on with it | |
| A7b | The same, but write what to do instead while the prompt is open, and send it | Deny it, and Claude goes on with what you wrote | |
| A8 | The same, but answer in the terminal | Close on the phone, and say it was answered at the computer | |
| A9 | Have Claude ask a question with choices. Answer on the phone | Go on with your answer | |
| A10 | Ask for something long. Tap the button with the square in the message box | Stop at once | |
| A11 | Lock the phone for a minute while Claude works. Unlock it | Catch up by itself, with nothing twice and nothing missing | |
| A12 | Turn Wi-Fi off and on | Say it's disconnected with the buttons off, then come back | |
| A13 | Turn the text size up to the largest (Settings, Accessibility) | Stay readable, with nothing cut off | |
| A14 | Turn VoiceOver on and answer a permission prompt with it | Read out what is asked and which button is which | |
| A15 | On a permission prompt, tap **Answer at the computer** | Put the prompt away and say "Asking at the computer" until you have answered it there | |
| A16 | Tap **+** in the message box and take a photo, the phone held upright. Send it with a question about it | Show it small in the conversation, upright. Claude looks at it without asking, and answers. A tap shows it large, and a swipe back closes that | |
| A17 | Choose three pictures from your library at once, one of them a screenshot. Take one out again, and send the others without a word | Show them above the words while you choose, and send two | |
| A18 | Copy a picture in another app, and paste it into the message box | Show it above the words | |

## B. Through slash-rc Cloud

| | Do this | It should | Result |
|---|---|---|---|
| B1 | `/slash-rc cloud` in a session, phone on **mobile data**. Scan the code | Open the app in Safari and ask to be added to the Home Screen | |
| B2 | Add it, open it from the Home Screen | Show a 6-digit number and the computer's name | |
| B3 | Type a wrong number: `/slash-rc confirm 000000` | Refuse it, and count the tries | |
| B4 | Type the right one | Pair, and show the session. The number never appears in Claude's conversation | |
| B5 | Settings, **Turn on notifications** | Ask iOS for permission only then, after your tap | |
| B6 | Leave the app open on the session and have Claude ask for permission | Show the prompt, and send no notification | |
| B7 | Lock the phone. Have Claude ask for permission | Notify within about 15 seconds: "A session needs your attention.", nothing more | |
| B8 | Tap the notification | Open slash-rc, connect, and show that prompt | |
| B9 | With the session open, walk out of Wi-Fi range or turn Wi-Fi off, so the phone goes to mobile data | Reconnect by itself within seconds, at the same place in the conversation | |
| B10 | Put the phone in flight mode. Answer a prompt at the computer. Leave flight mode | Show that it was answered, with nothing left to tap | |
| B11 | Put the phone in flight mode while a prompt is open, and tap **Allow** | Not take the tap, and not send it later | |
| B12 | **Deny** a prompt, then stop a turn with the square, over mobile data | As at home | |
| B13 | Put the computer to sleep | Say that it can't be reached and has to be awake and online | |
| B14 | Wake it | Come back by itself | |
| B15 | `~/.slash-rc/slash-rc devices`, then `unpair <id>` while the app is open | Lose access at once and say it was unpaired. No more notifications | |
| B16 | Pair it again, then `/slash-rc cloud off` | Lose the session, and stay paired. The app says that the computer isn't connected, once nothing else is shared through Cloud | |
| B17 | Send three photos over mobile data, and turn flight mode on while it says "Sending 2 of 3…". Turn it off again and tap **Send again** | Say that it wasn't sent, and send nothing by itself. Then send all three, once | |

## C. Things that only a real phone shows

| | Look at | Result |
|---|---|---|
| C1 | The app's icon and its name on the Home Screen, in light, dark and tinted mode | |
| C2 | The keyboard: the header stays at the top, the message field above the keyboard, and the last message in sight. With a request open: its question and command show while you write, and are where they were once the keyboard has gone | |
| C2b | The same from the Home Screen, after turning the phone sideways and back while you write. In Apple's simulator (iOS 27.3) the field is then behind the keys until the app is opened anew: Safari says that the keyboard covers no more than the bar above it. It says so to a page with nothing but a text field, too | |
| C3 | The notch and the home bar cover no button, upright and sideways | |
| C4 | The battery after an hour with the app open on a busy session | |
| C5 | A session of several hours, with the phone in and out of the pocket | |

## D. The iPhone app

For the app in [`ios/`](../ios/README.md), which you put on your iPhone yourself. It has been in Apple's simulator (iOS 27.3). That has no camera, no
Wi-Fi of its own, no mobile data and no address at Apple, its lock screen has no passcode, and its Keychain isn't the real one. **Status: begun on
2026-12-27, with an iPhone 17 Pro and iOS 27.2.1. What has no result below hasn't been done.**

| | Do this | It should | Result |
|---|---|---|---|
| D1 | [Put it on your iPhone](../ios/README.md#put-it-on-your-iphone) and open it | Say "All your computers on this phone", with **Try it without a computer** in sight without scrolling | 2026-12-27: it opened, with the first screen of then |
| D2 | Tap **Scan the code**, and refuse the camera | Say so, with a button to its settings. Allow it there and come back | |
| D3 | `/slash-rc pair` in a session, then scan the code in the terminal and hold the phone there for a few seconds | Read it from about 30 cm, ask whether it may find devices on the local network, and pair once: `~/.slash-rc/slash-rc devices` has the phone in one line | 2026-12-27: it paired and reached the computer. Whether by the camera wasn't noted, nor the few seconds |
| D4 | In the iPhone's settings, under Privacy & Security, Local Network, turn slash-rc off and on again | Say that iOS keeps it from your network, with a button to the settings, then connect | |
| D5 | A5 to A12 and A15 above, in this app | The same | 2026-12-27: A5 passed, messages arrive. A6 passed: four prompts, one of them for the session. After an update of slash-rc on the computer, and one of the app, it came back by itself, still paired |
| D6 | On mobile data: `/slash-rc cloud pair`, scan, type the number it shows | Pair, and work as at home | |
| D7 | B9 to B14 above, in this app | The same | |
| D7b | Pair it both ways, and share a session with `/slash-rc` and `/slash-rc cloud`. Type a few words in it, then turn Wi-Fi off | Have that session once in the list. Say in the open conversation that the computer is connected through slash-rc Cloud. Go back and open it again: it works, and the words are in the field. With Wi-Fi back on, the list goes through home again | |
| D7c | At home, turn **Use it away from home** on. Open a long conversation, scroll up in it, type a few words, and leave home with it open. Send the words outside, and come back with it still open. Then lock the iPhone for ten minutes, and unlock it at home | Outside, say "Reconnecting…" for a few seconds at most and then go on by itself, at the same place and with the words still in the field. Send them once. Back home, and after unlocking, be connected at the same place, without a tap | 2026-12-28: turning it on worked. Through a relay on the internet messages arrived, a question was answered, and pictures and films showed. The way out of the house and back with a conversation open: not yet |
| D8 | Restart the iPhone and open the app | Still be paired | |
| D9 | Lock the iPhone for ten minutes with a prompt open | Show that prompt again, with nothing allowed by itself | |
| D10 | Open the list of open apps | Show an empty page for slash-rc, and not the conversation | |
| D11 | Swipe from the left edge in a session. Turn the phone sideways and back while you write | Go back to the list. Keep the message field above the keyboard | |
| D12 | Turn VoiceOver on. Allow one prompt, deny another, answer a question | Say what is asked, which button is which and what became of it, and go on from there without starting at the top | |
| D13 | Set the text size to the largest | Stay readable, with nothing cut off | |
| D14 | Begin a message, have a prompt come up, let the keyboard correct a word, and send | Ask first whether the words are for that prompt | |
| D15 | With a keyboard connected: hold Return with words in the field, and hold Space on **… more lines** above the buttons of a long command | Send once. Show the lines once, and decide nothing | |
| D16 | Delete the app and install it again | Say "All your computers on this phone", and know neither a computer nor an account | |
| D17 | Have a tool ask for a password: Hermes does, for a command that needs one. Type it, upright and sideways | Keep the keyboard open, show dots, and send it once. It stands nowhere afterwards | |
| D18 | The battery after an hour on a busy session | | |
| D19 | Stay at the end of a conversation while Claude works on something longer. Then tap a step, and something it thought | Show each step and each thought as one grey line, and at the end for how long Claude has been at it. A tap opens the line where it is | |
| D20 | Tap **+** in the message box. Choose three photos, take one with the camera, and paste a screenshot. Take one out, and send the others with a question about them. Then look at them on another phone | Show each in the box above the words, then in the message, and large at a tap. Claude says what is on them. Nothing in the files on the computer says where the photos were taken | |
| D21 | From here on with a build that has a push service ([how](../ios/README.md#notifications-in-your-own-build)). Settings, **Turn on** under Notifications | Ask iOS for permission only then, and say "On." once you allow it | |
| D22 | Lock the iPhone and have a tool ask for permission: at home, then through slash-rc Cloud on mobile data | Ring once each time, after about ten seconds: "A session needs your attention.", nothing more | |
| D23 | Tap it. Do that again after you have swiped the app away, and once more with a session that is done with its turn while another one is open | Open slash-rc with that prompt, or with the session that is done | |
| D24 | Leave the app open, and have the tool ask | Show the prompt, and no notification | |
| D25 | **Send a test** with the app open, and once more, locking the iPhone at once | Show it within seconds, both times | |
| D26 | Paired both ways: turn Wi-Fi off, then turn notifications off. Have the tool ask, twice. Turn them on again | Not ring, by either way. Ring again afterwards | |
| D27 | Take the permission away in the iPhone's settings and come back. Give it again and come back | Say "Blocked.", then "On.", and ring again | |
| D28 | Turn notifications off, flight mode on, and try to turn them on | Say after a quarter of a minute that this iPhone couldn't reach Apple, and stay off | |
| D29 | The same app from TestFlight: D21 to D23 | The same. Apple has another address for these builds | |

Signing in, getting in by a number, and Connections. D30 to D32 need the [build for the store](../ios/STORE.md) and an account service that has its [key from Apple](accounts.md#apple). For the
others a sign-in with GitHub does. **D30 comes first:** if it fails, the account service has to be changed before anything goes to Apple.

| | Do this | It should | Result |
|---|---|---|---|
| D30 | **Apple's sign-in on a real iPhone: does its answer have the nonce?** Tap **Continue with Apple** and agree | Sign you in under two words such as `quiet-otter`, with "(Apple)" behind them. If it says that it didn't work, look into the account service's log: `wrong_nonce` there means that Apple left it out of its answer to the app | |
| D31 | Tap it again after signing out, and close Apple's sheet. Then sign in with it again | Say that you didn't sign in, and nothing worse. The second time be the same account, under the same two words | |
| D32 | Signed in with Apple: **Your account** at the end of Connections, **Delete account**. Then the link that it shows | Ask first. Say that the account is deleted, and lead to where Apple says how to take slash-rc off your Apple Account | |
| D33 | Without a computer: **Continue with GitHub**, with an account that has a computer in it. Leave the number on the screen for five minutes without touching it, then type it in a session there: `/slash-rc confirm` and the number | Stay awake. Then say that this phone is in, and on which computers, and show their sessions | |
| D34 | The same, and lock the iPhone while it shows a number. Type that number, then unlock | Say on the computer, after about half a minute, that the phone doesn't answer. After unlocking show a number that works | |
| D35 | `/slash-rc cloud` on a computer that is in no account, and scan the code in this app | Show the two words that stand under the code, and ask whether to add that computer to your account. After **Add it** and the number be in, with nothing done in the computer's browser | |
| D36 | Scan such a code with the iPhone's own Camera | Open the web app in Safari, and not this one. That is how it is for now | |
| D37 | **Connections**, the button at the end, **Add a phone**: type the number that another phone shows, signed in to the same account. On mobile data, too | Say what the other phone will be able to do. Let it in within half a minute, and show it in the list. A third phone says that a new one has come in, and which one let it in | |
| D38 | **Connections**, that phone, **Remove**. Then a session's menu: connect a chat app, and disconnect it | Ask first each time. The other phone loses access at once. The thread opens and closes in the chat app, and the session goes on here | |
| D39 | On a phone that is paired at home only: a session's menu, the button that stops sharing, with that session open through Cloud as well | Say "at home" on the button and in its question. Afterwards the session is still open on the other phone, through Cloud | |
| D40 | VoiceOver on: D33, then **Connections** and a phone's page. Then the same with the largest text size | Read the number digit by digit. Say what each row is and which sessions it gets. Keep the field for the number above the keys | |

## E. What is connected, and several computers

In the web app through slash-rc Cloud, opened from the Home Screen. You need two computers with slash-rc, each with a session that is shared with `/slash-rc cloud`, and
one more phone or tablet. **What matters most are E5 to E9:** whether iOS keeps notifications apart for several computers in one app. Browsers on a computer do, and
no simulator can show it.

| | Do this | It should | Result |
|---|---|---|---|
| E1 | With a phone that version 0.4.0 has let in through Cloud: update the first computer and the app, open the app, tap **Connections** | Still be paired. List the phones, with "this one" beside its own, and end with **Manage** and the computer's name | |
| E2 | Tap that, and type what it shows in a session there | Close by itself, say that this phone manages the computer now, and show the chat apps as well | |
| E3 | `/slash-rc cloud pair` on the second computer, and scan the code with the Camera | Open Safari, not the app. Under **It's on my Home Screen already, for another computer** it says how to take the link along | |
| E4 | In the app: **Connections**, the button at the end, paste the link, **Pair**, and type the number | Ask nothing else. Both computers stand in the list, each above its own sessions | |
| E5 | In the settings of each computer: **Turn on** notifications | Ask iOS for permission once. Say "On." for both. If iOS refuses the second, it says so there, and the first goes on | |
| E6 | Lock the phone. Have a tool ask for permission on the first computer, then on the second | Ring once for each: "A session needs your attention." | |
| E7 | Tap each of them. The same after you have swiped the app away | Open the prompt of the computer that it came from | |
| E8 | Turn notifications off for the second, and have both ask | Ring for the first only | |
| E9 | Turn them on again and restart the iPhone. Have both ask, and once more a week later, without having opened the app | Ring for both, every time | |
| E10 | Put the second computer to sleep | Say "Not connected" for it within a minute or so, and keep its sessions to read. The first goes on | |
| E11 | Pair the other phone with the first computer. On this one: **Connections**, that phone, **Remove** | Ask first. The other phone loses access at once and says that it was removed on another phone | |
| E12 | In a session that is open in a chat app: the menu, **Disconnect** beside the chat app, then **Connect** | Close the thread there, and open a new one. The session goes on here | |
| E13 | Unpair the second computer in its settings | Keep the first with all that belongs to it, notifications too | |
| E14 | Turn VoiceOver on and go through **Connections**, a phone's sheet and its question. Then with the largest text size | Say what each row is and which sessions it gets. Stay readable, with nothing cut off | |

## F. Two people with two iPhones

In the iPhone app, about 20 minutes, in this order. **Ada** has the computer: slash-rc 0.6.0, Claude Code with a throwaway project, shared with `/slash-rc cloud`, and
their iPhone paired with it. **Bob** has an iPhone with nothing but the app. Each signs in with an account of their own. It takes an account service, a relay and a
push service of 0.6.0. **What matters most are F4, F7, F10 and F14**: another person's phone, notifications on a locked one, and mail are what no simulator has shown.
Bob's iPhone is on mobile data throughout.

| | Do this | It should | Result |
|---|---|---|---|
| F1 | Both: sign in under **Connections**, and pick a user name when the app offers it | Say at once if a name is taken or can't be one. Afterwards it stands there with an @ | |
| F2 | Bob: **Add someone by user name**, `ada`. Ada: open **Connections** | Show Ada the request, with **Report** beside the name and **Accept**, **Decline** and **Block** below it, all in reach of a thumb | |
| F3 | Ada: **Accept**. Bob: look at **Connections** again | Stand in each other's list, with no session shared yet | |
| F4 | Ada: open a session, the button for sharing in its bar, **Let in** beside bob. Bob: open Ada's page there, **Show a number**, and read it out. Ada: type it | Let Bob in within a few seconds. Bob reads that they are in, and sees no session | |
| F5 | Both: turn on notifications in **Settings**, and lock Bob's iPhone | Ask iOS for permission once | |
| F6 | Ada: give the session a name, then **Share** beside bob, with **Include everything so far** off | Say "bob is watching" in Ada's session once Bob opens it | |
| F7 | Bob: look at the locked iPhone, and tap the notification | Say "Someone shared a session with you." and nothing else. Open the app where the session is, under its new name | |
| F8 | Ada: have Claude do something, and then run a command that needs permission | Show Bob what comes from now on and nothing from before. Bob sees that something is asked, and has no button to allow it | |
| F9 | Ada: **Include everything so far** on, **Share all**. Bob: scroll up | Show the conversation from its beginning | |
| F10 | Lock Ada's iPhone. Bob: write a suggestion and send it | Ring at Ada's: "Someone suggested something for a session.", without who and what. Nothing reaches Claude | |
| F11 | Ada: tap the notification, then **Send**. Bob: suggest something again. Ada: **From me**, **Send** | Go to Claude once each, the first as Bob's and the second as if Ada had typed it. Bob sees that it was sent | |
| F12 | Bob: suggest a third thing. Ada: **Dismiss** | Go away at both, and never reach Claude | |
| F13 | Bob: suggest a command, such as `/compact`. Ada: in the same session, type `/` and run one, and switch the model in its menu | Offer Bob's to Ada as a suggestion like any other. Ada's own command and the model take effect on the computer | |
| F14 | Bob: the menu of the session, **Report ada**, **Write a mail**. Don't send it | Open the mail with both user names filled in and the cursor in reach of the empty space. Coming back, the app is where it was | |
| F15 | The same on an iPhone without an account in Mail, or with Mail deleted | Whatever iOS says there, the address stands in the app, and **Copy the address** lets you paste it in Notes | |
| F16 | Bob: airplane mode on, wait a minute, and off again | Catch up by itself, with nothing twice and no suggestion sent again | |
| F17 | Ada: **Stop** beside bob | Close the session on Bob's iPhone within a second or two, and say so | |
| F18 | Ada: share it again. Then **Connections**, bob, **Block** | Ask first. The session goes from Bob's iPhone, Ada from Bob's list, and Bob isn't told why. Asking Ada again gives Ada nothing to see | |
| F19 | Ada: **Unblock**. With VoiceOver on, and then with the largest text size, open a request, a person's page and **Report** | Say whose request each button is for. Cut nothing off | |

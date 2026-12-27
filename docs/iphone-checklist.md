# Trying it on a real iPhone

Everything else is tested by script and in WebKit, the iPhone's browser engine, on a computer. That can't show what the camera, the
Home Screen, a locked screen and a change of network do. This list is for that, about 20 minutes with one phone.

**Status: nothing on this list has been done with version 0.2.0.** An earlier version was paired with a real iPhone, on iOS 18.7, through a
flow that no longer exists.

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
| A5 | Send "What's in this folder?" | Show it once, then Claude's reply as it is written | |
| A6 | Have Claude run a command that needs permission. Tap **Allow once** | Run it, and close the prompt in the terminal | |
| A7 | The same, and tap **Deny** | Not run it, stop there, and ask what Claude should do instead. Write that, and Claude goes on with it | |
| A7b | The same, but write what to do instead while the prompt is open, and send it | Deny it, and Claude goes on with what you wrote | |
| A8 | The same, but answer in the terminal | Close on the phone, and say it was answered at the computer | |
| A9 | Have Claude ask a question with choices. Answer on the phone | Go on with your answer | |
| A10 | Ask for something long. Tap **Stop** | Stop at once | |
| A11 | Lock the phone for a minute while Claude works. Unlock it | Catch up by itself, with nothing twice and nothing missing | |
| A12 | Turn Wi-Fi off and on | Say it's disconnected with the buttons off, then come back | |
| A13 | Turn the text size up to the largest (Settings, Accessibility) | Stay readable, with nothing cut off | |
| A14 | Turn VoiceOver on and answer a permission prompt with it | Read out what is asked and which button is which | |
| A15 | On a permission prompt, tap **Answer at the computer** | Put the prompt away and say "Asking at the computer" until you have answered it there | |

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
| B12 | **Deny** a prompt, then **Stop** a turn, over mobile data | As at home | |
| B13 | Put the computer to sleep | Say that it can't be reached and has to be awake and online | |
| B14 | Wake it | Come back by itself | |
| B15 | `~/.slash-rc/slash-rc devices`, then `unpair <id>` while the app is open | Lose access at once and say it was unpaired. No more notifications | |
| B16 | Pair it again, then `/slash-rc cloud off` | Lose the session, and stay paired | |

## C. Things that only a real phone shows

| | Look at | Result |
|---|---|---|
| C1 | The app's icon and its name on the Home Screen, in light, dark and tinted mode | |
| C2 | The keyboard: the header stays at the top, the message field above the keyboard, and the last message in sight. With a request open: its question and command show while you write, and are where they were once the keyboard has gone | |
| C2b | The same from the Home Screen, after turning the phone sideways and back while you write. In Apple's simulator (iOS 27.3) the app is told from then on that a keyboard covers no more than the bar above it, and the field is behind the keys until the app is opened anew | |
| C3 | The notch and the home bar cover no button, upright and sideways | |
| C4 | The battery after an hour with the app open on a busy session | |
| C5 | A session of several hours, with the phone in and out of the pocket | |

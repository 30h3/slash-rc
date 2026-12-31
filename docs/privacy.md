# What slash-rc keeps, sends and shows to whom

slash-rc has no analytics and no telemetry, and at home or in a chat app it needs no account. Your sessions stay on your computer; a phone gets what it shows while it
shows it.

## On your computer

In `~/.slash-rc`, which only you can read:

| File | What | How long |
|---|---|---|
| `devices.json`, `cloud.json` | Each paired phone's name, browser or app, dates and keys, whether it is [your own](cloud/threat-model.md#a-phone-of-your-own), and which phone has let it in, if one has; this computer's keys for Cloud, and a pass for it if the iPhone app has brought one | Until you unpair the phone, or `cloud reset`. The pass until another one takes its place |
| `let-in.json` | Who was let in during the last day: the name of the phone or the guest's user name, and when. So that your other phones hear of it, also after a restart | Those older than a day go when the next one is let in |
| `names.json` | What you have called this computer and its sessions, for the last 500 sessions. It goes to your phones, a session's also to the chat app that you share it to and to whoever you share it with; not to the relay, the account service or a push service | Until you take the name away |
| `guests.json` | [Whom you have let in as a guest](sync.md#people-who-watch): their user name, each of their phones with its browser or app, dates and keys; which session is shared with them, since when, and which parts of it were there before that, by their ids and without a word of them, and a mark for each message that still waited then. And a key that marks messages of theirs which you have sent on | A guest until you remove them, or the two of you aren't connected any more. What is shared until that ends. The key stays |
| `door.json` | The numbers of new phones that you typed here, and when: each is one guess, also if slash-rc starts anew. Ten minutes later they are good for nothing | Until you type the next one after that |
| `push.json` | Where to send a phone's notifications, and the key that signs them | Until notifications go off on that phone, or it is unpaired |
| `on/<session>.json` | For each shared session: its folder, its title, where Claude Code keeps its transcript, where it is open and whether a phone has opened it there, and messages from your phone that the session hasn't taken yet | A message until the session takes it, the rest until you turn sharing off or the session ends |
| `chat-<app>.json` | If you have set up a chat app: the key to your bot there, who is paired (their name and id in that app), and which message belongs to which session, with the session's title and folder. Some tools make the title from what was said. Of the rest only fingerprints, to tell whether something has changed. If you wrote something there that didn't get to the session, its first words, to tell you so | A title and folder until the session's thread is closed, those words until they are said there, the rest until `slash-rc <app> forget` |
| `pair.html`, `pair-cloud.html` | A pairing code | Until it's used, 10 minutes have passed, or slash-rc stops. After a crash, until slash-rc runs again; the code no longer works then |
| `proof/` | Empty files. With them slash-rc's own parts show each other that they can write in here, which a command in a tool's sandbox can't | Until the other part has seen it, or a minute has passed and the next one is made |
| `config.json` | Your settings | Yours |
| `copies` | Where slash-rc's own files are on this computer, a line for each tool that brought a copy of its own. If you take out the one in use, another takes over | Each line until that copy is gone |
| `pictures/` | Pictures that you sent from a phone, for the tool to look at | 7 days, or until they take 200 MB: then the oldest go first |
| `shown/` | Copies of the files that a tool sent you while its session was shared, so that you can still open them when the tool has written them anew, a picture of how each film begins, and smaller ones of the pictures that you looked at on a phone or that went to a chat app | 7 days, or until they take 500 MB: then the oldest go first |
| `rcd.log` | Events and times, such as "phone paired". No keys, codes, addresses, names or text | Cut back to its last 200 kB when the daemon starts and it's over 1 MB |

What a guest has suggested stays in memory until you have decided, for an hour at most, and is in no file. What you send on becomes a message in the conversation, with their
user name if you leave that on.

Old pictures and copies are cleared while slash-rc runs. If it isn't running when their time is up, they go the next time it is.

Apart from those messages and files the conversation isn't copied. slash-rc reads Claude Code's own transcript (`~/.claude/projects/…`) and holds the last part of it in
memory while the session is shared. Claude Code decides how long transcripts are kept.

If [Claude's desktop app closes](claude-desktop.md#when-the-app-closes-a-session) a session that is shared, the last part of it stays in memory for a day longer, so that your
phone can still show it. With Cloud on, your computer stays connected to the relay for that day. `~/.slash-rc/slash-rc status` lists such a session, and
`~/.slash-rc/slash-rc off <id>` ends that at once, as does *Stop sharing* on a phone of your own. On another phone that ends only the way that it comes in.

A picture that the tool has looked at is part of its conversation from then on. It stays there for as long as the tool keeps that, also
when slash-rc's file is gone.

## On your phone

- **Kept** by the browser: for each computer that it is paired with, this phone's keys, the computer's name, when it was paired and last connected, and the
  address of the relay if you use one. Then the ids of used pairing codes, and of the phones that you have seen in each computer's list, and the app's own files
- **Kept until you sign out**, if you sign in on it: that sign-in, and your name there. If others came with wrong numbers while this phone showed one: how many, and when
- **Kept for ten minutes, or until the app is next opened after that**: the code of a computer that you're adding while you sign in, and
  the numbers of other phones that you have typed on this one. The one-time secret of a sign-in is good for ten minutes, too, and stays until you're signed in
- **Kept until the tab closes**: a message you started and didn't send, or that your computer hasn't confirmed yet
- **Kept until they have gone**: the pictures for such a message. Those that never went are removed when the app is opened a day later. The
  app writes each picture anew first, smaller and without what a camera adds: where a photo was taken, when, and with what
- **Never written down** by the app: conversations with their pictures, commands, output, prompts, and what else is connected to your computer. They are in
  memory, and gone when the app closes. Your phone itself may keep a picture of the last screen, for its list of open apps

**The [iPhone app](../ios/README.md)** has no browser to keep things in. Its keys and the computers' names and addresses are in the Keychain, on that
iPhone only: not in iCloud, and of no use in a backup on another one. What you started to write is only in memory, with its pictures, which it
writes anew in the same way. A picture, film or file from a session that you open large lies in the app's temporary folder, locked with the phone, until
you close that conversation. An artifact that you open is loaded from claude.ai by the system's own browser: claude.ai sees your phone as it
would in Safari, and slash-rc learns nothing of the page. What that browser keeps, such as your sign-in and a copy of the page, stays on the
iPhone until you delete the app. For the list of open apps the app gives the phone an empty page.

**Unpair** in the app's settings removes the keys on both sides, for the computer that it stands under. If that can't be reached just then, the app says what to type
there. Until that has happened, it can still ring an iPhone that has notifications on, for 45 days at most. Clearing the site's data in the
browser removes everything on the phone, and so does deleting the iPhone app.

If somebody else shares a session with you, your app gets it from their computer, from the moment on that they chose, and pictures and files in it when you look at them. What your app has
shown you, they can't take back.

## On the way

| | At home, or over your own VPN | slash-rc Cloud |
|---|---|---|
| What is said | Encrypted between your computer and your phone | The same |
| What can be seen from outside | Somebody on your network sees that the two talk, when and how much | The relay sees both internet addresses, when, how much, and random names for the computer and the phone. A phone that is paired with several computers has another name for each, but connects to all of them at once: so the relay can tell that they belong together |
| Who stores something about it | Nobody | The relay keeps nothing on disk. In memory it counts until midnight how much an invite, a computer or a network has passed on. Its log counts events, without addresses. The company or proxy in front of it may keep logs of its own |
| Who could change the app's code | Somebody who can alter traffic on your network, not just listen | Whoever serves the app |

**With "Use it away from home" in the iPhone app** your computer is connected to the relay for as long as any session is shared at home, and not only
with `/slash-rc cloud`. So from the first tap on, the relay sees when your computer has something shared, and from which internet address. It doesn't
see what. That ends when you turn it off, in the app or with `~/.slash-rc/slash-rc cloud off` at the computer.

More on that: [threat-model.md](cloud/threat-model.md) for Cloud, the README's [security model](../README.md#security-model) for home.

## In a chat app

Only if you have set one up, and only for sessions in which you type its command, such as `/slash-rc gchat`, or that you open there from
[a phone that may](sync.md#what-is-connected). **The company behind the chat app can read what goes there, and so can whoever runs your workspace.**
It is kept like everything else you write there, by their rules, not slash-rc's.

- **What goes there**: what you and the tool say, the pictures, films and files that the tool sends you, the whole command or change in a
  permission prompt, questions, and the session's title and folder
- **What stays out**: what a tool puts out, what runs without asking, and pictures that the tool only looks at. If you set `chat.show` to
  `"all"`, a line for each step goes there, and those pictures
- **Turning it off** (`/slash-rc gchat off`) sends nothing more. What is there already stays there, on that company's servers, files included

**If your company has [one bot for everybody](chat-hub.md)**, whoever runs its server, the hub, can read what goes there as well, and could write to
your session and answer a prompt in your name. The hub keeps which computers are linked, by the id that the chat app has for each person, and
nothing of what is said. Files go through its memory only. Your computer keeps a key of its own for the hub, and none of the bot's.

The app's page says what it learns beyond that, and which rights the bot has: [Slack](chat-slack.md),
[Google Chat](chat-gchat.md), [Microsoft Teams](chat-teams.md) (a beta), [Discord](chat-discord.md),
[Telegram](chat-telegram.md).

## Notifications

They say "A session needs your attention.", or, once people share with each other, "Someone shared a session with you." or "Someone suggested something for a session.", and never who or what. They go from your computer to the push service of your phone's browser
(Apple, Google, Mozilla or Microsoft), which learns that something was sent to that browser, when, and from which address. Off
until you turn them on. A chat app sends its own, and its page says what is in them.

**The iPhone app** can't be reached that way, so its notifications go through a server of slash-rc's, `push.slash-rc.ai`, to Apple, also for a
session at home. That server learns that a computer rang a phone, when, and from which internet address, never what about. It keeps nothing.
Cloudflare, where it runs, counts for a minute how many came from an address, so that nobody floods a phone. Off until you turn them on, on each
phone. [How it works, and who learns what](push.md).

**ntfy**, only if you put a topic into `config.json`: whoever runs that server, and anybody who knows the topic's name, can read
what is posted there. It says which tool needs you ("Claude Code needs your attention."), unless you set `ntfyDetail`, which adds the
project's name and what is wanted. Use a server of your own, or a topic nobody can guess.

## Your AI provider

Nothing changes. What you send from the phone becomes part of the Claude Code session, and goes where that session goes.

## Removing everything

`/slash-rc off` in each session, **Unpair** on each phone, `slash-rc <app> forget` for a chat app (and delete the bot there), then on the
computer `~/.slash-rc/slash-rc stop`, delete the folder `~/.slash-rc`, and `claude plugin uninstall slash-rc@slash-rc`.

If you only uninstall it, its background process ends by itself, some minutes after the last session that was shared. If you had it from
several tools, that happens once the last one is without it. The folder with your settings and the keys of your phones stays, and so do the copies of pictures and files in it: they go once slash-rc runs again, or with the folder.

## slash-rc Cloud at slash-rc.ai

Only if you turn it on. 30h3 LLC runs it, as a free beta with [its own terms](https://slash-rc.ai/terms). With a relay of your own none of this
applies, and the table above says what that relay learns.

| | What it handles | Until |
|---|---|---|
| **The relay** | Both internet addresses, the time, the amount of data, and random names for the computer and the phone. It can't read what it passes along | You disconnect. Until midnight, UTC, it remembers how much has gone through for your account, your computer and your network that day, in memory only, so that nobody takes more than a share |
| **Your account** | You sign in with GitHub, which tells the service your number and your name there, or in the iPhone app with Apple, which tells it only a number that stands for you. It keeps these, a key and two dates for each of your computers, and the days on which you signed up, signed in and last used it. Only if you want to share with other people: the user name that you pick, whom you are connected with and since when, whom you have asked, who has asked you, and whom you have said no to or blocked. Not what you share. No email address, no name of a computer, no internet address, nothing about a session. While you let in a new phone by the number that it shows, the service passes on what your two devices say to each other. It can't read that, and deletes it once the phone is in, after 20 minutes in any case | You delete it, at [account.slash-rc.ai](https://account.slash-rc.ai), or haven't used it for a year. Fingerprints that only the service can make stay, without your name or number: of your user names and of you, with the days on which you picked them, for 90 days, so that nobody passes for you or uses names up; of a name that was taken away after a report, for good and without whose it was; and of you with whoever said no to you, for 30 days at most, or has blocked you, until they lift that, so that it holds if you sign up again. [Every line of it](accounts.md#what-is-kept) |
| **The app**, at app.slash-rc.ai | Nothing. It's the same files for everybody, and what your phone keeps is [above](#on-your-phone) | |

Cloudflare stands in front of it, and runs the account and its database. It sees the internet addresses and what is asked for, keeps logs of its own for up
to 31 days, of which we can see part, and can bring back earlier states of the database for up to 30. The relay itself runs on hardware of ours.

The short version of this page, and the address for questions and requests: [slash-rc.ai/privacy](https://slash-rc.ai/privacy).

## If you run Cloud for other people

You process their internet addresses, and so does whoever stands in front of your server. Say so where they sign up. A text to start
from; have it checked where you live:

> slash-rc Cloud is run by ⟨name, address, contact⟩. It passes encrypted data between your computer and your phone and can't read
> it. To do that it handles your internet address, the time and the amount of data while you are connected. It stores none of
> that. ⟨Hosting company⟩ carries the connection and may keep logs of it for ⟨time⟩. Notifications go through the push service of
> your browser's maker. You can stop at any time with `~/.slash-rc/slash-rc cloud off`; `~/.slash-rc/slash-rc cloud reset` removes this computer's keys. Questions
> and requests: ⟨contact⟩.

Keep it true: before you turn on access logs, a dashboard's analytics or a bot check in front of it, change the text first. And if
anyone may use it (`"mode": "open"`), add that the relay remembers until midnight, UTC, how much your network has passed on that day, in
memory only, so that nobody takes more than a share.

# slash-rc Cloud: data flow and threat model

Cloud mode lets a paired phone reach a Claude Code session over the internet without a VPN. It is off until you type
`/slash-rc cloud`, or tap **Use it away from home** [in the iPhone app](#one-tap-in-the-iphone-app). Without either it
never changes local mode: `/slash-rc` keeps working with no account, no hosted service and no background connection.

## Data flow

```
 your computer                                hosted service                          your phone
┌──────────────────────────────┐        ┌──────────────────────────┐        ┌────────────────────────────┐
│ claude (your session)        │        │ relay.<domain>/v1        │        │ app.<domain> (the app)     │
│   │ hooks, inbox             │  WSS   │  checks who may connect, │  WSS   │  shows the session,        │
│ slash-rc daemon ─────────────┼──443──▶│  joins two sockets,      │◀──443──┼─ sends messages, answers   │
│  · owns the transcript       │        │  forwards opaque frames  │        │  keys in this browser only │
│  · decides who may do what   │        │  memory only, no history │        │                            │
└──────────────────────────────┘        └──────────────────────────┘        └────────────────────────────┘
          └───────────────────── end-to-end encrypted (Noise) ─────────────────────┘
          └── "needs your attention" ──▶ Apple / Google / Mozilla / Microsoft push ──▶┘

 slash-rc site (public page)      app.<domain> (static files)      relay.<domain> (WebSocket only)
        three separate origins: no shared cookies, storage or service worker
```

Both ends dial out on TCP 443. Nothing listens on the computer for the internet: port 9480 stays private. The computer
must be awake, online and running the session; there is no copy of the session anywhere else.

## Who can do what

| Actor | Sees | Can do | Cannot do |
|---|---|---|---|
| Your computer (the daemon) | Everything: it owns the session | Decides which phones exist, which sessions they see, and applies every decision | |
| Any phone that you let in | The sessions that are shared with it, which the next rows say: whole conversation and tool output, and who wrote or answered there, by name, also from another phone or in a chat app | Steer them: send messages and pictures, answer prompts and questions, stop. **Allow commands, which run as you: with one it can do whatever you can on that computer** ([a stolen or lost phone](#threats-and-what-stops-them)). Turn a session off, for everybody and wherever it is open. Unpair itself | By a request of its own: run a command, let anybody in, open a session that isn't shared with it, reach other hosts or ports |
| One in Cloud that is [your own](#a-phone-of-your-own) | Sessions with Cloud turned on. [What else is connected](../sync.md#what-is-connected): the other phones, and whom the chat apps let in, by name; the titles of sessions that are open in a chat app; how many others are shared | Let in another phone, which is your own as well then. Remove another phone, end a session for all phones or in a chat app, end a chat app for everybody in it, open a session that it sees in a chat app that lets somebody in already | See a local-only session, or one that you took out with `/slash-rc cloud off`: of those it only hears how many there are. Set up a chat app |
| Any other one in Cloud | Sessions with Cloud turned on. The phones that come through Cloud, by name, when each was last there, and whether it is now | The first row, and no more | See or end what else is connected |
| [Somebody else's, as a guest](#people-you-share-with) | Single sessions that you share with them: the conversation with tool output, files and pictures, from then on or, if you choose that, all of it. That a request is open, and what it asked once it is answered. For each of these sessions what your computer is called | Suggest a message, which waits until you send it or not. Leave | Anything else: send, answer, allow, stop, end, rename, share on, or learn what else there is or who else is connected |
| An iPhone that was let in by that tap | The sessions that it sees at home, too | The first row. Once it is your own, the second as well, also while it is at home | See a session that you took out with `/slash-rc cloud off`, while it is away |
| A phone that is paired at home only | The sessions shared at home. The phones that are paired there, by name, when each was last there, and whether it is now | The first row, and no more | See or end what else is connected |
| The relay | IP addresses, connection times, traffic volume and rhythm, a random room id, public routing keys. If your app is paired with several computers, that they belong together: it connects to all of them at once | Delay, drop or refuse traffic | Read or alter content, add a phone, replay a message or an old approval |
| Whoever serves the app (`app.<domain>`) | IP addresses, app downloads | **Ship altered code that reads what the phone reads.** This is trust, not cryptography: see below | |
| A push provider | That a notification went to a browser, when, from which IP address | Drop or delay it | Learn the project, command, session or your name: the text is always the same |
| slash-rc's push service, for the iPhone app only | The same, which iPhone, as Apple counts them, and that it is the same computer as before | Drop or delay it. **Whoever takes it over, with its two secrets, can put any words on the lock screens of the phones whose requests come by,** under slash-rc's name, until Apple's key is revoked | Learn the project, command, session or your name: requests with content are refused, so it is never told. Allow anything: a notification only opens the app |
| The account service, with the hosted relay only | Your number and your name at GitHub, your user name and whom you are connected with, a key and two days for each of your computers, your IP address while it answers. When you let in [a phone at the door](#a-phone-at-the-door), and which of your devices does it | Let a computer onto the relay, or not. Keep a phone out that waits at the door, and guess at its number, a few times. Show whoever signs in a false page: look at the address before you type a password | Open or read a session, add a phone without guessing that number, or tell which room at the relay is yours |
| The network or a TLS proxy in front | Same as the relay, minus room ids when TLS is end to end | Block | Same as the relay |

Cloud mode is end-to-end encrypted between your computer and your phone. It is **not** "zero knowledge": the service sees
the metadata above, and you trust whoever publishes the app's code. If that trust is too much, host the relay and app
yourself ([self-hosting](self-hosting.md)) or stay on local mode.

## A phone of your own

Only a phone that comes through Cloud, and that you have said is your own, can see, open and end everything else that is connected to this computer.

- **You say it with a number that this phone shows**, and that you type at the computer: `/slash-rc confirm <number>`. What it gives is said before you type it, and after.
- **A phone shows one while it pairs through Cloud**, or while it waits [at the door](protocol.md#at-the-door) of the account that your computer is in. One that is in already, because an older version let it in or [the tap in the iPhone app](#one-tap-in-the-iphone-app), can
  ask the computer for one: in the web app's Connections, **Manage studio from this phone**, with your computer's name in it. The computer makes it, sends it to that phone alone, and puts it into no status, no log and no file: it says only that a phone is waiting for its
  number. So nothing that Claude runs without asking, or puts on a schedule, knows it. It is good for 10 minutes and works once, and three wrong ones end it.
- **Or you type the new phone's number on one that is your own already.** That one lets it in, and the new one is your own as well. The computer writes down which phone it
  was: your phones and `~/.slash-rc/slash-rc devices` show it.
- **No request of a phone says it of itself**, and the tap doesn't either. A phone of which nobody has said it goes on as before, and can let nobody in.
- **To take it away**, unpair that phone. Those that it has let in stay, so you hear which ones they are.
- **What that stops** is a mistake, a look at your other sessions' titles, or somebody who only plays with the app. It doesn't stop whoever means it: any phone that you let in
  can allow a command, and with one [make itself your own](#threats-and-what-stops-them). So let in only phones of your own.

## Threats and what stops them

**Other tenants.** Rooms have random 128-bit ids derived from the computer's own key. Joining needs a signature by a
key that this computer registered. A wrong room and a refused key get the same answer, so probing teaches nothing. The
relay forwards between exactly two sockets and has no broadcast, lookup or list operation.

**The relay itself, or someone who took it over.** Session traffic is a Noise channel between keys that never leave the
endpoints. The handshake covers the protocol version, relay name, room, device and purpose; each direction has its own
key and every frame its own counter, so frames can't be read, altered, reordered, replayed or reflected. Every
connection uses fresh keys, so recorded traffic can't be replayed into a new one. The relay can still refuse service and
watch traffic patterns. Frames are padded so that "Allow" and "Deny" look the same on the wire. A picture is a row of larger frames: the relay
sees that something large went, and how large, not what. **From the first tap on "Use it away from home" on, it also sees when this computer has
something shared at home:** the computer is connected to it for as long as that is so, and not only with `/slash-rc cloud`.

**An altered app.** The browser runs what `app.<domain>` serves. A compromised release could read sessions, send
decisions and end what is connected while the phone is open. Limits: the app has its own origin with nothing else on it, no third-party code, a
strict content security policy (it can only talk to the relay), versioned files listed with their hashes in a published
manifest that anyone can check with `tools/verify-app.mjs`, and a written procedure for a bad release
([incidents](incidents.md)). The browser is also told which two places in the app may write markup or start
a script (Trusted Types), where it supports that. The computer can cut every phone off at any time with `~/.slash-rc/slash-rc cloud off`.

**A stolen or lost phone.** `~/.slash-rc/slash-rc devices` and `~/.slash-rc/slash-rc unpair <id>` cut it off at once: open connections close, its
push subscription and pending answers go, and the relay stops admitting its key. On a full disk too, but then a restart of slash-rc would bring it
back until there is room to write that down: the command says so. An iPhone that has two ways in, by a tap, loses both. Another phone of your own that
comes through Cloud can remove it as well.

**Until then, whoever has it unlocked can do on your computer whatever you can**, as long as a session is shared with it: they have the session run a command, and allow
it, and it runs as you. It can read and change your files, slash-rc's own among them, and so let in a phone of theirs or make this one your own. So remove a lost phone at
once, and if somebody may have had it unlocked, do what you would if they had sat at your computer: your sessions show what was run there meanwhile.

Without any command, a phone of your own that comes through Cloud can remove your other phones and the people in your chat apps, so that you have to go to the computer
to get back in. **It can let in another phone, too, and that one stays when you remove the first.** So whoever removes a phone hears which ones it had let in, and which
those had, and can take them out as well. It can also open a session that it sees in a chat app that you use already. That shows its title, its folder, its last answer with the files in it and
everything from then on to the people you let in there, and to the chat app, [which reads along](#chat-apps-are-different-too). What a phone has opened there is closed
when you remove that phone, unless you have typed the command for it yourself. **What was posted until then stays there.** `~/.slash-rc/slash-rc status` says which phone
has opened what. Whomever it removed has to be let in again at the computer, and a session that it ended has to be shared there again. Only in a chat app that still lets
somebody in can another phone of your own open one again that it sees.

The phone's storage holds its keys, a message you have begun to write until you close the app, and the pictures for one until the app is opened a day later; conversations
stay in memory. Use the phone's own screen lock.

**A photographed QR code.** The code works for one phone, for 10 minutes. Scanning it isn't enough: the phone shows a
six-digit number that you type on the computer. The number is derived from the encrypted channel itself, so another phone, or a
relay that has seen the code, has a different one. Three wrong numbers cancel the code. The phone never gets anything from your
sessions before that. The computer in turn proves to the phone that the code is its own, with a key that never leaves it: nobody
else can pass for your computer, not even a relay that has the code. **Only type the number that your own phone shows in
slash-rc**, never one that somebody or something tells you.

**A made-up link.** A pairing link can carry anybody's secret, but not this computer's proof, so it can't put someone else in your
computer's place. A browser that is already paired doesn't use a new code without asking.

**Claude approving a phone.** Text can't approve a device, but it can hold the number. With a code from the computer's screen the computer never prints that, so
neither Claude nor the transcript has it. [At the door](#a-phone-at-the-door) that isn't so: whoever is signed in to your account, or runs the service, makes the number
there and can put it into something that Claude reads. The same goes for a phone that is in already and isn't your own, and shows a number to become it. What stands in the
way then is only where the number has to be typed. `/slash-rc confirm` is read by a hook that runs only for a command typed at the prompt (messages from
phones or other sessions don't trigger it) and stops there: Claude never sees it. In a terminal the command is refused where there is no keyboard, and in every shell that
shows by its environment that an AI tool started it. A tool that doesn't show itself so, and gives its commands a terminal, isn't noticed. The `slash-rc skill` commands
Claude Code may run without asking can't confirm anything, and Claude can't turn on [Use it away from home](#one-tap-in-the-iphone-app) either.
Limit: an agent that you let run any shell command as you, unattended, can do whatever you can do on that computer,
including editing slash-rc's own files. No tool running as the same user can prevent that.

**Allowing what nobody has read.** A request has the command as it is, with a mark for every character that can't be seen or passes for another
one. Of a long one the app shows the beginning, says how many more lines there are, and shows them at a tap. It doesn't make anybody read them:
**Allow once** works from the start. So whoever allows a long command without looking at the rest trusts what wrote it. Limit: a text that Claude was
given to read can have it put something harmful far down in a long command. What a phone doesn't get in full, over 200 kB, can only be allowed at the
computer.

**A paired phone that misbehaves.** Authorization lives in the daemon, not in the app. Each request names its session,
the session's current epoch and, for decisions, one pending id that works once and expires. A phone can't act on a
session that it can't see. Message size, queue length, request rate and pending prompts are bounded.

**A picture.** The computer keeps only what begins like a JPEG, PNG, WebP or GIF, names the file itself, and bounds how large, how many and how old
they get. Nothing on the computer opens one but the tool that you sent it to: that may read exactly this file in exactly this session without
asking, if it still is, byte for byte, what came from the phone when the message goes out, and nothing touches it after that. If slash-rc was
started again since the picture came, it can't tell that any more, and you are asked. A question of an MCP server takes no picture: the server
would get a path on your computer. Limit: what stands in a picture is read by the model like any other text. A screenshot of somebody else's page can
hold words that are meant for it.

**Old or repeated actions.** Reconnecting only reads. A decision is accepted once, for the prompt it was made for,
while that prompt is open. After the daemon restarts, every session has a new epoch, so an answer or message made for the
old one is refused and shown as such. Nothing is queued on a phone that is offline.

**Denial of service.** The relay checks everything before allocating for it: one path, exact host and origin, 5 seconds
to authenticate, small frames, per-address, per-room and global limits, byte budgets, backpressure instead of buffering,
and a switch that stops new rooms. Where the operator lets anybody in, one network gets only so many computers and so
much traffic a day, because new keys cost nothing. Somebody with enough networks can still take every place: then the
relay says that it is full, and the operator can go back to invites. When strangers take every place for connections
that haven't signed in, theirs go first. The daemon in turn takes a relay's word for nothing: it bounds the size of what
it receives, how often a relay can make it do work and how many answers it keeps for one that doesn't read them, and an
error in handling one connection ends that connection only. Losing the relay costs remote control only: Claude Code, the
terminal's own prompts and local mode carry on.

**The push channel.** Endpoints are secrets of the phone, so they stay on the computer and out of logs. The daemon sends only
to the four known push services and to slash-rc's own, over HTTPS, with the address checked at connection time and no redirects, so a
registered "endpoint" can't be used to reach your router, your NAS or a cloud metadata service. The [iPhone app's address](../push.md) is
sealed by the phone for that service and bound to the computer it was made for: the computer can't tell where it leads, and nobody else can use a
copy. The service keeps nothing, so it can't take an address back: a computer that was unpaired without hearing of it, or somebody who has its files,
can ring the phone with the same sentence until the address is 45 days old, while notifications are on there. An address that a guest's iPhone app gives to somebody else's computer is
good for "Someone shared a session with you." and nothing else, once the app makes those of the second kind. So the service can tell that this iPhone is a guest there, and not whose computer it is.
A browser's push service has no such thing: whoever's computer a browser is a guest at can ring there, with the words that the web app has for it.

## Local mode is different

On your own network the phone app is served over plain HTTP by your computer. Every API call and event is sealed, but the
app's files aren't authenticated: someone who can intercept and alter traffic on your LAN could serve a modified app.
See the README's security model. Local and Cloud pairings use separate keys, stores and origins; neither can be turned
into the other. Only the tap below leads from one to the other, and it makes new keys for that.

## One tap in the iPhone app

At home the [iPhone app](../../ios/README.md) has a button, **Use it away from home**. With it the computer lets this iPhone in through Cloud as well,
and nobody scans a code or types a number. The number is there because somebody else may have seen the code. This code nobody sees: the computer
makes it for this one iPhone, gives it to that over their sealed connection at home, and keeps it in memory, for three minutes. It is in no file,
no log and no answer to anybody else.

- **What it changes.** At home this iPhone can have Claude do anything already. Now it can from anywhere. Nobody else gets in, or sees more than
  before: not a phone that was let in with a number, and not your other iPhone, which needs a tap of its own.
- **It doesn't make the iPhone [your own](#a-phone-of-your-own).** Whoever holds one that you let in at home can tap that button, and the computer can't tell who it was. So
  the tap changes nothing about that, whatever the app says with it. A number does that you type at the computer, once: that stays when the button is turned off and on. From
  then on this iPhone may see, open and end what else is connected to the computer, at home as well.
- **Only the iPhone app has it.** Its keys are in the iPhone's Keychain, and none of its code comes over your network. The web app at home does, in the
  clear. Whoever changed it there once could press such a button without you and would have a way in from anywhere, for good, even with people
  who never use Cloud. The computer writes down who is the app when it lets the phone in, by what the sealed request says. What a phone says
  later doesn't change that.
- **Only at home.** It counts on the app's open connection, from an address that a phone may pair from. Not through Cloud or a chat, and not from an
  address of the computer itself: Claude can send requests from there, and may be able to read the key that the phone has at home. The same goes for all that such a
  phone can end or open for others on that way. (Only `pairFrom` with 127.0.0.0/8 lets those count. The tests here use it.)
- **How it ends.** **Turn off** in the app, at home or away, ends it for that iPhone. `/slash-rc cloud off` keeps one session at home, and `~/.slash-rc/slash-rc cloud off`, in a
  terminal, ends it for all iPhones and keeps every session at home that is shared then: another tap doesn't change that, only sharing one anew does. Unpairing the
  iPhone ends both ways, wherever that is done.

What stays open:

- **Somebody on your Wi-Fi who is faster with the code on your screen** than you are can say that they are the iPhone app. They are paired then,
  and can tap the button too. You notice: your own phone doesn't get in, and `~/.slash-rc/slash-rc devices` has one that you don't know.
- **Whoever changes the web app's files on your network** in the very moment in which a browser is being paired can say so as well.
- **A container or a virtual machine on the computer** can look like another device at home.
- **An agent that may run any command as you** can write a phone into slash-rc's own files. That is the limit named above: no tool running as the same
  user can prevent it.

## Accounts

The hosted relay lets in the computers of people who signed in at `account.slash-rc.ai`: [how that works](../accounts.md). A relay of your own needs no
such service. An account says which computers may use the relay, and a new phone can wait there to be let in. Being signed in opens nothing: who may
see a session is between your devices, and it takes a person who types [the new phone's number](#a-phone-at-the-door) on one that is in already.

- **Whoever gets into your account**, or into the one at GitHub, sees two words and two days for each of your computers, since when you're signed in where, and
  [your people](#people-you-share-with). They can remove your computers, add their own, which then take places and traffic from yours, and delete the account.
  They can't see or open a session. They can't add a phone to one either, unless they guess [a number that you are typing](#a-phone-at-the-door). *Sign out
  everywhere else* ends that. If they came through GitHub, change your password there first. Computers that they added can keep their places at the relay for up
  to three days after you remove them, if they have changed slash-rc there, also when you delete the account and sign up again: the relay counts by a number
  that stays the same, so that nobody gets more places by signing up again.
- **Whoever takes the service over** can read who has an account and who signs in from then on, let computers onto the relay or keep them out, and show people a
  page of their own. If they have the relay as well, they can tell which connection belongs to which GitHub account. They can't open a session either: the keys
  never come there, and [at the door](#a-phone-at-the-door) they can do what anybody in your account can. Taking the service's key out of the relay's
  `INVITE_PUBLIC_KEY` makes all its passes worthless. On the screen, and in front of Claude, they can put no more than a link to their own address, which
  slash-rc doesn't give to Claude, and an account's name as GitHub's names are: letters, digits, `-` and `_`, at most 39, or none at all. Any name, yours too. A
  user name that somebody picked is never shown as if GitHub had said it. Everything else the computer says in its own words.
- **Somebody sends you the link or the code of their own computer** and hopes for a yes. Their computer would then use the relay in your name, and see nothing of
  yours. Like anybody who is signed in it could guess at the numbers that your phones show [at the door](#a-phone-at-the-door), to show you a computer of theirs.
  So the page and the app show two words that have to be on your own computer's screen, and say no is right for whoever hasn't just typed the command. A
  website can also try to have that page lie under a click that was meant for something else. Your account lists every computer that is in, and
  *Remove* ends it within minutes, or within three days if that computer can't reach the service or its slash-rc was changed.
- **Somebody sees the code or the link of your computer first**, for example on a screen that you share. They can put your computer into their account. It
  would use the relay in their name, and they would see on which days it does. It lets none of their phones in: for that you would have to type
  the number that theirs shows. You notice: your phone, and the link's page, say that it is in somebody's account already, your
  account doesn't list the computer, and every code for a phone, every answer to `/slash-rc cloud` and to a phone's number say whose
  account it is in now, and that `/slash-rc cloud leave` takes it out of theirs. Then it can be added again, by a new code. A code, a link or a claim adds only a
  computer that is in no account, so one that is in yours stays there, and the iPhone app's tap says whose account it is in instead of moving it. So any
  phone paired at home that brings a claim of its own learns the GitHub name of the account that the computer is in. slash-rc gives Claude neither the code nor
  the link, because what it reads could carry them off; Claude Code may keep what the hook showed in the session's own file, though.
- **An iPhone that is paired at home and isn't [your own](#a-phone-of-your-own)** can put a computer that is in no account into the account of whoever holds
  it, with that tap. It sees nothing by that which it doesn't see at home. You notice, because your own phone can't add the computer then and says why, and the computer says whose
  account it is in, as above. `/slash-rc cloud leave` undoes it.
- **The iPhone app's sign-in, taken from the phone**, can add computers, and delete the account. *Sign out everywhere else*, in a browser, ends it. That
  phone can open your sessions, too, and that weighs more: unpair it.
- **GitHub** says who you are. Whomever it lets in as you is you here as well.

### A phone at the door

A new phone doesn't need your computer's screen. It is signed in to your account and shows six digits, and you type them on a computer or on another phone of
yours, which then lets it in: [how](protocol.md#at-the-door). It comes in as your own. So this is what has to hold if somebody else is signed in to the same
account, or runs the service that carries what the two say.

- **They have a few guesses, and nothing better.** The two devices make a key with the help of the number, and nothing that they send says anything about it, so
  nobody can go through all numbers at home. Whoever takes the place of one of them has to settle on a number first, and learns only whether it was right. For
  each number that you type they have six guesses in a million to let in a phone of theirs: three at your device, and three at your phone, because one that is
  right there tells them what you are about to type. Your phone would then show you a computer of theirs. The two devices count that themselves, whatever the
  service says, also when they have started anew.
- **A phone that waits while nobody types** can be guessed at as well, three times for each number, and only to show it a computer of theirs. After six numbers
  it shows none for ten minutes, unless you ask for one. It says when somebody has come with another number, and in the end what to do: *Sign out everywhere
  else*.
- **They can keep your phone out**, by taking its place or by coming with other numbers all the time. Then your devices say so, and nobody is in.
- **Type only the number of the phone in your hand.** Any other one, that somebody sends you or that a page or a session asks you to type, lets in the phone that
  shows it, if that is signed in to your account. For whoever runs the service it doesn't even have to be: your device goes by what that says about who waits.
- **Look at the new phone, not only at the other device.** That one says what the phone calls itself, which can be anything. If the phone in your hand isn't in,
  somebody else's is: remove it at once.
- **Being signed out is not being unpaired.** Once a phone is in, it has keys of its own with each computer, and no account ends that. Remove it on a computer,
  or on another phone of yours.

### People you share with

You can [connect](../accounts.md#user-names-and-people) with somebody else by their user name, so that their phone can be let in at your computers as a guest.
The service knows that you two are connected. It can't let anybody in by that: for each phone you type a number once, as for your own.

- **A guest can't come in as your own phone, whoever says so.** Both devices have to take the door for the same kind, or the right number doesn't work. The
  service can't change that, nor can somebody who is signed in to either account. Only your computer settles what a code lets a phone do.
- **You say whose number it is, and then type it.** So a service that says Eve's phone is Bob's gets Eve nowhere: that phone and your computer don't have the
  same two names. Somebody who has written an app of their own can use Bob's name in it, though. Then what counts is where you have the number from. **Take it
  from the person, in person or on the phone, not out of a message.**
- **Whoever is signed in to Bob's account is Bob here,** as far as the service can tell. They can accept, end and ask in Bob's place, or take another user name.
  A phone of theirs is still let in only by its number. The same goes for yours: somebody in your account can connect with a person of their own, and still
  can't let that one in, because no device of theirs is one of your own.
- **Ask whether the name is the right one.** Anybody can pick any name that is free, one that looks like your friend's as well. Letters that look alike in other
  alphabets aren't allowed, but `ada-l` and `ada-1` are two people.
- **A service that lies about who is connected** can keep guests out, or in: when somebody ends the connection, your computer hears that from the service.
  Removing the guest's phone on your own computer needs nobody. It can also claim that a guest has a new name, so the computer goes on by the one that was there
  when the number was typed.
- **Whoever has taken over the service** can read who is connected with whom, who has asked, and who has blocked whom. With the service's key they can also find
  out whether a certain person at GitHub or Apple is one of those of whom only a fingerprint is left. Not which sessions you share, or whether you do.
- **A guest gets nothing by default.** One list in [`lib/guests.mjs`](../../lib/guests.mjs) says which requests a guest may make, which events they hear and which fields of a record they get.
  Everything else is refused before anything looks at it, also what a later version adds. A test goes through every request and every event that there is.
- **What was said before you shared a session stays with you**, unless you include it. It is told by when each part began and by which were there already, so older pages, catching
  up, a restart or a compacted conversation don't bring it out, and neither does a title that a tool made from it: a guest sees the name that you gave the session, or just the tool's.
  A message counts from when it was written, also if the tool reads it only after that. What nobody can tell the age of isn't sent, and neither is how much there was. But **if the tool looks back**, reading an old file aloud or summing up what was done, that is new, and they see it.
- **They read what the tool prints from then on**, as you would: files that it opens, and secrets in them. Share only what you would show them on your screen.
- **That a request is open they see, and not what it asks.** A tool writes a call down before it asks whether it may, so of every step that hasn't ended they get only the tool's name,
  until somebody has allowed it here or it is over. Then they see it like any other, also one that you refused. What the tool says about it in its own words they read at once.
- **They can't use up your computer's day at the relay.** All guests together get 64 MiB a day, whatever it is, of the 256 that the relay lets through. From three quarters of that on they get
  only what is new, and after the rest nothing until midnight UTC. Your own phones go on. Half of the amount is in equal parts, one for each guest, so one of them can't use up what the others have.
- **They can't keep your phones out by calling.** Each phone has its own share of the calls that the relay passes on to your computer, and whoever calls too often waits, without a cost to the
  others. The relay does that for every key alike: it isn't told which ones are guests'. An older relay has one amount for all, so there a guest's phone can.
- **A suggestion does nothing until you send it.** You see who it is from and all of it; characters that nobody can see are marked, and taken out. Sent on under their name, the tool's model
  is told whose words these are, that you have read them, and that such a person can't allow anything. That stands in front of the words themselves, so every tool gets it, not only Claude. Whether a model keeps to it nobody can promise. Still, **what you send counts as yours**: a suggestion can talk the model into something as well as
  any text can, so read it like a command.
- **A command that they suggest** runs only if it is one that your own phone could run, by its name alone. `/slash-rc` never does. With words behind it, it is a message, and the tool is told whose.
- **Nobody can put another's name on a message.** The line that says whose words follow carries a code that only your computer can make, for this person and these words. A text that only looks
  like that line loses its square brackets on the way to the tool, and is shown as what it is. That goes for close copies as well, with other brackets or letters that look alike. It can't know every
  copy that a model might fall for, and the line itself says that such a person can't allow anything.
- **One guest doesn't learn of another.** What somebody else has suggested and you have sent on is by "somebody else" to them.
- **They don't count as you being there.** Your notifications come as if they weren't, and no request waits for them.
- **Going back to slash-rc 0.5.0** makes nobody one of your phones: guests are in a file of their own that it doesn't read, and it doesn't tell the relay of them.
  What was shared with them isn't any more when you update again, and a suggestion that you sent on and that still waits keeps the line that says whose it is.
- **Without an account there are no guests.** Only the account service can say that you are still connected. Once your computer is taken out of its account, its guests are gone, and while its
  account's time is over none gets in.
- **Whether a name is taken** anybody can find out by trying to pick it. Asking to be connected says nothing about it, and neither a no nor a block is told.
- **A no and a block hold for the person at GitHub or Apple,** also if they sign up again. Somebody with a second account there is somebody else to us. The same
  goes for the number of names that one person can take.
- **A crowd of accounts can fill the list of who asks you** before somebody whom you know has asked. The list says how many wait behind it. Type the name of
  whoever you expect, and you two are connected if they have asked.

## Orders from a phone

A phone of your own can switch the model of a Claude Code session and run its commands. Nobody else's can, and no guest's.

- **It names one from a list**, of models and of the commands that the session has, and writes nothing that is run. What a command does is up to whoever wrote it: one of a project can start
  programs, as when you type it. So this is worth as much as sending Claude a message, or more. If a project has a command that is called like one of Claude Code's own, or two plugins have one of the
  same name, that name isn't on the list: nobody could tell from the phone which one runs.
- **It runs only in the session that it was for.** If somebody has typed `/branch`, `/clear` or `/resume` at the computer meanwhile, nothing is done, and the phone reads why.
- **`/slash-rc` is on no list.** The core leaves it out, the mod in Claude Code refuses it, and Claude Code says itself who runs a command. So no phone shares a session or lets somebody in by this.
- **It happens once, and soon, or not at all.** A command isn't kept until Claude has finished, or until somebody has closed a dialog at the computer.
- **One moment stays open.** The mod sees that Claude is idle, and runs the command right after that. If a turn begins in between, or a dialog opens, Claude Code keeps the command and
  runs it when that is over, which can be later than 15 seconds. The phone sees that the order still runs.
- **`/clear` from your phone carries the sharing over**, to the one session that it begins, for your own phones and chats. That takes the order itself, the mod that got it, a hook in the same process and
  15 seconds, and it counts once. Guests aren't in the new session. A `/clear` that is typed, or that anything else runs, ends the sharing, and so does one that a restart of slash-rc falls into.
- **Another plugin in Claude Code can change it on its way**: put something behind a command, choose another model, or answer in the command's place. The phone shows the model that was really set, and
  what the conversation says was run. Of a command that another plugin answered itself Claude Code reports nothing, so there the phone only hears that it is done.
- **A plugin can also change what stands after `/slash-rc` in a line that you typed**, and so let somebody in with it. That is no more than it could do anyway: it runs programs as you do. Claude itself can
  write such a plugin, a mod, if you turn those on. What `/slash-rc` did stands in the terminal, and your own phones hear who got in, by name. A guest that a session is shared with shows on it.

## Chat apps are different too

`/slash-rc gchat` and the like share a session through somebody else's service, which reads along: nothing there is end-to-end encrypted, and the
relay has no part in it. It is off until you set up a bot of your own, and then for one session at a time, which somebody at the computer or on
[a phone that may](../sync.md#what-is-connected) opens there. What was posted stays there when that is over, for whoever can read it. The daemon only connects out.

- **Who may act.** Only whom you let in, each with a number that the bot shows them and that is typed at the computer, never by writing to the bot and never by
  anything Claude can run. The daemon goes by who the chat app says it is, inside the workspace that the bot was set up in. So whoever can act as that
  person there can allow things here: somebody who has taken over their account, and in some workspaces an admin.
- **When the last one goes**, because you unpair them, end the chat app from a phone, or a company's hub has taken this computer away, nothing is shared there any more.
  Whoever is let in next sees only what somebody shares from then on. At a company's hub you can also link somebody else while one is linked. That one is out then, and what is
  open there goes on for the new one, whom the computer names before you say yes.
- **What allows something.** A press on the button of that request, by that person, while it is open and less than a minute old. Words never
  do, nor does anything that arrives late, twice or after a break.
- **What they see is what runs, or its beginning.** Commands and changes are shown letter for letter. Of one that is longer than a message can be, the
  beginning is there, with how much more it has and where to read that: in slash-rc on the phone, or at the computer. It can be allowed all the same.
  Hidden characters and ones that pass for others are marked, and counted in the part that isn't there, too. Letters that run from right to left can make
  a chat app show what is around them in another order, so a request with any of them says so.
- **What a locked phone shows.** That there is an answer or a request, and none of its words, as far as the chat app lets a bot say so. Each app's page says
  what is left. In Telegram that is up to your settings.
- **The bot's key** is in `~/.slash-rc`, readable for you alone. Whoever gets it can't let themselves in or press for you. They can read what you
  write to the bot, though, and change what it shows, so that a request looks harmless. `slash-rc <app> forget`, and a new key in the chat app, end that.

- **With a company's hub** ([one bot for everybody](../chat-hub.md)) this computer goes by what the hub says about who wrote or pressed something. So
  whoever controls the hub can read what is shared, write to those sessions and allow things in them, on every linked computer that shares one at
  that moment. The hub has the bot's key, or on Google Cloud nobody has one. What the hub itself does against strangers, colleagues and computers
  that somebody got into is [on its page](../chat-hub.md#what-it-has-to-withstand).

If that is more trust than you want to give, use the phone app.

## Known limits

- The protocol follows the Noise specification, runs on audited primitives and is checked against published test vectors,
  but **this implementation has not had an independent security review**. Hosted release stays off until the owner accepts
  that or gets one.
- What the number [at the door](#a-phone-at-the-door) rests on, CPace, is a draft of the IRTF's research group for cryptography and not a finished standard. X25519,
  the hashes and the sealing come from the @noble libraries or the browser itself. What puts them together, and makes a point out of the number, is ours, and is
  checked against the draft's own vectors.
- Traffic analysis (when you work, how much Claude writes) is reduced by padding, not prevented.
- A removed phone keeps what it had already displayed or copied.

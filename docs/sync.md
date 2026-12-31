# How a phone stays in step

A phone's connection comes and goes: it sleeps, changes networks, or loses the computer. This page describes how the app
catches up without loading everything again, and without ever repeating something you did.

The code: `lib/sessionlog.mjs` (the computer's side), `web/sync.js` (the phone's), `lib/core.mjs` (who may see what) and
`web/link-base.js` (reconnecting).

## Cursors

The daemon keeps a log for every shared session: messages, replies, tool calls, open prompts, and messages of yours that are
still on their way. Each record has an id, a place in the conversation, and the number of its last change. Changes count up by
one. The log also has an **epoch**, a random name for this run of it.

A phone remembers the epoch and the number of the last change it applied: its cursor. When it connects it names the session on
screen and its cursor, and gets what came after:

| The phone's cursor | What it gets |
|---|---|
| Up to date | Nothing |
| Behind, within the log | Each record that changed since, once, in its latest form, and the ids of records that went |
| Behind by more than the log holds (500 records or 3 MB; one reply is at most 200 records) | A snapshot: the latest 60 records or 64 KB, plus everything open |
| From another epoch, or none | The same snapshot |

Earlier parts of the conversation load a page at a time when you ask for them. Phones get a one-line summary of every session
shared with them, and the conversation of the one on screen only.

A transcript that is cut, replaced or rewritten is read again and compared record by record, so only real differences travel.
A half-written line waits for its newline. An entry the reader doesn't know is skipped.

## Whether Claude is working

Claude Code tells of a turn twice: its hooks do, and its transcript does. Neither tells everything. No hook runs for a message you
type while Claude works and that gets a turn of its own afterwards, or, before 2.1.335, when you stop Claude at the computer. A Stop
hook also runs when another plugin's hook has Claude go on. And each hook is a process of its own, so their reports can arrive in any
order. Both name the prompt that began the turn, so `lib/harness/claude.mjs` tells turns apart by that:

- A turn begins once and ends once, whoever says so first. What is still heard of an earlier turn changes nothing.
- The end in the transcript is final. A Stop hook's counts when the transcript doesn't follow within 10 seconds, and a sign that Claude
  went on takes it back.
- **It is done only when its helpers are.** Subagents and workflows that work in the background go on when Claude ends its turn, and
  what one reports begins the next. Until then the session is at work, and no phone is told "done". The transcript shows them go and
  come back, and the Stop hook says how many there are; after a restart of either, that one's word counts.
- A Stop from the phone is for one turn, and for every tool call of it, those of a subagent that Claude waits for included, until that
  turn has ended. Helpers in the background go on, and so does what they ask for. Whoever stops Claude while only they work has a turn
  that is over at once.
- A Deny ends the turn too, as "No" does at the computer: Claude waits to be told what to do instead. Refusing a helper ends that
  helper, and Claude, which hears of it, goes on.

A session's summary, in `hello` and `session`, says for how long: `turn`, the milliseconds since the running turn began, as of when it is
sent, so no two clocks have to agree. It is `null` when none is running, and when nothing says when it began: the daemon was started again
in the middle of a long one, and the part of the transcript that it reads starts later. `helpers` is how many work in the background, if
any do.

## Nothing is done twice

- **The epoch changes whenever the daemon starts, and when a session that was closed is shared again.** Every message, decision and
  Stop names the epoch it was made in, and one from an earlier run is refused. Catching up only ever reads. What you wrote in the
  earlier run, and neither the computer nor the conversation shows any more, stays in view as not confirmed.
- **A message has an id made on the phone.** The same id is accepted once. If no answer comes back, the app shows that it
  isn't known whether the message arrived, asks the computer once it is connected again, and says which it was. After that
  answer the computer refuses the id, so a request that was only slow can't turn up later. Sending again is up to you. The computer
  lets go of the old one first. From the tap until that is certain the words are on the phone as well, also if its page ends.
- **Messages written in a row go one after the other**, and one goes only if those before it got there: "Go ahead" could be about
  one that didn't, or that you took back. One whose answer is lost got there if the computer shows it. While one waits for the Deny
  that it comes with, or is about to be sent again, the next can be written but not sent, or it would get there first. A message that
  has to wait, for those before it, for its own pictures or for its Deny, goes only on the connection it was written on, and not after
  the phone has slept. Otherwise it is shown as not sent.
- **"Not sent" is the computer's own word**: a sealed refusal with a reason (its `code`). An error without one can come after the deed,
  and an answer in the clear can be anybody's, so the app takes both for no answer. Only a pairing code is refused in the clear.
- **A message that waits for the session goes on waiting** if the daemon is started again within a minute, for an update say. After
  a longer time it is shown as not delivered, and you decide. While nothing can be written to the computer's disk, what was written
  down as waiting stays there: it doesn't go, and can't be taken back, or it could go twice.
- **When a session closes, you hear of what you wrote and the conversation never showed**, and get it back: see
  [below](#when-a-session-closes).
- **A decision, a Stop, or taking a message back counts only on the connection it was made on.** If no answer comes back, the app starts a new connection,
  which ends the old one. What was still on its way is refused when it arrives, so the app can say that it didn't count and let
  you choose again. An answer that is lost with its connection while its pictures are on their way doesn't go on the next one either.
- **A prompt is settled once.** The first valid answer wins, whether it came from a phone or the computer, and the others are
  told what happened. If Claude Code had already taken the computer's answer, the phone's is corrected on screen.
- **A card that has just appeared, or has moved, ignores taps for half a second.** They may have been meant for what was there before.
- **What the app asks back is about the session on the screen.** When you open another one, the question goes, and nothing is done.
- **While a phone isn't connected and caught up, its buttons are off.** Nothing is queued to be sent later. Your draft stays.
- **No timeout, error or reconnect ever allows anything.** A prompt nobody answers from a phone stays open in the terminal. The
  session then says "Asking at the computer" until it goes on.

## When a session closes

What you wrote there and the conversation never showed goes back into the message field, words and pictures, in the order in which it
stood on the screen. The app says whether it wasn't delivered or only may not have been: the tool can have ended before it read what it had
taken. The computer tells each phone in the event `gone`, and only of its own messages:

| | |
|---|---|
| `{ sid, why, left, maybe }` | The session is closed, or the way that this phone uses is turned off. `left`: what the tool surely doesn't have, because it still waited (`queued`) or was refused (`failed`). `maybe`: what it may have (`handed`, `sent`, `unknown`). Both are always there, also when they are empty |
| `{ sid, late: true, left, maybe }` | What has become of messages since then. The phone knows that the session is closed, so this changes nothing but that. It never comes with both lists empty, nor for a session that this phone sees again |
| each of the messages | `{ id, text, pictures, state, ts }`. `ts` is when the computer got it, which says where one belongs that the phone doesn't know any more |
| `{ sid, why }` | The answer to a phone that wants to see a session which isn't shared. It says nothing about messages |

- **If only one way is turned off**, Cloud for example, the session goes on. What waited doesn't go to the tool any more. What the tool has
  will still be read there, so that isn't named. Should one of those be refused after all, or nobody know what became of it, its writer
  hears of it `late`, and of the others when the session closes. Nothing more is said of them if the daemon was started again by then, or
  if the phone is away at that moment.
- **The same message is named again until the phone has spoken up on that connection**, so an app leaves out what it has given back. A phone
  that has just fallen asleep hears nothing, and its connection looks open for a while. If the way is on again when it is back, the
  message is there to be seen, with its state.
- **A phone that comes at home and from away**, by [its own tap](cloud/protocol.md#by-a-tap-at-home), is one phone: on either way it hears of everything
  it wrote. Two ways that were paired separately are two phones.
- **A phone that was away when the session closed** goes by what it last knew, as long as its page hasn't ended. So does any phone for a
  message that the computer has forgotten since the daemon was started again, and for one that an older computer doesn't name. That one
  has no `maybe`: what it has in `left` waited, unless there is a `state` that says otherwise.
- At home the computer's refusal can be there before that event. So it says when it is the session that is over (`closed`), and the words
  stay where they are until the event brings all of them back.
- **It is off also if that can't be written down**, on a full disk for example. Whoever turned it off hears that (`unwritten` in the answer):
  it would be on again if the daemon were started anew. The computer tries again every half minute.
- **A chat thread says the same of each message**, where it was written, unless it has done so already. If the chat is out of reach just then,
  it says so later, also if the daemon was started again by then.

## Pictures

A picture is on the computer before the message that it goes with. The phone makes an id for it and sends it in pieces, each after the
answer to the one before; then the message names it. `lib/pictures.mjs` keeps it.

| | |
|---|---|
| `hello` | `pictures: { most, bytes, piece }`: how many go with one message, how big one can be, and a piece of it before it is encoded. A computer that doesn't say so takes none. A session whose tool takes none has `pictures: false` in its summary |
| `POST …/picture` | `{ epoch, id, type, size, n, of, data, small }`: piece `n` of `of`, from 0, in base64url. The phone chooses how big its pieces are: full ones at home, 40,000 bytes through Cloud, where a bigger one could hold up everything else for too long. `small`, with the first: a preview as JPEG, 40 kB at most |
| its answer | `{ id, have, of }`, and `{ id, ready: true }` once it is whole, also to the first piece of one that is there already. A piece that comes twice gets the same answer. One too far ahead is refused, with how many the computer has, so a connection that broke costs one piece |
| `POST …/send` | `{ id, epoch, text, pictures: [ids] }`, 6 at most. `text` may be empty. If one isn't there any more, nothing is sent, and the answer says which (`missing`). Nor is anything if the computer can't write down that they go with it, on a full disk (`room`) |
| `POST /api/pending/<id>` | `choices: [{ picked, other, pictures: [ids] }]`: along with one's own words, 6 at most in one answer. None for a question whose answer stays hidden, or one with `pictures: false` |
| `GET …/picture` | `{ id }`: the preview, `{ id, type, data }`, or `{ id, type, size }` if there is none. `{ id, n }`: piece `n` of the picture itself, `{ id, type, n, of, data }` |

- What it is goes by its first bytes: JPEG, PNG, WebP or GIF. Nothing else is kept, whatever the phone calls it.
- It belongs to the session that it was sent to. A message that was taken back, or that never got to the tool, gives its pictures free again,
  unless another one has them as well, or may have: one that was sent again, for example, because nobody knew whether the first arrived.
- One that isn't whole goes after 10 minutes, one that nobody has sent with anything after an hour, any other 7 days after the tool was told
  of it, or the oldest first once they take 200 MB. One that a waiting message has stays.
- **Claude Code gets a line for each**, behind the words, with the path and the request to look at it. The transcript has these lines, and the
  phone sees the picture instead.
- **A look at it needs nobody's leave,** because the person has just sent it: a `Read` in Claude Code, and in other tools a call that `reads`
  one file ([harness.md](harness.md)). The core decides that like everything else (`mayRead`). It has to be exactly that file, with what came
  from the phone in it, in the session whose tool was told of it since the daemon was started, and untouched since then. For anything else
  the tool asks as always, also for a link to it.
- **Other tools** get the file itself where they have a way for that, and the same line where they don't:
  [docs/harness.md](harness.md#messages-and-stop). What of it their own rules ask about, a phone is asked too.

## What the tool shows

Files that the tool sends its person, pages that it publishes, pictures that a step looked at or made, and pictures that somebody pasted at the
computer. `lib/shown.mjs` hands them out, and `lib/kinds.mjs` finds out what they are.

| | |
|---|---|
| A record `shown` | Has the id of the call that sent it, and **takes the place of that call's `tool` record** once it has succeeded. One that failed stays a step |
| its `files` | `[{ id, name, type, size, w, h }]`, 20 at most, and `more`: how many others there were. `text` is the caption, if there is one. `w` and `h` are as one sees it, and missing if nobody knows. A film has them once there is a still of it, a picture of how it begins, and then they are the still's |
| its `page` | `{ title, url, what, again }` instead: `what` is the word for it, "Artifact" for example, and `again` says that it was there before. `url` is always `https://` |
| `pictures` | `[{ id, type, size, w, h }]` in a `tool` record: what the call gave the model to look at. In a `user` record: what went along with the message, from a phone or at the computer |
| `GET …/picture` with `{ id }` | A small picture: a JPEG of 480 pixels and 40 kB at most, or the picture itself if it has no more than that. Of a film it is its still. `{ id, type, size }` if there is none, as for a file |
| … with `{ id, as: "middle", n }` | Piece `n` of a JPEG of 1200 pixels at most, for the conversation. `whole: true` says that these are pieces of the picture itself: a GIF, which would stand still otherwise, one of 200 kB or less, or one that the computer can't make smaller. Of a film these are pieces of its still. If it has none, that is refused with 400 `picture`, so no phone gets the film by mistake |
| … with `{ id, n }` | Piece `n` of the thing itself, whatever it is: `{ id, type, n, of, data }`, 64 kB each. Through Cloud 429 `enough` once 150 MiB of these, and of those with `whole: true`, have gone in a day: [docs/cloud/protocol.md](cloud/protocol.md#4-limits) |

- **What something is, its first bytes say.** JPEG, PNG, WebP and GIF are pictures, and MP4, QuickTime and WebM are films. Nothing else is ever called
  one of these, whatever its name is, so a phone can go by `type`.
- **A record can come again**, once more is known about it. A file that can't be had says so with `gone`: `missing` (it isn't there any more, or was
  changed since), `big` (over 100 MB) or `room` (none for the copy). Its name stays. Whoever asks for a file that is just being copied waits for that.
- **A file is copied when it is sent**, because the next screenshot often has the name of the last one. The copy counts only if it is what was sent, by
  its size and, where the tool names one, its SHA-256. One from before the daemon knew of it is copied when somebody asks for it. Copies stay for
  7 days, or until they take 500 MB: then the oldest go first, but none that somebody has asked for within the last hour.
- **A picture in a step isn't copied.** Claude Code's transcript has it. The daemon remembers where it begins there and reads it again when a phone asks,
  so a session with a thousand screenshots costs no memory.
- **Smaller ones, and stills,** are made by programs that macOS has: `sips` once somebody asks for one, and `qlmanage` as soon as a film is here. That one
  waits for good over a film that it doesn't understand, so it gets 5 seconds, and each film one try. Linux has neither: a phone gets the pictures whole
  there, and films without a still.
- **What comes to a phone by itself** is what is in sight there, one after the other: small and middle pictures and stills. Through Cloud no picture of
  more than 1.5 MB does. Its small one stands there with its size, and a tap gets the other. Films and other files always wait for a tap. Then the phone
  says how far they are, and another tap stops them; what is here of one stays, and the next tap goes on from there. If the connection breaks meanwhile,
  the phone asks again by itself, since that only reads. What the computer has refused it doesn't ask for again.
- A picture from the phone that the tool looks at isn't shown a second time in that step.

## What is connected

A phone can ask its computer what is connected to it: the phones, the chat apps, and where each session is open. Some phones can end it, too. What each gets to
know, and may do, the core decides (`manages`, `knows` and what follows them in `lib/core.mjs`).

**Who may manage:** one of the person's [own phones](cloud/threat-model.md#a-phone-of-your-own) that reaches the computer from anywhere. It came in through Cloud, or it is
slash-rc's iPhone app, at home, that has [*Use it away from home*](cloud/protocol.md#by-a-tap-at-home) on. The computer's own lists say so, at every request. Two things
make a phone the person's own: a number that it shows and that somebody types at the computer, or another phone of theirs that lets it in. Any other phone gets what it has
always seen: the phones that come in the way it does, and its own sessions.

`GET /api/connections` is for every phone, and answers `{ all, computer, version, phones, sessions }`, and with `all: true`, for one that may manage, `chats` and
`others` as well. `waits: true` is there as long as the number is good that this phone has asked for, see `POST /api/own` below.

| | |
|---|---|
| `phones` | `[{ id, name, created, lastSeen, here, me, ways, own, by }]`. `here`: its app is open right now. `me`: it is the one that asks. `ways`: `"home"`, `"cloud"` or both. A phone that comes both ways by its own tap is one entry, with its id at home. Times are as in `GET /api/devices`; `lastSeen` is `null` as long as it hasn't connected. `own`, only with `all: true`: whether it is one of the person's own. For one that is paired at home only that changes nothing until it has the other way, too. `by`, only with `all: true` and only for one that another phone has let in: `{ id, name }` of that phone, or `{ gone: true }` once that one isn't paired here any more. If that one had been let in by a phone as well, it is this phone from then on, so that whoever removes the first one hears of all that came in through it. `created` says when it was |
| `chats` | `[{ id, name, state, readers, people }]`, each chat app that is set up on the computer. `state` is one word for how its connection stands: `on`, `connecting`, `off` (nothing is shared there right now) or `refused` (the bot was turned away, and somebody has to see to it at the computer). `readers`: who can read what goes through it, in words. `people`: whom it lets in, `[{ id, name, lastSeen }]`. Those ids are the computer's own, not the chat app's |
| `sessions` | `[{ sid, title, cwd, sees, places, opened, over }]`. `places`: where it is open, as `"home"`, `"cloud"` and the ids of chat apps, those that somebody is let in to. A phone that may not manage only gets its own `ways` there. `sees`: whether this phone can open it, the way it has come. `opened`, only with `all: true` and only if there is something to say: `{ "slack": "<id of a phone>" }`, the phone that has opened it in that chat app, unless somebody has typed the command for it at the computer since. `over: true`: it was closed and can still be read |
| `others` | How many more are open somewhere that this phone may know nothing else of |

- **A phone reaches a session if one of its `ways` is among the session's `places`.** The same goes for a chat app and its id.
- **What is shared at home and nowhere else stays there.** A phone that was let in to Cloud with a number gets no id, title or folder of such a session, only how many there
  are. (An iPhone that was let in by the tap sees them away from home, too: that is what the tap is for.) One that is open in a chat app has its title, also for a phone that
  can't open it, but `cwd` only for one that can.
- **What somebody has taken out with `/slash-rc cloud off` stays out**, also if it is open in a chat app: a phone that has come through Cloud gets the number. `~/.slash-rc/slash-rc
  cloud off`, in a terminal, does that for every session that there is. Whoever shares one anew at the computer, at home or through Cloud, ends it.
- **A chat app that nobody is let in to isn't a place.** A session in which somebody has typed `/slash-rc slack` waits there for the first person, and no phone hears of that. With
  the last person, by whatever way they go, all that is shared there ends, and when slash-rc starts, nothing is open where nobody is let in. So whoever is let in next gets
  nothing of it. Only at a [company's hub](chat-hub.md) somebody can take the place of whoever is linked, without an end in between: a person at the computer says yes to them by
  name, and what is open there goes on for them.
- What a chat app has said about its connection, the bot's name, its workspace, a hub's address: none of that goes to a phone.

| To change something | |
|---|---|
| `POST /api/own` | From a phone that comes through Cloud, or an iPhone at home that can, and that may not manage yet: an older version let it in, or a tap. The answer is `{ number, expires }`, six digits for this phone alone, good for 10 minutes. The phone shows them, and what they give. Once somebody types them at the computer, `/slash-rc confirm <number>`, it may manage, on the connection that is open. Asking changes nothing but that: a new number takes the place of the one before, and three wrong ones end it. The computer has the number in no other answer, in no file and in no log, and says at the computer only that a phone is waiting for its number. `{ own: true }`: this phone may manage already |
| `POST /api/devices` | `{ name }`. This phone lets one more in, whose number its person has typed on it. The answer is `{ code, expires }`: a pairing code, as the address that a QR code would have, for this phone to pass on to the new one, sealed. Whoever comes with it is let in without a number, is called `name`, and is one of the person's own: it may do all that this one may, letting in more of them, too. So the code is good for one phone and 3 minutes, the computer shows it to nobody, and it writes down which phone it was, for `by`. If this phone asks again, or is removed, its code is over. Codes for several phones come one after the other, so an answer can take 8 seconds longer. This request is never sent a second time by itself |
| `POST /api/sessions/<sid>/off` | The session is off everywhere, if this phone may manage. From another one it is off only where that phone sees it: at home or through Cloud, and for an iPhone that was let in by the tap both, when it comes from away. The answer doesn't say whether it goes on somewhere else |
| `DELETE /api/devices/<id>` | Another phone is unpaired and loses all its ways. It hears `bye` with `why: "removed on another phone"`. Never the one that asks: that has `DELETE /api/devices/me`. The answer has `closed` as well, `[{ sid, title, place }]`: what that phone had opened in a chat app, and what is closed there with it. It names only sessions of which the phone that asks knew before; `others` says how many more there were. `letIn`, `[{ id, name }]`, is there if the phone had let in others that are still paired, or those had: whoever found it may have let in one of theirs, so a person has to look at them |
| `POST /api/sessions/<sid>/places` | `{ place, on }`. `place` is `"phones"`, which is at home and through Cloud, for every phone, or the id of a chat app. Off counts for every session that this phone gets with its title. It goes on where else it is open, and is off once that is nowhere |
| … with `on: true` | Only for a chat app that is set up and lets somebody in already, and only for a session that this phone sees and that goes on. It is as if somebody had typed `/slash-rc slack` there, but the computer keeps which phone it was. Nothing else can be turned on from a phone |
| `POST /api/chats/<id>` | `{ "on": false }`: every session there is ended, and nobody is let in any more. The bot stays set up. Whoever wants to use it again types `/slash-rc slack` at the computer and gets a number |

**What a phone has opened in a chat app goes with it.** Once that phone isn't paired any more, wherever that was done, the session is closed there. It goes on where else
it is open. Where somebody has typed the command at the computer, before or since, it stays: then it is theirs. A phone that only turns *Use it away
from home* off is still paired, so what it has opened stays open until it is unpaired. What was posted until then stays in the chat app. (slash-rc 0.4.0 knows nothing of this:
[whoever goes back to it](releasing.md#going-back) has to close there what a phone has opened.)

Each of the others answers `{ ok: true, unwritten }`. With `unwritten: true` it is done, but a full disk kept it from being written down, so a restart of slash-rc would undo it. If
something was ended, the computer tries again every half minute. Like a Stop, each counts only on the phone's own connection, while that is open. On the way that a phone has at
home it counts only from there, as the tap does.

| Refused with | |
|---|---|
| 404 `route` | The computer has slash-rc 0.4.0, or an earlier one, which knows none of this |
| 403 `manage` | This phone may not manage: it isn't one of the person's own, or it is paired at home only. To `POST /api/own`: it doesn't come through Cloud, so a number would change nothing |
| 403 `network` | It came on the way that the phone has at home, and not from there: over a VPN, or from the computer itself, where a program could have the phone's key. An iPhone with both ways sends it through Cloud then |
| 409 `late` | It didn't come on the phone's open connection. Nothing was changed |
| 409 `self`, 404 `unknown` | That is the phone itself, by either of its ids. No phone has that id |
| 404 `gone` | There is no such session, or this phone may not know of it: it can't tell which |
| 403 `phones`, `on` | A phone shares nothing with phones, and lets nobody in to a chat app |
| 409 `setup`, `nobody`, `over` | The chat app isn't set up. It lets nobody in yet. The session was closed |
| 409 `busy`, `phones` | To `POST /api/devices`: the computer is showing a code for somebody else right now. As many phones come through Cloud as it takes |
| 409 `offline`, `pass`, `full` | The same: as with [the tap](cloud/protocol.md#by-a-tap-at-home) |
| 400 `place`, `name` | There is no such place, or `on` is missing. The new phone has no name |
| 507 `room` | A session couldn't be opened there, or a phone let in, because the computer couldn't write anything down |

**The event `connections`**, `{}`, says that something of it has changed: somebody was paired or removed, a session was opened or closed somewhere, or a chat app's
connection changed. It says nothing about what, comes once a second at most, and only to phones that may manage and have asked for the list on that connection. One that
has asked for a number hears it, too, when that has been typed or isn't good any more. The app then asks again, if it is showing the list. Whether a phone is `here` is no news.

## Names

`POST /api/sessions/<sid>/name` and `POST /api/computer`, both `{ name }`, from a phone that may manage: 1 to 60 characters, and an empty one takes the name away again. A renamed session has `name` and
`called`, the tool's own title, beside `title`. The event `computer` tells every phone. No name leaves the computer other than sealed for a phone. `slash-rc name` does the same at the computer.

## Orders

A phone that may manage can switch a session's model and run its commands. That is there for Claude Code, by way of slash-rc's mod, `hooks/mod.mjs`, which runs inside it from 2.1.287 on. Nothing is
ever typed into the terminal for it. `orders` in a session's summary is `ok`, or says why it isn't possible: `tool` (another tool), `old` (an older Claude Code), `mods` (the mod isn't there), `soon`
(the session was shared a moment ago).

`GET /api/sessions/<sid>/menu` has what can be chosen: `{ ok: true, model, models, commands: [{ name, what, from, warn }], note }`, or `{ ok: false, code, error }`. The commands are those that the session
itself has reported, without `/slash-rc` in any spelling, and of Claude Code's own only a few (`BUILT_IN` in `lib/orders.mjs`): most others open a dialog and wait for somebody at the computer. `warn`:
it ends or empties something, so an app asks first. `note`: why there are no commands, if only the model can be switched.

A name that comes from two places, as when a project has a `compact` of its own, isn't among them: only one of the two runs, and which one can't be told from here.

`POST /api/sessions/<sid>/order` is `{ id, epoch, do: "model" | "command", name }`. A command is run by its name alone, with nothing behind it. An `id` counts once, as long as the session is shared:
410 `gone` for one that nobody remembers more of. The mod compares the session right before, so nothing runs in another one that somebody has gone on to there. A command isn't taken while the session
is busy, and an order that the session hasn't taken after 15 seconds is over. What became of it comes as the event `order`, `{ sid, order }`, to the phones that may manage, and with their `hello` for ten
minutes: `state` is `waits`, `runs`, `done`, `failed`, `late` or `unknown`. `became` and `model` say what the model is now, and `ran` what the conversation shows of a command, if something stood behind
its name: another plugin can change both, and then there is `other: true`.

**`/clear`** begins a new session in Claude Code. If such an order ran it, that session is shared where the old one was, without guests, suggestions or open requests, and under the name that a person gave the
old one. The old one's `gone` comes first, then the order is `done`, with `to`: the new session's id. Without `to` nothing is shared ([`lib/cleared.mjs`](../lib/cleared.mjs)).

The mod asks for orders with a long request to the daemon's socket, with a [proof](../lib/proof.mjs), as long as the session is shared. In one that isn't, it looks once when the session starts, and is idle.

The event `manages`, `{ on, suggestions, orders, letin }`, tells a connected phone that it may manage from now on, with what `hello` has for such a phone, or with `on: false` that it may not any more.
The event `letin`, `{ kind, name, at }`, tells the phones that may manage who was let in, also by a line at the computer: `phone`, `own` (it manages from now on) or `guest`. `hello` has those of the last day, also after a restart of slash-rc.

## People who watch

A session can be shared with somebody else, a guest: a person who is [connected](accounts.md#user-names-and-people) with the one whose computer it is, and whose phone was let in as a guest's
by its number. A guest's phone is none of the computer's phones. It isn't in their list, no event that goes to them reaches it, it never counts as *there*, and nothing waits for it. What it may
ask, hear and get of a record is on one list, `GUEST` in `lib/guests.mjs`; the rest is refused with 403 `guest`.

**From when on.** With `all` it is everything. Without it, the computer notes the time and the ids of the records that are there, and a guest gets a record only if it isn't one of those and its own
time is no earlier. One that has no time counts only if it came in while the session was shared with them. A request that was open already is there, without its tool. `note` records aren't: one can be about something from before.
A record that a guest doesn't get isn't mentioned either: not when it changes, not when it goes, and not as "there is more".

A guest's epoch is the session's with a mark behind it, for this sharing. If it ends and begins anew, their cursors are worth nothing, and they get a snapshot.

A share is over with `/slash-rc off`, when Cloud is turned off for the session, when the session ends, or by a tap. It outlasts a restart of slash-rc, for the same run of the session only.

| From a phone that may manage | |
|---|---|
| `POST /api/guests` `{ person, user }` | A code for a phone of that person, for the [guest's door](cloud/protocol.md#a-guests-door). It makes a guest of whoever comes with it |
| `POST /api/sessions/<sid>/guests` `{ guest, on, all }` | Shares the session with them, or ends that |
| `DELETE /api/guests/<id>` | They aren't let in any more, on none of their phones |
| `POST /api/sessions/<sid>/suggestion` `{ id, epoch, do, as }` | Sends what they have suggested, or dismisses it |

| From a guest | |
|---|---|
| `POST /api/sessions/<sid>/suggest` `{ id, text }` | 2,000 characters at most, five open ones, thirty an hour. The same `id` is one suggestion |
| `POST /api/sessions/<sid>/unsuggest` `{ id }` | Takes one back |

**A suggestion goes in once.** The computer gives it the id of the message that it will be, and takes one message by that id, whoever taps how often. It is over after an hour, with the sharing, and when slash-rc starts anew.
`as` says whose words it is sent as. `them`: the tool gets a line in front that names the guest, and the record has `author`, on every phone and also when it is read back from the transcript. `me`: like any message of the
person's own. In a Claude Code session a text that is only `/name` is an [order](#orders) instead, and that is `me`. One that wasn't carried out makes the suggestion open again. Any other text that begins with
`/` is a message like the rest, so with `them` no tool takes it for a command.

## Reconnecting

The app numbers what it says about the session on screen, because requests can overtake each other. An older one that arrives late
changes nothing.

A lost connection is tried again after half a second, then after longer waits of up to 20 seconds, shortened by a random
amount so that phones don't come back in step. Opening the app or getting a network back tries at once. The computer sends
something at least every 25 seconds; 50 seconds of silence counts as a lost connection. A phone counts as *there*, for
notifications, only while its app keeps saying so, not because a socket is open.

A phone that reads slowly isn't sent more than its connection takes. Changes wait in the log and go out together, in their
latest form, when it catches up.

## What it costs

Coming back to a session of 300 records over the home network. Bodies of requests and answers, without HTTP headers, measured
with `node tools/measure-sync.mjs` on a synthetic transcript:

| | Requests | Up | Down |
|---|---|---|---|
| Before cursors (version 0.1.0): nothing new | 3 | 393 B | 240,789 B |
| Nothing new | 1 | 257 B | 906 B |
| One tool call finished | 1 | 257 B | 1,299 B |
| Ten new replies | 1 | 257 B | 4,678 B |
| First open (the latest 60 records) | 2 | 356 B | 42,945 B |

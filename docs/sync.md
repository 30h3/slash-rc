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

- **The epoch changes whenever the daemon starts.** Every message, decision and Stop names the epoch it was made in, and one
  from an earlier run is refused. Catching up only ever reads.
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
- **When a session closes, you hear of what you wrote and the conversation never showed.** The computer tells each phone which of its
  messages those are, and how far each had got (`left` in the event `gone`). One that still waited, or was refused, wasn't delivered.
  One that the tool had taken may not have been: it can have ended before it read that. The app says which it is, and puts the words
  and pictures back into the message field. If only one way is turned off, Cloud for example, what the tool has taken will still be
  read, so only the others come back. A phone that was away goes by what it last knew, as long as its page hasn't ended. At home the
  answer to "Send again" can be there before that event. So a refusal says when it is the session that is over (`closed`), and the
  words stay where they are until the event comes. A chat thread says the same of each message, unless it has done so already.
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

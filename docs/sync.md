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

## Nothing is done twice

- **The epoch changes whenever the daemon starts.** Every message, decision and Stop names the epoch it was made in, and one
  from an earlier run is refused. Catching up only ever reads.
- **A message has an id made on the phone.** The same id is accepted once. If no answer comes back, the app shows that it
  isn't known whether the message arrived, asks the computer once it is connected again, and says which it was. After that
  answer the computer refuses the id, so a request that was only slow can't turn up later. Sending again is up to you.
- **A prompt is settled once.** The first valid answer wins, whether it came from a phone or the computer, and the others are
  told what happened. If Claude Code had already taken the computer's answer, the phone's is corrected on screen.
- **While a phone isn't connected and caught up, its buttons are off.** Nothing is queued to be sent later. Your draft stays.
- **No timeout, error or reconnect ever allows anything.** A prompt nobody answers from a phone stays open in the terminal.

## Reconnecting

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
| Nothing new | 1 | 224 B | 825 B |
| One tool call finished | 1 | 224 B | 1,218 B |
| Ten new replies | 1 | 224 B | 4,597 B |
| First open (the latest 60 records) | 2 | 348 B | 42,864 B |

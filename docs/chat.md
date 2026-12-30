# Sharing a session in a chat app

`/slash-rc slack` (or `teams`, `gchat`, `discord`, `telegram`) shares a session in the person's private chat with a bot of their own.
Each session is a thread there: what was said, the tool's answers, and its permission prompts and questions with buttons. What they
write in the thread goes to the session. Once somebody is let in there, a phone that comes through Cloud can open a session in it as well,
and end it: [what is connected](sync.md#what-is-connected).

`lib/chat/bridge.mjs` does all of that for every chat app. This page is the contract for the part that differs: one module per app,
`lib/chat/<app>.mjs`, which speaks that app's API and draws messages in its format. `test/support/chat.mjs` has a stand-in for one, and
`test/chat.test.mjs` shows how the two play together.

## Pictures, films, files and artifacts

What a tool sends its person is in the chat, too. An artifact is its title as a link, in every app. For the rest it depends on the app:

| | A picture | A film | Another file |
|---|---|---|---|
| [Slack](chat-slack.md) | Shows, up to 20 MB | To open or save, up to 100 MB | The same |
| [Google Chat](chat-gchat.md) | Shows, up to 100 MB | The same | To open or save, up to 100 MB |
| [Discord](chat-discord.md) | Shows, up to 20 MB | Plays, up to 20 MB | To save, up to 20 MB |
| [Telegram](chat-telegram.md) | Shows, up to 10 MB | Plays, up to 50 MB | To open or save, up to 50 MB |
| [Teams](chat-teams.md) | Shows, up to 1 MB | Only its name | Text as text, of others only the name |

- **What is too large, or not allowed there**, is a line with its name and where it is. A picture goes as a smaller copy instead, if the
  computer is a Mac. With [one bot for a whole company](chat-hub.md), the files of one message can have 8 MB together.
- **How much of it comes** is up to `chat.show` in `~/.slash-rc/config.json`. With `"answers"`, as it is from the start, that's what the tool
  sends. With `"all"` the pictures come as well that it only looks at, such as its own screenshots, and with `"alerts"` nothing does.
- **The files go to the chat app's company**, like every message, and stay there by its rules, also when the session is over. slash-rc takes
  none of them back.
- **The other direction isn't there yet:** a picture or a file that somebody puts into a chat doesn't get to the tool.

All of this was tested with stand-ins for the chat apps, and hasn't been tried with the real ones yet. What a tool can send at all, its own
page says, and for Claude Code [the README](../README.md#what-works).

## Rules

- **Only outgoing connections.** The daemon isn't reachable from the internet, for a chat app either: no webhooks, no public address.
- **It costs nothing until it is used.** The module is loaded once the person has set the app up, and connects only while a session is
  shared there or somebody is to be paired, and for a moment when slash-rc starts, if a thread still has to hear that it is over.
- **Say who can read it.** The chat app's company and whoever runs the workspace can. That is why it has its own command, why a tool's
  output stays out unless the person wants it, and why secrets are never asked for there. What somebody writes while a tool
  asks for one goes nowhere: the tool would hand it to its model.
- **Every event is tied to one verified person.** `who` comes from what the chat app itself says about the sender, never from the text
  or from a button's value. The bridge decides whether that person may do anything.
- **What somebody is asked to allow is shown exactly**, as plain text that the chat app can't turn into formatting, links or mentions.
  Of a request that is longer than `limits.ask`, the bridge puts the beginning into the card, and says how much more there is and where to read
  it. A module leaves nothing out by itself: it draws a card as it is or turns it down with `never`.
- **Nothing is done twice, and nothing late.** Pass on the id the chat app gives each event, and when it happened.
- **Nothing but a press or a word of the person's is an answer.** Not an error, a timeout or a reconnect.
- **No secrets, names or content in logs**: `log()` is for events.

## The module

```js
export class Service { … }   // below
export const setup = { … }   // below
```

### Service

`new Service({ account, on, log, people, refs, head, aloud })`. `account` is what `setup.check()` returned. `people()` lists who is paired, each as
`{ id, team, place }`. `refs()` lists the references of the threads there are, also of those from before the daemon was started again,
for an app whose events say less about a thread than its reference does. `head(ref)` is the card that the first message of one shows, for
telling a person which is which. `aloud`: the person wants a message's words in notifications after all, for a screen reader that has
nothing else (see `notice`). At a [hub](#for-a-company), where the module is one for everybody, that person's `text`, `files` and `page` cards have
it instead. Nothing may throw or connect here.

| | |
|---|---|
| `about` | `{ bot, where, url }`: the bot's name, the workspace's, and a link to the private chat with it, if there is one. If sessions are elsewhere, also `chat`, what that place is called; if writing to the bot isn't how one gets a number to pair with, `ask`, what to do instead |
| `threads` | `false` if the private chat has no threads. The bridge then goes by which message a reply answers |
| `limits` | `{ text, ask, files }`: the most characters in one message, and in all of a prompt's parts, that a person sees without opening anything, and what it takes of [files](#files). Without `files` it gets none |
| `start()` | Connect, and stay connected through every break until `stop()`. Both may be called again and again |
| `stop()` | Close everything, timers included |
| `open(person, card, { id })` | Start a thread for a session in the private chat with `person` (`{ id, team, place }`), and return its reference |
| `post(thread, card, { id, signal })` | Post into it, and return the message's reference, or a list if it took several messages. `signal` comes with files: once it's aborted, the session is over and nobody waits for them any more |
| `edit(thread, ref, card)` | Replace a message of the bot's. `edit(thread, thread, card)` is the thread's first one. A question that changes is a form that starts again, with nothing chosen but what is `on` in the card |
| `status(thread, text)` | "Working, 3 steps so far", where the app can show such a thing. `""` clears it. Do nothing if it can't |
| `remembers` | `true` if what somebody has chosen in a form, before they send it, is only in the module's memory |
| `replies` | `true` if the app says which message a reply is to (`about`), in a thread too |

`id` comes from a [hub](#for-a-company) only: a UUID, the same when the same call is made again. Hand it on if the app takes one so as not
to post a thing twice.

References are strings, kept across restarts. These calls reject when they fail, with an error that has one of these where it's known:

- `retryMs`: the app said when to try again
- `gone: true`: the thread doesn't exist any more, so the bridge starts another
- `never: true`: the app won't have this message, however often it is sent. Of a long request the bridge then posts less, twice at most, and if
  that won't do either, a line that says so, because what comes after it has to get through as well. Only for the message itself: refused keys are
  `on.state("refused")`, and a lost connection is neither
- `lacks`, together with `never`: the bot may not post files. This sentence tells the person what to do, and the bridge says it once in each
  thread

`code` goes into the log, so it may hold nothing of the message. The bridge tries again later, so don't repeat a call yourself if it may have
gone through. It keeps to `retryMs`: only a new connection, or something the person does, makes it try sooner.

What is new in a thread is posted one after the other. Changes to messages that are there already go beside that, one at a time for each
message and only to its latest state, so a limit on changes holds up nothing new.

A thread whose first card says that it's `over` can still get a message: what became of something that was written there may turn out only
then. After that the first card comes once more, so whatever a module does with a thread that is over, it does again.

### What the service says: `on`

- `on.state("connecting" | "on" | "refused", detail)`. `detail` is a sentence for the person. `refused`: the keys don't work any
  more; don't go on trying. The bridge calls `start()` again once the person shares a session again or sets the app up anew.
- `on.message({ id, at, until, who, thread, about, text, reply })`: somebody wrote to the bot in private. If they asked for a number to
  pair with in the app's own way (see `ask`), `asks: true`, and `text` is empty.
- `on.press({ id, at, after, who, thread, value, choices, reply })`: a button, by its `value`; or a form that was sent, with the request's
  id as `value` and `choices`: one `{ picked: [0, 2], other: "…" }` per question. Where one answer is wanted, `other` counts instead of
  `picked`, so the field should say that. `choices` have to be what the message showed when it was sent. If a module that `remembers` can't
  be sure of that, because it was started again, say, it passes on the button as it is. Then nothing is sent, and the form starts again.
- `on.stop({ id, at, who, thread, reply })`: the app's own stop button, if it has one.

`id`: the chat app's own for this event, the same if it is delivered again. `at`: when the person did it, in milliseconds on this
computer's clock (chat apps say what time it is in the `Date` header of every answer; a computer's clock can be wrong). More than a
minute off, or missing, and nothing is done but to say so. `until`: when they did it at the latest, where the app's times are too coarse to
say it exactly (Telegram's are whole seconds). `who`: `{ id, team, name, address }`, where `team` is the workspace's id, or
one fixed word if the app has no such thing. `address` is what tells them from somebody of the same name, such as an email address or a
handle, if the app says it: whoever links a computer at a hub is shown it, and it isn't kept. If the app has to be told more than that to
write to them later, such as an address that comes with each event, `who` has it as `place`, a small plain object. The bridge keeps the
newest with who is paired, also when the daemon starts again, and forgets it with them. `after`: for how long the message had been there
when they pressed, in milliseconds by the app's own clock, where its events or ids tell. A press within the first 0.6 seconds was meant
for what was there before, so nothing is done; without `after` that is counted from the answer to `post()`. With `on.message`, `after: 0`
says that it answers nothing: they can't have read any question yet when they wrote this, or it replies to something of their own, where that
doesn't say which session it's for. `thread`: the reference `open()` returned, if it
was in one. `about`: the reference of the message it replies to, in a thread too. Null if it replies to none, to the thread's first message
or to an answer of the bot's own, which are about nothing in particular, and where the app doesn't say (Slack). `reply(text)`: answer right there, for this
person. If that fails, the bridge tries it three more times within a minute, but not after `gone` or `never`; a module that tries again
itself says `never` in the end. `on.message` and `on.press` return promises that resolve once everything that follows has been posted, or
the first try has failed.

While `on.state` says `connecting` for more than half a minute, or `refused`, the chat doesn't count as a place where somebody could answer.
Neither does a thread in which posting has failed for that long. A tool that waits for an answer only while there is such a place then asks
at the computer.

Tell the chat app at once that an event arrived, before passing it on. Drop what isn't from a person in a private chat with the bot:
channels, other bots, the bot itself, edits, joins.

### Cards

Plain objects. Draw each as a message in the app's own way; every text in them is plain unless it says Markdown. Line breaks and blank space
have to show, because they change what a command does: in a box, or through `spaced(text)` in `cards.mjs` where the app runs spaces together.

| `kind` | Fields |
|---|---|
| `session` | `title`, `tool`, `folder`, `state`, and `over` (why) once it isn't shared any more |
| `text` | `from`: `tool` (what it said, Markdown), `step`, `computer` (typed there), `phone` (sent from another phone or chat) or `note`; `text`; `notice`; `who`: what the tool is called; `title`: the session's |
| `ask` | To be shown in this order, and all of it: `title`; `flags`: warnings, and how much more there is than what follows; `blocks`: what it would do, `{ label, text, sign }`, without the labels if it is `bare`; `more`: the rest, `{ label, text, words }`, where `words` says that it is text to read; `place`: where it comes from, on one line, `[{ text, strong }]`, and `by` below it; `rule`: what "Allow for this session" allows; the small print; `buttons`. `what` isn't to be shown: it is for the `done` card |
| `question` | `title`; `place`; `questions`: `{ header, text, several, typed, options: [{ value, label, about, on }] }`; `quick`: choosing an option answers; the small print; `buttons` |
| `files` | What the tool sends. `text`: what it says about it, plain. `files`: `{ id, as, name, type, size, w, h, path }`, where `as` is `picture`, `film` or `file`. `from`: `tool`, or `step` for pictures that it only looked at. `notice`, `title` and `who` as in `text` |
| `page` | What the tool has published: `what` it is, such as "Artifact, updated", and `name`, which is a link to `url`. `notice`, `title` and `who` as in `text` |
| `done` | A prompt that is over: `title`, `what`, `how`, `good`. No buttons. `what` is the first line of what was asked, and says how much there was besides |

`notice`: all that a notification may say of a text or a request, because a locked phone shows it: "Claude answered.", or "Run this command?".
Of a question it may have the `title`. Nothing else, the session's name included. Where a message's words would be in it, draw it in a way that
keeps them out.

The small print is the same everywhere: `under(card, replies)` in `cards.mjs`, then until when it's open here (`until`).
`ownWords(card, question, replies)` is the line for a question that may be answered in one's own words (`typed`), where the card has no field
for them. `replies`: as above. Both say how somebody's words get there: they just write, as a rule. The bridge sets `reply` in a card if
something else is open in the thread, or in a chat without threads. Then only a reply says what words are about, and where the app doesn't tell,
they have to wait until one thing is left. `deaf`: the tool takes no messages, so there's no such line under a request. `previews`: the tool
sent some with a question's options, which only the phone app and the computer show, and that is said.

`buttons`: `{ value, label, style: "primary" | "" }`. If a label is too long for a button, put it in the text with a number and the number on the
button. Never cut it without a sign. "Deny" comes first and "Allow once" is `primary`. No red and no green: a colour would say which answer to
give.

### Files

`limits.files` says what the app takes. What doesn't fit never gets to the module: the bridge posts something smaller, or text, or a line with
the name.

| | |
|---|---|
| `picture`, `film`, `file` | What it shows, what it plays, and what it takes as a mere file. The first two are `{ types, bytes }`, and a picture can have `px`, its longest side. A `file` is `{ bytes }`, and can have `most`, how many go into one message |
| `most`, `together` | How many go into one message, and how many bytes |
| `caption` | How many characters go with them. A longer text goes ahead as a message of its own, and with `0` every text does |
| `mixed`, `alone` | Whether mere files can be in one message with pictures, and which types have to be in one by themselves |

`bytesOf(file)` in `upload.mjs` is a request's body that is read while it's being sent, and `timeFor(files)` how long that may take.

Files go beside everything else in a thread. No prompt waits for a film, and what comes after it waits for ten seconds at most. If a try fails,
the next one has the very same card object, so a module that needs several requests for one message can remember by it what is there already.
What the app turned down (`never`), or didn't take three times, goes in the next best way.

### What somebody writes while something is asked

The bridge decides that, not the module, which only has to say which message a reply is to (`about`) and to leave alone what belongs into a
form of its own.

- While a permission or a plan is open, words say what to do instead: it is denied, and then they are passed on. A bare yes or no does
  nothing, and they hear why. While a question is open that takes one's own words, words answer it.
- A reply to another message than the request is about something else. It is passed on as a message, nothing is denied or answered, and they
  hear that the request is still open.
- With several requests open, words count only as a reply to one of them. A form that asks several things, and a question that takes only the
  answers it shows, want their buttons. Words go nowhere then, and they hear why.
- Where the tool takes no messages (`inbox: false`), words deny nothing: nobody would hear what to do instead.
- What was written before somebody could see that a request was over (`READ_MS` after its message said so) goes nowhere, and neither does the
  rest of a text that an app sends in parts, once one part of it went nowhere. They hear each of those once.

### setup

What `slash-rc <app> setup` walks through, in a terminal:

- `steps({ computer, command })`: lines that say what to do in the chat app, in order, links in full.
- `fields`: what to type in then: `{ key, label, secret, looks, wrong }`. `looks` is a pattern, `wrong` what to say when it doesn't fit.
- `check(values, { say })`: tries them and returns the `account` to keep, or throws an error whose message tells the person what to do. It
  asks for the workspace's name and the bot's, so that `about` can say them. The account has the ids of both, as `team` and `bot`: when one
  of them is another one than before, everybody who was paired is forgotten. If there is more to do once the keys are known, `say(line)`
  tells the person, and `check` waits until it is done instead of having them type the keys again.
- `after(values)`, optional: lines to show once the person is paired, such as a setting of the app's that they should know about.

### For a company

A company can have one bot for everybody, on a server of its own: [the hub](chat-hub.md). It runs these modules as they are, for many
people at once. So whatever a module has to know about a person or a thread has to be in `who`, in `people()` or in a reference, never in
the module alone. It gets four more things there:

- `hub: true`. What `on.state` says of a bot that has stopped working is for whoever runs the hub, then, and goes into its log. So it says
  what to do there, and no name of a server or a channel.
- Files that have `blob` instead of `path`, because they were never on a disk there. `bytesOf()` takes both.
- `own(text)`: whether that is said to the hub itself, such as "link", so that a module which asks people what session a message is for has
  nothing to ask.
- `listed(who)`, by `id` and `team`: whether somebody who isn't paired is on the hub's list of people, so that a module which has strangers
  wait for each other doesn't let them wait.

And it may have two more methods, for a hub only:

- `beforeStop()`: take in nothing more, and resolve once everything has been passed on that the chat app was told has arrived.
- `missedIn(refs, since)`: threads that the hub hears of only now, because their computer has come back after the hub was started again.
  An app that doesn't bring by itself what was written there since the last hub was at work is asked for it here. What was passed on before
  is known by its `id`.

On each person's computer `lib/chat/hub.mjs` is the module, for every app. The bridge knows it by what the others don't have, because
with a hub the numbers for pairing are the hub's:

| | |
|---|---|
| `reach()` | Resolves once the hub is there, which can take a moment. Rejects with a sentence if it isn't |
| `link(number)` | Whose number that is, as a `who`. The bridge shows the person the address and the name, and asks whether it's them |
| `accept(who, name, command)` | It is them, as `link` said: link this computer to them, by this name. `command`: what they type there, `/slash-rc` or the like. Returns `{ name, who }`: the name it got, and whom the hub has linked. That is what the bridge keeps and says |
| `leave()` | Unlink it |
| `anew()` | Somebody has just shared a session. That's worth a try, also if their chat was to be left alone for a while |
| `on.left()` | The hub says that it isn't linked any more. The bridge forgets who was, and their threads, and nothing is shared there any more |
| `on.parting()` | Nobody is let in here any more, and the hub doesn't know that yet. Resolves once their threads have said that they are over, if they can. Then the hub is to hear it: after that nothing can be changed there |
| `on.forgot()` | The hub was started again, and the app is one whose module `remembers`. So the bridge sends each open question again, as a change |

`link` and `accept` reject with a sentence for the person, too, and with `over: true` when there's no use in going on.

## Testing one

Against a fake server on this computer that checks what it is sent as strictly as the real one does: sizes, required fields, tokens in
headers and not in addresses, an answer to every event in time. Everything the documentation says about limits, repeated events, lost
connections and refused keys gets a case. A real workspace comes after that, with its owner.

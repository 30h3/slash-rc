# Adding a tool

slash-rc began with Claude Code. Any other AI tool that runs on your computer can have `/slash-rc` too, with an **adapter**: a plugin
inside the tool, or a small program beside it. The adapter keeps a connection open to the slash-rc daemon and says what happens in the
session. Everything else is already there: pairing, encryption, the phone app, the home network and Cloud, and the rules about who may
do what.

This page is the contract between the two. The code: `lib/harness/line.mjs` (the daemon's side), `lib/harness/client.mjs` (the
adapter's side, for adapters written in JavaScript), `lib/harness/command.mjs` (what `/slash-rc` does), `test/harness.test.mjs`.

## What an adapter has to do

1. **Let a person type `/slash-rc`**, or whatever comes closest in that tool, and show them the answer.
2. **Follow the conversation**: messages, replies, tool calls, the start and end of a turn.
3. **Put a message from a phone into the live session**, as if its owner had typed it there, also while the tool waits at its prompt. What stands
   in the input line there is neither sent nor lost. If the tool can only be woken by a command of its own, the person allows that one in the
   tool, by the tool's rules: the adapter doesn't.
4. **Pass on permission prompts, plans and questions while the tool's own prompt stays open.** The first valid answer wins, wherever it
   comes from. Where a tool can't show both, whoever is at the computer comes first: see `alone` below.
5. **Stop the turn** when a phone asks for it, or refuses something.

A tool that can't do one of these can still have an adapter. Say plainly what is missing, in its README and to the person who types
the command.

## Rules

They are the same for every tool. A change that breaks one isn't merged.

- **It costs nothing until somebody types `/slash-rc`.** No connection, no process, no polling before that.
- **Only a person can share a session.** The command has to come from their own typing. What a model writes, a file says or a phone sends
  must not reach it. The same goes for `/slash-rc confirm <number>`, which lets a phone in, or says that one is the person's own.
  (With one of their own phones they can [open a session in a chat app](sync.md#what-is-connected) that they have shared already. The daemon does
  that by itself: an adapter doesn't hear of it, and offers nothing for it.)
  Some tools let a command of the model's use the network, and with it every socket on the computer, without asking. So the daemon wants
  [a proof](#hello-and-the-command) with whatever shares a session or lets somebody in. If a process of your adapter's takes what was typed
  over a socket of its own, it wants one too: `proofFor()` where the words are sent, `allowed()` where they arrive, both in
  `lib/harness/typed.mjs`. And it takes nothing else on trust from there, such as which file is the conversation. A pipe from the tool needs none.
  If a part of the adapter has to know what the words ask for, because `off` and `status` may come from anybody, it asks `harmless()` in
  `lib/harness/typed.mjs`, which reads them as the daemon does: `pair off` is `pair`.
- **It never breaks the session.** If the daemon is missing, slow or broken, the tool carries on as if slash-rc weren't installed.
- **No answer is no answer.** A timeout, an error, a lost connection or `"none"` leaves the tool's own prompt as it is. None of them may
  allow or deny anything.
- **Allow means this one, as shown.** Pass on every parameter that matters, exactly as it will run. "Allow for the session" is offered
  only with the rule it adds, in the tool's own words, and never writes to a settings file.
- **A message goes in once.** If it isn't clear whether it did, don't try again: a person decides. There is one exception: a tool that
  takes each id only once, for good, also after it was started again. It can be sent the same message again, under the same id.
- **It changes nothing else**: not the tool's sign-in, provider, model or permission settings. The one exception is the model, when a person picks another on a
  phone of their own. So far that is there for Claude Code only ([orders](sync.md#orders)).
- **No secrets and no content in logs.**

## The connection

The daemon listens on a Unix socket that only its user can open: `rcd.sock` in the state folder, `~/.slash-rc` unless `SLASH_RC_HOME`
says otherwise. (A socket's path can't be longer than about 100 bytes: `ensureHome` in `lib/paths.mjs` says so.) An adapter opens it and
sends:

```
GET /local/line HTTP/1.1
Host: local
Connection: Upgrade
Upgrade: slash-rc/1

```

The daemon answers `101 Switching Protocols`. From then on both sides send JSON objects, one per line, in UTF-8, 32 MiB each at most.
After one with more than 1 MiB, the daemon reads the next when the pictures in it are on the disk.
`t` says what a message is. A side ignores what it doesn't know. When the daemon can't use something it says so:
`{"t":"no","to":"ask","error":"…"}`.

If nobody listens on the socket, start the daemon as `ensureDaemon()` in `lib/local.mjs` does, or run `slash-rc start`. Do that only
because a person typed the command.

One connection is for one session.

### Hello, and the command

The adapter begins:

```json
{"t":"hello","harness":{"id":"example","app":"Example Tool","who":"Example","command":"/slash-rc"},
 "sid":"ses_01","cwd":"/work/atlas","title":"atlas","pid":4711,"can":{"message":true,"pictures":true}}
```

| | |
|---|---|
| `harness.id` | Short and fixed: lower-case letters, digits, `-`. The app lays out a tool's requests by it |
| `harness.app`, `who` | The tool's name, and what it is called in a sentence: "Claude Code", "Claude" |
| `harness.command` | What a person types there. `/slash-rc` unless the tool can't have that |
| `sid` | The session's id in the tool: 1 to 80 letters, digits, `_` or `-` |
| `pid` | The process that ends when the session does. With it, a session whose tool crashed goes from phones within a minute or so |
| `can.message` | `false` if the session can't take a message from outside. The app then says so |
| `can.pictures` | `true` if the adapter passes on the pictures that come with a message. Without it the app offers none for this session, and the daemon refuses one |
| `afar` | `true` if somebody uses the tool from somewhere on the internet, as over SSH from a public address (`fromAfar()` in `lib/where.mjs`). It only changes a sentence that comes with a pairing code: a phone probably isn't near this computer either |
| `workspace` | `true` if the tool runs in a workspace in the cloud, such as Codespaces (`inWorkspace()` in `lib/local.mjs`). No phone can reach that directly, so no pairing code is shown there. Only the tool's own process can tell, by its variables. `Share` says both by itself, as long as its process has them: a companion that you start with a few chosen variables needs these too (`forCompanion()` in `lib/local.mjs`) |

The daemon answers `{"t":"hello","version":"…","shared":false}`. Nothing is shared by that.

Then the adapter passes on what the person typed after the command, word for word, `confirm` and its number included:

```json
{"t":"command","text":"cloud pair","proof":"8f0c…"}
```

`proof` shows that this comes from a program that can write in the state folder. A command in a tool's sandbox may reach the socket and read every
file, but it can't do that. Take 32 random bytes as 64 lower-case hex digits: that is the proof. Put an empty file into `proof/` in the state folder
(the folder 0700, the file 0600), whose name is the SHA-256 of those 64 characters, in hex as well, and then send it. The daemon looks for that file
and deletes it, so each proof is good once, and the names in the folder give none away. `Share` does all this by itself, and `prove()` in
`lib/proof.mjs` makes one. `off`, `status` and the like go without: `harmless()` knows which. Whatever else comes without a good one is answered with
what to type after an update of slash-rc, and changes nothing.

The answer is `{"t":"said","lines":["…"],"qr":"…","page":"…","link":"…","expires":1798300000000}`. **Show all of it to the person**: the
lines as text, `qr` (there only when a phone is to be paired) in a fixed-width font without extra space between its lines. A tool that
draws codes itself can draw one of `link` instead, which works until `expires`. `page` is a private page on the computer with the same
code. None of it is for the model, and the conversation shouldn't keep it.

### On, off and coming back

When the session is shared, the adapter gets `{"t":"on","scopes":{"lan":true,"cloud":false},"key":"…"}`, and then says how things stand:

1. `{"t":"all","recs":[…]}`: the conversation so far, the latest 500 records at most. The session counts as idle until the next line.
2. `{"t":"turn","is":"began"}` if a turn is running.
3. An `ask` for every prompt that is open.

If the connection breaks while the session is shared, the adapter connects again: after half a second, then after longer waits of up to
15 seconds. It says hello with the `key` it was given and a new `proof`, gets `on` again, and says how things stand again. The daemon may have
been restarted in between, so it can know nothing. The key stays in the adapter's memory. A tool that was started again doesn't have it, and
so its session isn't shared until somebody asks. The daemon keeps the key in a file, which other programs can read. That is what the proof is for:
none of them can take the adapter's place.

`{"t":"off","why":"…"}` ends it. The adapter stops reporting and hangs up. When the session itself ends, or is cleared, the adapter says
`{"t":"end","why":"the session ended"}`.

## What the adapter reports

**Records** are the conversation. `{"t":"put","rec":{…}}` adds one, or replaces the one with the same id: a reply that grows, a call
that finishes. `ts` is a time in ISO 8601.

| `kind` | Fields |
|---|---|
| `user` | `text`; `via`: `terminal`, `phone`, `chat` (a chat app that the tool itself listens to) or `peer` (another agent); `msg`: the id of the phone's message, if this is one; `pictures`: the paths of those from a phone that went along, or their files' names, and [any others](#files-and-pictures) that somebody gave the tool at the computer; `command`: true for a command rather than a message |
| `assistant` | `text`, Markdown: what the tool says. `thought`: true for what its model thinks between two steps, or the update or summary that stands for it. Phones show that more quietly, chat apps not at all |
| `tool` | `name`, `input`, `state`: `running`, `done`, `error` or `stopped`; `out`: its output as text; `summary`: one line, made from `input` if missing; `does`: what the call does, in a few words ("Run the tests"), taken from the input's `description` or made from what it touches if missing. That is what a phone shows of a finished step. It is only the tool's word for it, so a prompt never goes by it. `pictures`: what [the call](#files-and-pictures) gave the model to look at |
| `shown` | What the tool hands to its person: `files`, [each of them](#files-and-pictures) with a `name`, and `text`, a sentence about them, if the tool has one for the person. Or a `page` that it published: `{"title","url","what","again"}`, with an `https://` address, the word for it ("Artifact") and `true` if it was there before. With the id of the call that did it, it takes the place of that step. It can also stand by itself, with an id of its own |
| `turn` | The end of a turn: `ms`, or `interrupted`; `helpers`: true if subagents still work in the background |
| `note` | `text`: something worth a line, such as a summary made to save room |

A subagent's own conversation stays out. Send a growing reply a few times a second at most.

### Files and pictures

In `files` and `pictures` each entry is one of these:

| | |
|---|---|
| `{"path":"/…/home.png"}` | A file of the tool's. The daemon copies it at once, so it may be overwritten afterwards. The better way wherever there is a file |
| `{"data":"<base64>"}` | The bytes themselves, where there is none |
| `{"again":true}` | The one that this record had at this place of the list before. The daemon shows it if it still has its copy, and leaves it out if not |

`name` is what a file is called, if its path doesn't say it, and with `again`. What it is, the daemon finds out from its first bytes: JPEG, PNG, WebP and GIF
are pictures, and in `pictures` anything else is dropped. A phone gets 20 of a record at most, and none above 100 MB.

A phone knows each of them by the record's id and its place in the list. So don't put other files into a record that has had some: make a new
one. In `all`, send the bytes of the newest ones only, 24 MiB together, and `again` for the older ones. Otherwise they would vanish from the phones after
a break in the line. [What phones make of it](sync.md#what-the-tool-shows).

**The turn:** `{"t":"turn","is":"began"}`, then `"done"`, `"failed"` or `"stopped"`. `done` and `failed` may notify a phone. Each end also
closes prompts the turn left open, except those of subagents that go on after a Stop. A turn is `done` only when its subagents are, too.
A phone shows for how long it has been running. If it didn't begin just now, say when with `at`, in ISO 8601, or `null` if you don't
know. `Share` does that by itself.

**The rest:** `{"t":"about","title":"…","cwd":"…"}` when these change.

## Prompts

```json
{"t":"ask","id":"perm_7","ask":"permission","tool":"shell","input":{"command":"npm test"},
 "rule":"npm test *","cwd":"/work/atlas","agent":""}
```

| | |
|---|---|
| `id` | The adapter's own, not used again |
| `ask` | `permission`, `plan` (`input.plan`) or `question` (below) |
| `tool`, `input` | The call as the tool will run it. The app shows every parameter. These get a label and come first: `command`, `file_path`, `old_string` and `new_string`, `edits` (a list of such pairs), `content` (all of a new file), `plan`, `url`. These get a label: `description`, `timeout` (milliseconds), `run_in_background`, `dangerouslyDisableSandbox`, `replace_all`. Any other keeps its name. For a tool with other names, list them in `web/plain.js` (`TOOLS`); then only that tool's own names get one, and nothing that its model makes up can pose as the command. A request over 200 KB can only be denied from a phone |
| `reads` | The absolute path, if the call opens this one file, shows it to the model, and does nothing else: a tool for reading files, never a command, a search or a folder. It is for the pictures that a person has just sent. The daemon decides, not the adapter: only for exactly such a file of this very session is the answer `allowed` at once, without asking anybody |
| `server` | The MCP server the call goes to, if it is one, unless `tool` is written `mcp__server__tool` |
| `rule` | What "Allow for this session" would allow. Leave it out if the tool offers nothing like that |
| `agent` | The subagent that asks, if it isn't the main one |
| `agentOnly` | True if `denied` ends only that subagent and the main one goes on. The phone says so, and offers Stop beside it while a turn runs |
| `alone` | True if the tool's own prompt doesn't show while the phone has this one. The phone says so. Don't keep it from somebody at the computer: say `settled` `expired` once somebody types there, and show it. An answer that was on its way came too late then, and the phone says so |
| `there` | True if this was left to the computer and a phone can't have it. For a question the phone says "Asking at the computer". For a permission or a plan it says "Running or asking there", because the tool may do it without asking, by its own rules. The phone offers nothing to press, and nobody gets a notification: it may be that nobody is needed. Where it is certain that the tool asks, write `"only"` instead of `true`, and the phone says "Asking at the computer". The answer is `none` at once. Say `settled` when it is over. A prompt that a phone had goes to the computer with `settled` `expired` if the tool does ask there, and with `there` if that isn't certain. Better make it ask, or refuse the call: what a phone was asked about and nobody has allowed mustn't run because slash-rc has stepped back |
| `unshown` | True for what a phone can't show. `input` stays here, and `notes` can say what it is about. A permission or a plan can then only be allowed at the computer, and the phone offers no Allow. A question needs no `input` then. It can only be answered at the computer, or end with a Stop. So what nobody can refuse any more is a question, such as the password for a command that has been allowed |
| `notes` | Sentences on what the request doesn't say by itself, and the terminal does: that a path leads somewhere else through a link, or that a file is replaced. `lib/pathnotes.mjs` makes these. At most five, of 1000 characters each and without line breaks: the rest is dropped, so put more than that into `input` |
| `until` | When the tool stops waiting and goes on without an answer, as ISO 8601. The phone counts down to it. Leave it out if the tool waits for as long as it takes |

A question's `input` is `{"questions":[{"question","header","options":[{"label","description"}],"multiSelect","other","secret","pictures"}]}`.
Without `options` the person types the answer. `other: false` allows nothing but the options, `secret` hides what is typed, and
`pictures: false` lets no picture go with it: where only a number will do, and for every question of an MCP server, which would get the path of
a file here and nobody to look at it. One over 200 KB can only be answered at the
computer, or end with a Stop: most tools have nothing like `denied` for a question, so none of them gets that.

Every `ask` gets exactly one answer:

```json
{"t":"answer","id":"perm_7","how":"allowed","by":"iPhone"}
```

| `how` | What to do |
|---|---|
| `allowed` | Let this call run |
| `allowed-session` | The same, and add the rule for this session |
| `denied` | Refuse it and end the turn: the tool waits until the person says what to do instead. Tell the model no more than that the user denied it |
| `stopped` | The same. `stop` follows |
| `answered` | `answers`: words by question, several joined with commas. `choices`: `[{"picked":[0],"other":""}]`, by number. What somebody wrote themselves can have 20,000 characters, as a message can |
| `none` | Nothing comes from here: no phone is paired, time ran out, or somebody chose to answer at the computer. Leave the prompt open |

Nothing may run between the refusal and the end of the turn, and the model may not try another way in between. Most tools do just that when
somebody says no at the computer, so do what they do. Then say `turn` `stopped`. When a subagent asked, it is the subagent that ends; the
main one hears that it was denied, or ends with it if that is how the tool does it.

Then the adapter says what became of the prompt, which the phone waits for: `{"t":"settled","id":"perm_7","how":"applied","call":"t1"}` once
the tool has taken the phone's answer. `call` is the id of the record of that call, so that it can show who allowed it. If the prompt was
answered at the computer, before or instead: `allowed-computer`, `denied-computer`, `answered-computer`, or `computer` if it just closed.
Say that something was allowed only if you know it, because the call ran for example: an error can also mean that nobody ever decided. If
it isn't clear, it is `computer`. What is open when the session ends gets its words from the daemon.
One that fell because another was refused, or because the turn was stopped, is `stopped`: nobody at the computer did that. If the tool has
stopped waiting and goes on without an answer, it is `timeout`, with `after`, the seconds that it had waited, if that is certain.
Say it after `none` as well: until then the phone shows that the session is asking at the computer.

## Messages and Stop

`{"t":"message","id":"…","text":"…","by":"iPhone"}` goes into the session as its owner's own words. The adapter answers
`{"t":"took","ids":["…"]}` once the tool has it, or `{"t":"took","failed":["…"]}` if it wouldn't take it. A tool that is busy may take it into
its own queue. If it then drops it unread, because the turn was stopped for example, `failed` may still follow `ids`. When the message shows in the conversation, its record says `via: "phone"` and `msg`.

**Pictures.** An adapter that said `can.pictures` can get `"pictures":[{"path":"/…/pictures/ses_01/k3J….png","type":"image/png"}]` with a
message: six at most, 5 MB each, JPEG, PNG, WebP or GIF. `text` is empty if somebody sent nothing but pictures. The files are the daemon's:
only its user can read them, and they go after a week, so a tool that needs one for longer has to have it by then. Give them to the tool in
its own way, if it has one, and name them in the message's record (`pictures`): the same paths, also when that record comes from the tool
later on. Where the tool keeps copies elsewhere, the file's name alone will do. Phones see the pictures there then. Any other path is
dropped. A tool that takes nothing but words gets a line for each instead, from `told()` in `lib/pictures.mjs`. The daemon knows these
lines and takes them off the record again. The words in an answer to a question already have them. If the tool asks before it looks at such
a file, say in the `ask` that it only `reads` it. If the tool that it looks with has a name of its own, put that into `LOOKS` in the same file: only
for those does the phone say "Look at the picture from the phone".
If a message can't go in with its pictures, it has `failed`. It never goes in without them.

A message can come right behind a `denied`, when somebody writes what to do instead, or behind a `stop`. It isn't for the turn that this
ends, where nobody would answer it any more. It begins one of its own.

`{"t":"stop"}` asks for the end of the turn, the main one's, as Escape or Ctrl+C does at the computer. Subagents that work on their own go on, and what they ask for stays open: `stopped` comes only for
the main one's prompts. After a Stop the turn is over for a phone, even if subagents still work. The answer is `{"t":"stopping","how":"now"}`, `"next"` if the tool stops before its next step, or `"no"` if it couldn't be stopped, which the phone says then.
It has three seconds to say so.

## Installing one

An adapter lives in `adapters/<tool>/`:

- `install.mjs` exports `app` (the tool's name), `installed()`, `install()` and `uninstall()`; the last two return lines for the
  person. `slash-rc install <tool>` runs it. It writes only slash-rc's own files, or adds only its own entry to a list the tool keeps,
  and says what it put where. `uninstall()` removes exactly that.
- `main.mjs` exports `run(args)`, which is what the tool starts, as `~/.slash-rc/slash-rc adapter <tool> …`.
- What goes into the tool is small and only points to that command, or to the files under `~/.slash-rc/current`. Both follow updates of
  slash-rc, and lead to another copy when the one in use is deleted with the tool it came with: the daemon looks after that while it
  runs, and `slash-rc status` does.
- `README.md` says how to install it, what works, what doesn't, and with which version that was tried.

If the tool can install a plugin straight from a public repository, support that too.

## Writing one in JavaScript

`Share` in `lib/harness/client.mjs` does the connection, the hello, coming back and the bookkeeping. It runs in Node 20 or later and in Bun,
and needs nothing else:

```js
import { Share } from "…/lib/harness/client.mjs";

const share = new Share({ harness: { id: "example", app: "Example Tool" }, sid, cwd, title }, {
  conversation: () => records,
  working: () => busy,
  prompts: () => openPrompts,
  message: ({ text }) => session.send(text),
  answer: (id, { how }) => session.answer(id, how),
  stop: () => session.abort().then(() => "now"),
  off: (why) => {},
});
const { lines, qr } = await share.command(typed); // what the person typed after /slash-rc
```

## Testing one

- `test/harness.test.mjs` holds the daemon's side to this page. An adapter's own tests go next to it. They use recordings of what the
  tool really sends, and no installed tool, so that everybody can run them.
- Then the tool itself, with a throwaway home and state folder and a scripted model on this computer: share, pair, follow, allow, deny,
  answer at the computer first, ask a question, send a message while idle and while busy, stop, restart the daemon, end the session.
- Say which version of the tool that was, and what you didn't try. The README's table says "tested" only for what was.

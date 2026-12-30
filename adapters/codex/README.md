# slash-rc in Codex

Type `$slash-rc` in a Codex session and scan the code: your phone shows that session and follows it. You can send messages, answer prompts
and press Stop there, and Codex goes on as usual. That goes for Codex CLI in a terminal, and for the Codex sessions of the
[ChatGPT app on a Mac](#in-the-chatgpt-app). The app's part is new: it was tried with a stand-in for the app, and by one person in the app itself.

It is `$slash-rc` and not `/slash-rc`, because Codex refuses commands it doesn't know. A `$` in front of a name calls a skill.

## Install

You need Node 20 or later, and Codex CLI 0.180 or later on macOS or Linux, or the ChatGPT app on a Mac.

```sh
~/.slash-rc/slash-rc install codex
```

If slash-rc isn't on this computer yet, get it first, and let that do it:

```sh
git clone https://github.com/30h3/slash-rc
node slash-rc/bin/slash-rc.mjs install codex
```

Keep that folder: slash-rc runs from there, and `git pull` in it is how you update. Type `$slash-rc` once after that.

This puts three entries into `~/.codex/hooks.json` and a skill into `~/.codex/skills/slash-rc`, next to what you have there. The terminal and
the app share them. Codex runs none of the three until you have trusted it, once, in either of the two. They start whichever version of slash-rc
is on the computer, so updates don't ask again.

**In a terminal**, start Codex again. It says: **Hooks need review. 3 hooks are new or changed. Hooks can run outside the sandbox after you
trust them.**

- **Review hooks** lists them by event: `PreToolUse`, `PermissionRequest` and `UserPromptSubmit`. Enter shows what is behind one, `t` trusts
  it, and Escape goes back.
- **Trust all and continue** does the same without a look.
- **Continue without trusting** leaves slash-rc off. `/hooks` brings you back to the list.

**In the ChatGPT app**, quit the app and open it again. In a Codex session the message field has a small hook with a yellow dot then:
**Review hooks · 3 need approval**. It shows what each of them runs. **Allow all** trusts everything in that list, so look whether there is
anything else in it. Later they are in Settings > Hooks.

**If you had it with version 0.2.0**, there was only one entry. Update slash-rc, and then:

```sh
~/.slash-rc/slash-rc restart
~/.slash-rc/slash-rc install codex
```

Codex asks about the two new ones, and about the first if you never trusted that. Your own hooks stay trusted. Without the two, your phone can
follow a session in the app and send messages, but prompts, questions and Stop stay in the app. Both say so then.

Codex can also take slash-rc as a plugin, but then the updates get in your way. Codex fetches the newest files from GitHub whenever its
background program starts, and after any change to them `$slash-rc` ends in *Hook failed: plugin contents changed; hook approval required*
until you have started Codex again and trusted it once more. If you want that all the same:

```sh
codex plugin marketplace add 30h3/slash-rc
codex plugin marketplace upgrade slash-rc
codex plugin add slash-rc@slash-rc
```

Use one of the two, not both. If `$slash-rc` answers twice, take the plugin out: `codex plugin remove slash-rc@slash-rc`.

To take it out:

```sh
~/.slash-rc/slash-rc uninstall codex

codex plugin remove slash-rc@slash-rc       # the plugin. Codex keeps a line in config.toml that you had trusted it
codex plugin marketplace remove slash-rc
```

The first also ends what is shared from Codex. Taking out the plugin doesn't, and `$slash-rc off` is gone with it. So turn sharing off
before, or press *Stop sharing* on the phone.

## Use

`$slash-rc`, `$slash-rc cloud`, `pair`, `status`, `off` and `confirm <number>` do what they do in
[Claude Code](../../README.md#first-pairing). Press Enter twice: the first one only completes the word. The answer and the code come from
the hook, under *Blocked by hook*. Codex's model gets neither them nor your line.

The rest of this part is about a terminal.

**While Codex works**, the line waits for its next step, like every message. Codex goes on, and its model is told that the line was for
another program. `$slash-rc confirm` ends the turn instead, so that the model doesn't get the number.

**Deny** ends the turn, and Codex waits for your next message, as after No in the terminal. There, Codex goes on after a No to a call of
an MCP server or to permissions; Deny on the phone ends the turn then too. If a subagent asked, only that one ends. Codex doesn't tell
the main one, which may wait for it for a while, usually half a minute.

**Done** means that its subagents are done too. Until then the phone shows the session at work, though the terminal takes your next line.
After Stop or Escape nobody waits for them: they go on, and what they ask still comes to the phone.

**When you quit Codex**, it keeps the session open in the background, and so does slash-rc: the phone says that the terminal was closed
and can still use it. `codex resume` brings it back to a terminal. *Stop sharing* on the phone or `$slash-rc off` ends it.

## In the ChatGPT app

For the Codex sessions that run on this Mac. Not for ChatGPT's own chats, and not for Codex in the cloud or on another computer.

Type `$slash-rc` in the message field, or pick it from the list that opens there, and send it. The app says *Hook blocked this message*, and that is as it should be: the line was for slash-rc, and
Codex's model doesn't get it. The answer is under *Hook feedback*, and the code on a page that opens in your browser.

Nobody else can join the Codex that the app runs. slash-rc gets by with what Codex offers from the outside, and so some things are different:

- **A prompt is in one place at a time, first on your phone.** The app can't show it before slash-rc has answered Codex, and it doesn't say that
  your phone has it: Codex just seems to be busy. As soon as you use the app, the prompt goes there. That is when the app is in front, you have
  typed or moved the mouse, and your hands have rested for two seconds. It goes there at once if no phone would hear of it, and after 20 seconds
  if slash-rc's program in the background is gone.
- **Stop on the phone** counts from Codex's next step on. A command that is running goes on to its end, and so does a reply. After that Codex
  begins nothing more in this turn, not in its subagents either. Deny does the same. If a subagent asked, only that one ends. One thing goes on:
  [a shell that is open](#what-doesnt-and-why).
- **Stop in the app** leaves a running command in the background, and Codex takes no messages from the phone until you have typed something in
  the app. The phone says both.
- **A message from the phone** gets a turn of its own once Codex is done, up to ten seconds later. It can't get into a turn that is running.
- **A reply** is on the phone when it is finished, not while Codex writes it.
- **Plans, and forms and links of MCP servers**, can only be answered in the app. The phone gets a note.
- ***For this session*** allows the same command again, or any call of the same tool of an MCP server. slash-rc keeps that in mind until sharing
  ends, and it is written down nowhere.
- **While Codex works**, only `$slash-rc off` does something. Codex tells you to type anything else again when it is done.
- **When you quit the app**, sharing ends. Codex has a session open in only one place, so `codex resume` in a terminal takes it after that, and
  `$slash-rc` there shares it again.
- **A session that the app has put aside** takes no messages: they come back to the phone, until you open the session in the app. It puts one aside
  that you haven't looked at for three hours, or when more than ten are open.

## What works

In a terminal, and in the app with the differences above. The conversation so far and what comes, commands with their output, changes to files, calls of MCP servers. Messages from the phone, also
while Codex works. Commands, changes, permissions, calls of MCP servers and prompts of subagents: allow or deny, on the phone or in the
terminal, whichever is first. *For this session*, where Codex has that choice, in its words. Questions, plans, Stop. If Codex's model
can't be reached, the phone hears why. When slash-rc or Codex's server is restarted, the session comes back by itself.

Pictures from the phone go along with a message as if you had pasted them in the terminal, which shows them as `[Image #1]`. Codex
keeps them with the conversation. The answer to a question takes only words there: its model gets the path of the picture, and opens it with
a tool of its own.

The phone sees the pictures that Codex's model looks at, as they were then, those that a tool of an MCP server returns, and those that you
paste in the terminal. A picture that Codex makes itself is shown as one. Other files that a tool returns are named, and a file that an answer
links to stays a link: Codex says of none that it's meant for you.

What Codex's model thinks between two steps, as far as Codex shows it. That is a summary, and Codex only asks for one if you set
`model_reasoning_summary = "auto"` in `~/.codex/config.toml`, above the first line in brackets. It counts for sessions that you begin or
resume after that. `show_raw_agent_reasoning` and `hide_agent_reasoning` count for the phone too, from the next `$slash-rc` on.

## What doesn't, and why

In a terminal, all but the last one. For the app, see also [above](#in-the-chatgpt-app).

- **Sessions that Codex runs on its own.** slash-rc joins the local server that Codex's terminal is a client of. With `--no-daemon`,
  `--remote`, `--oss`, `--profile` and most uses of `-c` the session isn't in there, and `$slash-rc` says so.
- **`/new`, `/clear` and "Yes, clear context and implement"** begin another session, and nobody tells slash-rc. The phone stays with the
  old one until you type `$slash-rc` again.
- **Forms and links of MCP servers** can only be answered in the terminal. The phone gets a note.
- **"Don't ask again for commands that start with …"** isn't offered on the phone: Codex writes that rule into a file.
- **Two questions stay open in the terminal** after the phone has answered them, because Codex doesn't close them: the one about a plan,
  and a subagent's, where an answer does nothing any more. Escape closes them. And if you say No to a plan in the terminal, Codex tells
  nobody: the phone goes on asking until you send the next line.
- **Stop and Deny on the phone also end a command that the turn was running.** Escape leaves it running in the background, and a phone
  couldn't end it later. The turn's subagents go on after all of them, and so does what an earlier turn left running.
- **A message can come back:** *Codex didn't take it.* Codex reads what you send at its next step. If the turn is stopped before that, or
  a hook of your own says no, nobody has read it, and you can send it again.
- **In the app, Deny and Stop don't reach a shell that is open already.** Codex can open one and then type into it, step by step. slash-rc says no
  to those steps too, but there Codex ignores it: the line is typed, and runs with whatever that shell may do. So a model that has one open can go
  on in it until the turn is over. Stop in the app ends the turn at once.

## Who can turn it on

You, by typing it. What Codex's model writes or reads, a message from a phone, a subagent and `codex queue` can't, and neither can a
command in Codex's sandbox.

**In a terminal**, slash-rc looks into `~/.codex/history.jsonl`, where Codex's terminals keep what you sent from them, and nothing
else writes. If you have Codex keep none (`history.persistence`), any key that you pressed there in the last ten seconds has to do, and
a script that runs `codex queue` right after it gets through.

**In the app**, it asks macOS whether this Codex was started by the ChatGPT app, and whether that app is signed by OpenAI. And it looks into the
session's own file, where Codex writes down how each turn began: only a line from the message field counts, and not one from an automation or
another program. If any of this can't be made sure of, `$slash-rc` says so, and nothing is shared.

**With network access** (`network_access = true`), a command in the sandbox reaches every socket on this computer and reads your files, without asking
you. So whoever wants to share a session or let a phone in has to show slash-rc that they can write in `~/.slash-rc`, and such a command can't. Nor
can it take Codex's place there, so what you send from the phone reaches Codex. In a session that is shared, it could end the sharing, and in the
app it could put made-up steps and a made-up prompt on your phone. Your answer would go back to it, and Codex would do nothing that you haven't
seen and allowed.

What still can:

- **A command that you let out of the sandbox**, and with full access every command. It runs as you: it could open a terminal of its own and type
  there, or change the files that slash-rc looks into.
- **A command that may write in `~/.slash-rc`**, because Codex works in your home folder itself, or `writable_roots` has it.
- **With network access, one that finds a program of yours that does what it is told over a socket**, such as tmux. It is out of the sandbox with
  that, not only for slash-rc.

## How it works

`hook.sh` looks at each line you send and ends at once if it isn't for slash-rc: about 3 ms, without Node. For `$slash-rc` it starts a
small process that joins the session as a second client of [Codex's app-server](https://learn.chatgpt.com/docs/app-server) and stays until
sharing ends. Before that nothing runs and nothing is connected.

In the app that process reads the session's file, answers Codex's hooks, and puts a phone's messages into the session's queue. For the queue, and
for what was said before, it starts the app's Codex a second time for a moment. That one knows nothing of your sign-in and asks no model.

**What the two hooks for the app cost.** Codex runs them before each of its steps, in every session, in a terminal too. While nothing is shared from
the app, they only look whether a folder is there: 5 to 6 ms with zsh or bash and 30 to 40 ms with fish, nearly all of it the time that the shell
itself takes to start. What your own shell does at its start comes on top. While a session is shared from the app, it is about 0.1 s a step in
that session, and 10 ms with zsh or bash in the others.

Parts of that server are marked experimental, and which terminal you typed in is worked out from the list of processes. If a version of
Codex changes them, `$slash-rc` says that it doesn't know its way around it, and nothing is shared.

What the app's part needs isn't documented: it was found in version 26.1218. If a later one changes what the start needs, `$slash-rc` says so, too.
A smaller change could leave gaps on the phone.

While a session is shared from a terminal, Codex adds `slash_rc` and its version to the name it gives itself towards the model's provider, as it does for
every program that connects to it.

## Tried with

Codex CLI 0.180.0 on macOS, in its own terminal, with a scripted model and with the phone app's own code for a phone. Not tried: Linux, a
real model, slash-rc Cloud, Codex in an editor. Permission for access to a single host comes from Codex's source and has only been tested
without it.

The ChatGPT app 26.1218 on macOS: the Codex that is inside it (0.180.0-alpha.5.1), with the same model and phone. In the place of the app was a
script that starts this Codex, sends it lines and answers its questions the way the app does. In both, a command in the sandbox with network access
tried to share a session, to let a phone in and to take a shared session over, and got nowhere. On 2026-12-30 one person
used it in the app itself, with a real model and an iPhone, and found it fine; not every step above was gone through there. **Not tried:** slash-rc Cloud. What the app shows, and when it puts a session aside, was read in its files.

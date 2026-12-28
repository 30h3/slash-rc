# slash-rc in Codex CLI

Type `$slash-rc` in a Codex session and scan the code: your phone shows that session and follows it. You can send messages, answer prompts
and press Stop there, and the terminal goes on as usual.

It is `$slash-rc` and not `/slash-rc`, because Codex refuses commands it doesn't know. A `$` in front of a name calls a skill.

## Install

You need Codex CLI 0.180 or later and Node 20 or later, on macOS or Linux.

```sh
~/.slash-rc/slash-rc install codex
```

If slash-rc isn't on this computer yet, get it first, and let that do it:

```sh
git clone https://github.com/30h3/slash-rc
node slash-rc/bin/slash-rc.mjs install codex
```

Keep that folder: slash-rc runs from there, and `git pull` in it is how you update. Type `$slash-rc` once after that.

Start Codex again. It asks once: **Hooks need review. 1 hook is new or changed. Hooks can run outside the sandbox after you trust them.**

- **Review hooks**, then Enter on `UserPromptSubmit` shows what it is. `t` trusts it, and Escape twice leaves.
- **Trust all and continue** does the same without a look.
- **Continue without trusting** leaves slash-rc off. `/hooks` brings you back to the list.

This puts an entry into `~/.codex/hooks.json` and a skill into `~/.codex/skills/slash-rc`, next to what you have there. The entry starts
whichever version of slash-rc is on the computer, so updates don't ask again.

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

**While Codex works**, the line waits for its next step, like every message. Codex goes on, and its model is told that the line was for
another program. `$slash-rc confirm` ends the turn instead, so that the model doesn't get the number.

**Deny** ends the turn, and Codex waits for your next message, as after No in the terminal. There, Codex goes on after a No to a call of
an MCP server or to permissions; Deny on the phone ends the turn then too. If a subagent asked, only that one ends. Codex doesn't tell
the main one, which may wait for it for a while, usually half a minute.

**Done** means that its subagents are done too. Until then the phone shows the session at work, though the terminal takes your next line.
After Stop or Escape nobody waits for them: they go on, and what they ask still comes to the phone.

**When you quit Codex**, it keeps the session open in the background, and so does slash-rc: the phone says that the terminal was closed
and can still use it. `codex resume` brings it back to a terminal. *Stop sharing* on the phone or `$slash-rc off` ends it.

## What works

The conversation so far and what comes, commands with their output, changes to files, calls of MCP servers. Messages from the phone, also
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

## Who can turn it on

You, by typing it. What Codex's model writes or reads, a message from a phone, a subagent and `codex queue` can't, and neither can a
command in Codex's shell. slash-rc looks into `~/.codex/history.jsonl`, where Codex's terminals keep what you sent from them, and nothing
else writes. If you have Codex keep none (`history.persistence`), any key that you pressed there in the last ten seconds has to do, and
a script that runs `codex queue` right after it gets through.

One thing always can: a command that you let out of Codex's sandbox runs as you, and could open a terminal of its own and type there.

## How it works

`hook.sh` looks at each line you send and ends at once if it isn't for slash-rc: about 3 ms, without Node. For `$slash-rc` it starts a
small process that joins the session as a second client of [Codex's app-server](https://learn.chatgpt.com/docs/app-server) and stays until
sharing ends. Before that nothing runs and nothing is connected.

Parts of that server are marked experimental, and which terminal you typed in is worked out from the list of processes. If a version of
Codex changes them, `$slash-rc` says that it doesn't know its way around it, and nothing is shared.

While a session is shared, Codex adds `slash_rc` and its version to the name it gives itself towards the model's provider, as it does for
every program that connects to it.

## Tried with

Codex CLI 0.180.0 on macOS, in its own terminal, with a scripted model and with the phone app's own code for a phone. Not tried: Linux, a
real model, slash-rc Cloud, Codex in an editor or in the ChatGPT app. Permission for access to a single host comes from Codex's source and
has only been tested without it.

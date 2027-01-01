# slash-rc in OpenClaw

Type `/slash-rc` in OpenClaw's terminal or dashboard, scan the code, and that session is on your phone: the conversation as it goes on, permission prompts with Allow and Deny, questions, messages to the session, and Stop. Nothing of OpenClaw's other sessions gets there.

It needs OpenClaw 2026.12.21 and Node 20, or later, and on Linux the commands `ps` (`procps`) and `ss` (`iproute2`), which small systems leave out. Tried with OpenClaw 2026.12.21 on macOS, with a scripted model. It hasn't met a real model, a real chat app or Linux yet.

OpenClaw has [apps](https://docs.openclaw.ai/platforms/ios) of its own for phones, which show all of its sessions. If OpenClaw is all you want on your phone, they can do more. This one is for the session you are in. It is in the same app as your other tools, and OpenClaw's gateway doesn't have to be reachable from outside this computer for it.

## Install

```sh
openclaw plugins install git:github.com/30h3/slash-rc@v0.6.1
```

OpenClaw asks two things, and wants a `y` for each: whether to take a plugin that isn't from ClawHub, its store, and whether to accept what it may do. "Prompt injection: allowed" is what it says there about every plugin. This one puts nothing into a prompt. If OpenClaw's gateway is running, it has the command at once.

This is a copy, and it stays on that tag: OpenClaw fetches it again every time its gateway starts, and asks nobody. A tag of slash-rc's never moves once it is published. If you'd rather not rely on that, put the id of the commit in place of the tag. For a newer version, type the same line with [its tag](https://github.com/30h3/slash-rc/tags); OpenClaw then asks the same two things again, and what is shared stays shared: slash-rc goes on from the new copy by itself within two minutes. Don't leave the tag out, or OpenClaw takes whatever is newest at each of those starts.

If slash-rc is on this computer already, for example in Claude Code, `~/.slash-rc/slash-rc install openclaw` gives OpenClaw a link to that instead of a copy. OpenClaw asks the same two things.

To take the copy out, type `openclaw plugins uninstall slash-rc`; slash-rc's own process ends by itself some minutes later, or goes on with the copy of another tool, if there is one. `~/.slash-rc/slash-rc uninstall openclaw` takes the link out. Both end what is shared. OpenClaw keeps a line in `~/.openclaw/openclaw.json` that says the plugin is off, as it does for every plugin. And when it writes that file, it leaves out your comments: the file with them is `openclaw.json.bak`.

## Use

Open a session with `openclaw tui` or in the dashboard, on the computer that the gateway runs on. Send a first message, because that is when OpenClaw begins a session. Then:

| Type | What it does |
|---|---|
| `/slash-rc` | shares this session, and shows a code while no phone is paired. In the dashboard, Enter twice: the first one only completes the word |
| `/slash-rc pair` | shows a code for one more phone |
| `/slash-rc status` | says whether it is on, and which phones are paired |
| `/slash-rc off` | ends it for this session |
| `/slash-rc cloud`, or a chat app's name, as in `/slash-rc slack` | the same through slash-rc Cloud, or in a chat app that is set up. `/slash-rc confirm <number>` lets you in there |

The model never gets the answer. It does read that you typed `/slash-rc`, with your next message: OpenClaw does that with every command.

While OpenClaw is working, the answer is a box in the terminal that goes away at the end of the turn, or a line in the dashboard. OpenClaw can't draw the code there, so the answer names a page that has it.

## What to know

- **OpenClaw doesn't ask, unless you tell it to.** Out of the box it runs every command, and a phone can only decide what OpenClaw asks. `openclaw config set tools.exec.mode ask` makes it ask about commands. About files it never asks by itself, but a plugin can make it, and the phone gets those prompts too. Such a plugin can also change what the model asked for, and OpenClaw doesn't say so. The phone shows the model's words then, and tells you that.
- **While a shared session works, OpenClaw waits for an answer.** With only a terminal open, it refuses a command at once instead of asking. Now it waits, for half an hour. A question waits for 15 minutes, and a plugin's prompt for 2. The phone counts down. If nobody answers in time, the command doesn't run, unless you have set `askFallback` in OpenClaw's approvals to `full`, or to `allowlist` for what is on that list. slash-rc doesn't change that setting.
- **Meanwhile it waits in your other sessions, too:** OpenClaw makes no difference between them there. If a command waits in one of them, that terminal gets a line that says so, and your phone gets nothing of it. A scheduled job, or a chat app that OpenClaw can't ask in, has nobody to tell: a command that needs a permission stands still there for up to half an hour, where OpenClaw would have refused it at once.
- **A command that waits doesn't show in OpenClaw's terminal,** so slash-rc puts a line there: all that is asked, and how to answer it, `/approve <id> allow-once` or `deny`. The model doesn't get that line. After a subagent's report, for example, the terminal shows all of these lines once more at the end, answered or not. The time in front tells you which one is new.
- **There is no "Always allow".** OpenClaw writes that into a file, so it stays at the computer.
- **Deny ends the turn,** and OpenClaw waits for your next message. The model isn't asked again before that, and then reads that the call was interrupted. If a subagent asked, only that one ends, and the main one hears of it and goes on. OpenClaw's own Deny only refuses, and the model can try something else.
- **Stop does what Esc does.** It ends the turn with the command that is running, and the subagents that this turn sent for. Subagents of an earlier turn go on: the phone says so, what they ask stays open, and what they report starts a new turn. A service that the model started in the background goes on, too. `/stop` in the terminal ends all of it, and OpenClaw then also drops messages that were waiting. The phone says which of its own never got there.
- **"Done" means that the subagents are done, too.** The phone says "Working" until the last one has reported.
- **A message while OpenClaw is working** joins the turn, as one from the terminal does. If a command is running, OpenClaw moves it to the background, and its end starts one more turn.
- **Pictures from the phone** go along with a message as if you had added them in the dashboard, also into a turn that runs, and OpenClaw keeps a copy, in `~/.openclaw/media`. If your model can't see, OpenClaw has another one describe them, if you have set one up for that, or else tells it that there was a picture. If they are too large for OpenClaw, or uploads are turned off (`gateway.uploads.enabled`), the model gets their paths instead and opens them with a tool of its own, and OpenClaw doesn't ask you about that. So it is with the answer to a question, too, which takes only words. A model that OpenClaw keeps to its workspace, as with `tools.fs.workspaceOnly`, can't open them there.
- **What its model thinks** between two steps is on the phone too, once you type `/reasoning on` in OpenClaw, which hides it out of the box. The phone then gets all of it, also from before, within ten seconds. `openclaw config set agents.defaults.reasoningDefault on` does that for every session that has no `/reasoning` of its own; by OpenClaw's documentation, its chat apps then get thoughts, too. With `/reasoning stream` the phone has only those of the turn that is going on, as OpenClaw's dashboard does. Ctrl+T in the terminal is about that window alone. Thoughts that come encrypted stay hidden, and OpenClaw keeps none of a reply that you stop or that breaks off.
- **When the model doesn't answer,** OpenClaw goes on trying for about a minute and a half. The phone says so once, and says why it stopped if it gives up.
- **The session is shared, not the terminal.** OpenClaw's gateway keeps it. Close the terminal and the session goes on, with a note on the phone. With `/new` you leave it: what comes then isn't shared until you type `/slash-rc` again.
- **When you rewind the conversation** in the dashboard, or go to another version of it, the phone follows. OpenClaw tells nobody, so slash-rc looks every ten seconds. A message that a phone sent to what was there before isn't passed on, and the phone says so.
- **It ends** with `/slash-rc off`, from the phone, with `/reset`, when you rewind to before the first message, when the session is deleted, when the gateway is gone for two minutes, when the plugin is taken out, and a day after the last thing happened in a session that nobody has open at the computer. Archiving a session doesn't end it.

## What doesn't work

- Chat apps, OpenClaw's own apps, and a dashboard on another computer: `/slash-rc` is refused there. Chat apps list it in their menu all the same, as `/slash_rc`, and it answers "This command requires gateway scope: operator.admin".
- `openclaw chat`, which works without the gateway. `/slash-rc` is no command there: it goes to the model, like any message.
- A gateway with TLS (`gateway.tls`), or one that leaves signing in to a proxy. `/slash-rc` says so.
- OpenClaw's commands, such as `/model`: what a phone sends is always a message to the model.
- Questions that want a page opened, a file, or a secret for OpenClaw's store. The phone gets a note, and they stay open at the computer.
- While a plugin's prompt is open in OpenClaw's terminal, that has the keyboard, and Enter picks Deny. Answer it first, then type `/slash-rc`.
- In OpenClaw's one session for everything (`session.scope: "global"`), OpenClaw's own questions fail, with slash-rc and without it. The rest works.

## Who can turn it on

You, by typing it at the computer. What the model writes or reads, a message from a phone or a chat app, a subagent, and `openclaw agent --message` can't, and neither can `slash-rc` in a shell of the model's. OpenClaw marks its shells with `OPENCLAW_SHELL`, and a terminal of its own that was started in one has that mark, in the background too. A terminal of which slash-rc can't see how it was started is refused as well.

One thing can: a command that OpenClaw runs, runs as you. It can type into your terminal, or start another one without that mark: in a `tmux` that you have open, two ordinary commands do. A program can also say that it is the dashboard, and many browsers don't show how they were started, so slash-rc can't tell. The same goes for OpenClaw's browser tool, if you let it use your own Chrome. And out of the box, OpenClaw runs every command without asking.

## What it costs

Nothing, as long as nobody types `/slash-rc`: the plugin adds one command, runs nothing and connects to nothing. The model's request is the same with it and without it, byte for byte. A session that is shared has one process of its own, until that ends.

## How it is made

`plugin/` is what OpenClaw's gateway loads. When a person types the command, it says where that was, and starts `slash-rc adapter openclaw`. That process (`main.mjs`) looks at which program the command was typed in, and refuses if it isn't a person's. Then it is one more client of the gateway, beside the terminal and the dashboard, with the gateway's own token, which it gets on its standard input. `gateway.mjs` is the connection, `session.mjs` follows one session, and `records.mjs` puts what OpenClaw says into the words of [docs/harness.md](../../docs/harness.md).

OpenClaw calls everything that plugins use experimental. The gateway's protocol is documented. These things aren't:

- Which connection a command came over, and where that comes from. Without it, `/slash-rc` says that this version works differently, and shares nothing.
- An answer that is only shown and not kept, for a command that is typed while a turn runs. In 2026.12.21 a turn breaks off if anything is added to the conversation meanwhile, and OpenClaw's own `/status` does that too.
- OpenClaw draws the code itself, as it does for its own pairing. Without that, the answer still names the page.
- A message that counts as words even if it begins with `/`.
- What the model thinks, as it comes. Without it, the phone has a thought only when the reply after it is done.
- The name of a picture in OpenClaw's history, which is how the phone knows its own again. Without it, the phone shows the words alone.

One thing on macOS isn't documented either: how to see what OpenClaw's terminal was started with. `ps` doesn't show it, so slash-rc asks the system by way of the perl that comes with macOS. Without that, `/slash-rc` still works in the dashboard.

On Linux, OpenClaw's service seems to end slash-rc's process too when it is restarted. Then type `/slash-rc` again.

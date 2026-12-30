# slash-rc in Hermes Agent

Type `/slash-rc` in Hermes' terminal, scan the code, and that session is on your phone: the conversation as it goes on, permission prompts with Allow and Deny, questions, messages to the session, and Stop. Nothing of your other sessions gets there.

It needs Hermes Agent 1.1 and Node 20, or later. Tried with Hermes 1.1.1 on macOS, in its ordinary terminal and in `hermes --tui`, with a scripted model. It hasn't met a real model or Linux yet, and Windows isn't supported.

Hermes has an [app](https://hermesagent.com/docs/user-guide/mobile) of its own for phones, which shows all of its sessions. If Hermes is all you want on your phone, that can do more. This one is for the session you are in. It is in the same app as your other tools, and needs neither a tunnel to your computer nor an account.

## Install

```sh
~/.slash-rc/slash-rc install hermes
```

If slash-rc isn't on this computer yet, get it first, and let that do it:

```sh
git clone https://github.com/30h3/slash-rc
node slash-rc/bin/slash-rc.mjs install hermes
```

Keep that folder: slash-rc runs from there, and `git pull` in it is how you update. If Hermes has to load its part of it again after that, `/slash-rc` says so, and how.

It asks nothing. It puts a folder with two links into `~/.hermes/plugins/slash-rc`, and has Hermes turn that on with `hermes plugins enable slash-rc`. The first time, Hermes gets what its plugins need from the internet, which can take a minute. If Hermes is open already, it has the command at once.

There is no `hermes plugins install` for it: Hermes looks through all of a repository first, and advises against this one because of files that aren't for Hermes.

`~/.slash-rc/slash-rc uninstall hermes` ends what is shared, and takes the folder and its entry in Hermes' settings out again. The rest of your settings stays as it is, comments included.

## Use

| Type | What it does |
|---|---|
| `/slash-rc` | shares this session, and shows a code while no phone is paired |
| `/slash-rc pair` | shows a code for one more phone |
| `/slash-rc status` | says whether it is on, and which phones are paired |
| `/slash-rc off` | ends it for this session |
| `/slash-rc cloud`, or a chat app's name, as in `/slash-rc slack` | the same through slash-rc Cloud, or in a chat app that is set up. `/slash-rc confirm <number>` lets you in there, and `/slash-rc confirm <number> guest` somebody else's phone |

You can type it while Hermes is working, too, but in `hermes --tui` not before it says `ready`: what you type before that is lost, like any command there. The model gets neither the command nor the answer. Where a window is too low for the code, the answer names a page that has it.

## What to know

- **`hermes --tui` goes better with a phone.** What you answer on the phone is gone from its screen at once. Hermes' ordinary terminal keeps a request that you allowed or denied there, and takes what you type next for the answer. So **press Enter before you type anything else.** The phone's answer counts, whatever the terminal says then. If it shows another request after that, answer it as usual: it may still be open.
- **A message from the phone that begins a turn** changes two more things in the ordinary terminal: what Hermes asks in that turn shows only on the phone, and `/undo` and `/retry` fail from then on. `hermes --tui` does both better, too. `hermes config set display.interface tui` makes it the usual one.
- **Hermes doesn't wait for long.** After 5 minutes without a permission, or 90 seconds without an answer, it goes on without: a command that nobody has allowed by then doesn't run. The phone shows how long is left, and says so when the time is over. To have an hour for both: `hermes config set approvals.timeout 3600` and `hermes config set agent.clarify_timeout 3600`.
- **What it asks about** is up to Hermes: commands that look dangerous to it, files that tell it what to do, such as `AGENTS.md`, your shell's startup files, and what you put under `approvals.tools`. The phone shows the whole call, also where Hermes' own prompt has only a part of it, and says if a link leads somewhere else or a file is replaced. If that changes before your Allow arrives, it doesn't count, and you get the request again. If a script asks for something in the middle, the script is on the card, too.
- **Deny ends the turn,** and Hermes waits for your next message. Nothing else runs in between. Deny at the computer only refuses that one thing, and the model can try something else. If a subagent asked, only that one ends, and the main one hears that it was interrupted and goes on. When two want the same at the same time, Hermes asks once. Then Deny is for both, and Allow only for the first.
- **Stop does what Ctrl+C does.** It ends the turn with the command that is running, and all that was asked in it, also by subagents. The subagents go on, and what they report starts a new turn. If they are to stop, too, write that to Hermes.
- **"Done" means that the subagents are done, too,** and that the model has read what they report. The phone says "Working" until then.
- **"For this session" says what it covers,** and stays in Hermes' memory until the session is over. Where Hermes doesn't say that clearly, there is only Allow and Deny. There is no "Always allow": Hermes writes that into its settings, so it stays at the computer.
- **A message while Hermes is working** does what Enter does where you typed `/slash-rc`, and `/busy` changes that. In the ordinary terminal Hermes reads it at once: the reply it is writing ends there, and a command that runs goes on in the background. In `hermes --tui` it waits for the end of the turn. What goes into a turn that runs shows only on the phone; the terminal has what Hermes makes of it.
- **Pictures from the phone** go along with a message as if you had added them in the terminal, and Hermes keeps a copy with the conversation, in `~/.hermes/cache`. If your model can't see, Hermes has another one describe them. Into a turn that runs, and in the answer to a question, it takes only words: there the model gets the path of the picture, and opens it with a tool of its own. Hermes doesn't ask you about that.
- **What its model thinks** between two steps is on the phone too, if Hermes has it in words: some of it comes encrypted. `/reasoning hide` turns that off for both, and in `hermes --tui` so does `/verbose details thinking hidden`, from the next reply on. With `display.streaming: false` the ordinary terminal still shows thoughts, but the phone gets none. When Hermes' gateway has been started again, as by an update, the ordinary terminal asks for it only with the next message that you type there, so until then the phone has none.
- **The session is shared, not the terminal.** Hermes' gateway keeps it. Close the terminal and the session goes on, with a note on the phone. With `/new` you leave it: what comes then isn't shared until you type `/slash-rc` again.
- **It ends** with `/slash-rc off`, from the phone, when the session is deleted, when slash-rc is turned off in Hermes or an update changes its part there, when the gateway is gone for a minute, and a day after the last thing happened in a session that nobody has open. The phone says why; the terminal says nothing by itself. `/slash-rc` shares the session again.

## What doesn't work

- Telegram and the other chat apps that Hermes itself listens to, `hermes chat -q`, and a `/loop` with a command in it: `/slash-rc` is refused there.
- Hermes' commands, such as `/model`: what a phone sends is always a message to the model.
- Passwords, logins and codes: the phone says what it is about, and that only the computer can answer it. There is Stop, but no Deny: a command that wants the `sudo` password has been allowed by then, and Hermes starts it without one, too. Stop ends it a moment later, and what needs no password can have run by then. Hermes waits 2 minutes for the password, in its ordinary terminal 45 seconds.
- What can't be shown for certain, such as two long files that begin alike and are to be written at once, or two scripts. The phone says so and can only deny it: you allow it at the computer.
- Either of these in the ordinary terminal, if a message from the phone began the turn: it shows neither. The phone says that, too. What is left is Deny or Stop, or Hermes goes on without after a few minutes.
- What Hermes does by itself, such as reading a report, or a subagent that is still at work when the turn is over: if that needs a permission, Hermes refuses it and asks nobody.
- While a program that an AI tool started is connected to Hermes, `/slash-rc` is refused, and names it. Hermes doesn't tell who typed a command, so every program that is connected has to be a person's.
- The same goes for a program of which slash-rc can't see that: one on another computer, another user's, and on a Mac one of Apple's own, such as Safari when it has Hermes' web app open. macOS doesn't say how those were started.
- With `plugins.isolation: host`, plugins can't see who is connected. So `/slash-rc` is always refused, apart from `off` and `status`.

## Who can turn it on

You, by typing it at the computer. What the model writes or reads, a message from a phone, a subagent, and a Hermes that the model starts can't, and neither can `slash-rc` in a shell of the model's, where Hermes sets `HERMES_TURN_LINEAGE`. Nor can a program that sends the command and hangs up: the plugin notes who is connected before it does anything else, and if one of them is gone when slash-rc looks, `/slash-rc` is refused. That was tried 100 times, with 0 to 20 ms between the two.

One thing can: a command that Hermes runs, runs as you. A program that is made for it could type into your terminal, or start another Hermes that has neither that mark nor Hermes above it.

Turning it off, and asking whether it is on, is for everybody.

## What it costs

Nothing, as long as nobody types `/slash-rc`: the plugin adds one command, runs nothing and connects to nothing. It only remembers the last hundred things about permissions that Hermes told it. The model's request is the same with it and without it, character for character. A session that is shared has one process of its own, until that ends, and keeps Hermes' gateway running for as long.

## How it is made

`plugin/` is what Hermes' gateway loads. When a person types the command, it notes who is connected, starts `slash-rc adapter hermes`, and shows what that says. That process (`main.mjs`) is one more client of the gateway, beside the terminal. Before it shares anything, it looks at the others, and at how the command came (`clients.mjs`). `gateway.mjs` is the connection, `session.mjs` follows one session, and `records.mjs` puts what Hermes says into the words of [docs/harness.md](../../docs/harness.md). Which call a permission is for, who asks and how it ended, Hermes tells only plugins, so the plugin passes that on.

Hermes documents its [gateway](https://hermesagent.com/docs/developer-guide/gateway-internals) and what plugins can use, and calls the latter a beta. These things aren't documented, or only by name:

- Which calls a conversation still waits for (`session.export`). Without it, what subagents ask, and what you put under `approvals.tools`, can only be allowed at the computer.
- Adding a picture (`image.attach_bytes`), and that it belongs to the message that names it (`runtime.describe`). Without the second, the phone offers no pictures.
- Letting a message that waits into the turn that runs (`prompt.steer_queued`). Without it, one that Hermes can't read at once waits for the end of the turn.
- What the model thinks (`reasoning.delta`), and whether Hermes shows it (`config.get` with `show_reasoning`, and with `full`). Without the second, the phone gets none of it.
- Where a `cd` has led. Without it, a card names the folder that the session began in.
- `HERMES_TURN_LINEAGE`. Without it, `AI_AGENT` is left, which is documented, and is in the model's commands, but not in its scripts.
- Who is connected (`tui_gateway.server._live_transports`). Whoever sent a command is in that list until it is done, hung up or not. Without it, the gateway's own sockets have to do, and somebody who hangs up within a few milliseconds isn't noticed.
- Who has the session open, once Hermes has loaded its plugins again, because one was turned on or off (`hermes_cli.plugin_session.session_viewers`). Without it, the phone doesn't hear any more that the terminal was closed.
- Whether one of those sent the command (`hermes_cli.plugin_choices.asker_bound`). Without it, `/slash-rc` in a message is told by what the session works on, whatever name the command has there.

Which program is at the other end of a connection, and what started it, comes from the system: with `lsof` and `ps` on macOS, from `/proc` on Linux. If that can't be told of one of them, `/slash-rc` is refused, and says so.

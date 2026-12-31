# slash-rc in Antigravity CLI

Type `/slash-rc` in the Antigravity CLI (`agy`), scan the code, and go on from your phone: the conversation, permission prompts with Allow and Deny, questions, messages to the session, and Stop. Esc at the computer takes the session back.

It needs agy 1.5.30 and Node 20, or later, and on Linux the `ps` command (`procps`), which small systems leave out. Tried with agy 1.6.4 on macOS, and what happens to a prompt without an answer with 1.6.6, with an invented API key and a scripted model. It hasn't met a real model or a Google account yet. slash-rc isn't made by or affiliated with Google.

agy has [`/remote-control`](https://antigravity.google/docs/remote-control) of its own, through Google's servers. If your Google account can use it and agy is all you want on your phone, it is the better choice: there the terminal and the phone work at the same time. This one works with an API key, on your own network without a Google account, and in the same app as your other tools.

## Install

```sh
git clone https://github.com/30h3/slash-rc
node slash-rc/bin/slash-rc.mjs install antigravity
```

Keep that folder: slash-rc runs from there, and `git pull` in it is how you update. After that, start agy again, or type `/slash-rc off` and then `/slash-rc`: a session that is shared already goes on with the version from before. If this computer has slash-rc already, `~/.slash-rc/slash-rc install antigravity` is enough.

This puts two links into agy's folders for your own plugins and skills: `~/.gemini/config/plugins/slash-rc` has the hooks, and `~/.gemini/config/skills/slash-rc` is the command. Your settings, hooks and permissions stay as they are, and agy doesn't ask you about it. An agy that is open has to be started again. `uninstall antigravity` takes both links away and ends what is shared. While agy is at work in a shared session, or a refusal holds, it changes nothing and says so. It only knows that while slash-rc runs: if slash-rc has ended, close agy first. Don't delete the links by hand then: without them agy goes on, and in `always-proceed` it does what the phone was asked about.

## Use

| Type | What it does |
|---|---|
| `/slash-rc` | hands this session to your phone, and shows a code while no phone is paired |
| Esc | takes it back. The phone goes on following |
| any other key, while the phone is asked something | brings that prompt to the terminal |
| `/slash-rc pair` | shows a code for one more phone |
| `/slash-rc status` | says whether it is on, and which phones are paired |
| `/slash-rc off` | ends it for this session |
| `/slash-rc cloud`, or a chat app's name, as in `/slash-rc slack` | the same through slash-rc Cloud, or in a chat app that is set up. `/slash-rc confirm <number>` lets you in there |

agy shows you the answer, and doesn't ask the model.

## One place at a time

Nothing can reach into agy from outside. But it has hooks: at each step it runs a program, and waits for what that says. So a session is either on your phone or at your computer.

- **On the phone:** prompts and questions come to the phone, and at the end of a turn agy waits for your next message. What you type in the terminal meanwhile isn't sent: press Esc, and it is back in the input line.
- **A prompt that is open on the phone** doesn't show in the terminal, which says "Running" instead. Whoever is there comes first: press a key, such as an arrow, and a few seconds later agy asks there, if it can (see below), and the phone can't answer this one any more. The next prompt goes to the phone again. Esc ends the turn, as it always does.
- **At the computer:** everything is as it is without slash-rc, and the phone follows. A message from the phone gets in while agy is working. When agy waits at its prompt, nothing can start it: the phone says that Antigravity didn't take the message.

**What the phone was asked isn't done without a yes.** If nobody answers for an hour, if a key brings it back, if slash-rc is turned off, or if it is gone or hangs for about 20 seconds, agy asks in the terminal, in `accept-edits` too. By its changelog that goes for `auto` as well, which hasn't been tried. When agy's tool permission is `always-proceed`, or it was started with `--dangerously-skip-permissions` or `--settings`, nothing makes it ask. The same goes if somebody has typed `/config` or `/settings` since agy was started, in this one or in another, and `settings.json` was written since: then nobody can tell which mode it is in, until it is started again. Trusting a folder and saving an "always allow" change nothing about that. There the step is refused, also after a key at the computer, and so is everything that the phone would be asked about, for its subagents too, until you write the next prompt or allow it on the phone. One thing can't be seen: a `settings.json` that an editor or another program has set to `always-proceed` and back again while agy was running, if agy saved an "always allow" in between. The one thing that goes without a yes is a look at a picture that you have just sent.

**What the phone wasn't asked follows agy's own rules,** and by these agy does much without asking in `accept-edits`, `auto` and `always-proceed`. That is everything while the computer has the session, after the end of the sharing, and while slash-rc is gone.

## What to know

- **Your phone is asked more often than the terminal would ask.** Hooks aren't told which mode agy is in, or what you have allowed in its settings. So the phone gets everything that agy's documentation lists as "Ask": each command and workflow, changes to files, files outside the project, MCP servers, and pages on the web. The difference is largest in `accept-edits` and in `auto`, which is the default on personal accounts.
- **What its model thinks** between two steps is on the phone too, where it thought it. agy folds it up, and Ctrl+O opens it there. Its settings `showThinking` and `verbosity` are only about that, so the phone shows it either way.
- **Pictures from the phone** reach the model as lines with their paths, behind your words, because a hook takes only words. It opens them with agy's `read_file` and sees them, and agy keeps a copy with the conversation, in `~/.gemini/antigravity-cli/brain`. Neither the phone nor the terminal asks about that while the phone has the session: you have just sent them. For any other file, and for a command that reads one of these, the phone is asked as always. At the computer agy asks about them itself, as about every file outside the project.
- **Pictures at the computer:** the phone sees those that the model opens, those that a tool of an MCP server returns, and those that you paste in the terminal. One that the model makes itself should be there too, but that needs an account and hasn't been tried.
- **Artifacts,** which are files that the model makes for you, are on the phone as files, each new version with its summary. A plan that waits for your yes is part of the conversation instead. When an artifact was edited several times before you typed `/slash-rc`, the phone has the last of these versions, and for the others only the step.
- **A prompt for a file** says where its path leads, as agy's own does: outside the project, or through a link. It also says when that can't be told. If a link is changed while your phone is asked, an Allow doesn't count for the new place: agy asks in the terminal, if it can. agy says "Create file" even if there is one already. The phone says that it would be replaced. And agy's edits replace every match in the file. The phone says how many there are, if it is more than one.
- **A workflow** (`/run-workflow`) is a program that runs outside agy's sandbox. The phone shows all of its text, and just that runs, even if it came from a file that has changed since. What it is given isn't checked against a `workflow.json` beside that file then.
- **"Allow for this session"** is for exactly that command, or for all changes to files in the project, or for that tool of an MCP server. A file belongs to the project if its path really leads there. It is only kept in memory, and ends with the sharing.
- **Your own rules count.** What agy's settings deny stays denied, whatever the phone says. Where they say "Ask", and for files that agy guards, the prompt opens in the terminal even after an Allow. The phone gets a note when nothing comes of one. So it is with the pictures from the phone, if one of your rules is about their folder, `~/.slash-rc/pictures`.
- **Deny ends the turn,** as No does in the terminal. The model isn't asked again, nothing else that it wanted in the same reply is done, and agy waits for what you write next, or goes on with a message that was waiting. When a subagent asked, only the subagent ends. The main conversation hears that you denied it, and goes on. A prompt that already opened in the terminal stays there until somebody answers it.
- **Stop acts before the next step.** A hook can't cut short a reply or a command that is running. That comes to its end first, and the phone says so. Subagents work on, as after Esc, and what they report goes in with your next message. A message that was still waiting isn't sent: the phone says that Antigravity didn't take it, and you can send it again.
- **"Done" means that subagents and workflows are done, too,** and the commands that they wait for. The phone says "Working" until then. What the main conversation itself left in the background, such as a server, doesn't count. If somebody ends a subagent in agy's own list, the phone only hears of it with your next message.
- **Questions are answered in a roundabout way.** A hook can only refuse one, so it does, with your answer as the reason. How well real models take that hasn't been tried. A plan is part of the conversation: answer it with a message.
- **Esc before the first word** of a reply is something agy tells nobody. The phone says "Working" until something new is typed.
- **After `/clear`** the earlier conversation is still shared. Turn it off from the phone.
- **agy writes down what it shows you,** the pairing code too, in its log of the conversation on this computer. The code works once, and only for some minutes.

It ends with `/slash-rc off`, from the phone, and when agy ends.

## What doesn't work

- The Antigravity App, the IDE extensions, and Agent View, which all have a server between you and the session. `/slash-rc` needs a terminal that runs agy by itself, and is made to say so elsewhere. That hasn't been tried.
- Windows, where agy runs hooks in another way.

Not tried: `auto` mode, and `/swarm`, `/boost` and `/teamwork`, which set many agents to work at once.

## Who can turn it on

You, by typing it in a terminal. What the model writes or reads, a message from a phone, a subagent and an agy that the model starts can't, and neither can `/slash-rc` in a shell of the model's. One thing can: a command that you allow runs as you, so a program that is made for it could pretend to be a person.

## What it costs

As long as nobody types `/slash-rc`, agy runs a few lines of shell at each step, which find nothing to do: 2 to 4 milliseconds each time, and 9 for a prompt that takes no other step. The model gets nothing. In a session that is shared, it is about 80 milliseconds each time.

## How it is made

`plugin/` and `skill/` are what agy reads. `hook.sh` decides in the shell whether there is anything to do, and only then runs `main.mjs`. A person's `/slash-rc` starts a process beside agy, which stays for as long as the session is shared, and the hooks ask that one. `session.mjs` follows the session, and `records.mjs` puts agy's transcript into the words of [docs/harness.md](../../docs/harness.md).

All of this goes through what Google documents for others to use: hooks, skills, the plugins folder, and the transcript whose path every hook is given. It leaves `agy server`, your sign-in and agy itself alone. In agy's own folder it only reads: the tool permission in `settings.json`, agy's log and `history.jsonl`, to know whether agy asks when it is told to. Three things aren't documented:

- What agy's log says about the tool permission when agy starts, and what a line of `history.jsonl` looks like, where agy keeps what was typed. If that changes, a prompt that comes back from the phone is refused whenever `settings.json` is newer than agy.
- What a line of the transcript looks like. If that changes, the phone shows less, or `/slash-rc` goes to the model, which then says that the hooks aren't running.
- `ANTIGRAVITY_AGENT`, a variable in the shells that agy starts for its model. It is one of three ways to tell those from a person's; the others are the terminal and the processes above it.

# slash-rc in Antigravity CLI

Type `/slash-rc` in the Antigravity CLI (`agy`), scan the code, and go on from your phone: the conversation, permission prompts with Allow and Deny, questions, messages to the session, and Stop. The terminal and the phone work at the same time.

It needs agy 1.5.30 and Node 20, or later, and on Linux the `ps` command (`procps`), which small systems leave out. Tried with agy 1.6.4 and 1.6.6 on macOS, with an invented API key and a scripted model. It hasn't met a real model or a Google account yet. slash-rc isn't made by or affiliated with Google.

agy has [`/remote-control`](https://antigravity.google/docs/remote-control) of its own, through Google's servers. If your Google account can use it and agy is all you want on your phone, it is the better choice: there a prompt shows in both places at once. This one works with an API key, on your own network without a Google account, and in the same app as your other tools.

## Install

```sh
git clone https://github.com/30h3/slash-rc
node slash-rc/bin/slash-rc.mjs install antigravity
```

Keep that folder: slash-rc runs from there, and `git pull` in it is how you update. After that, start agy again: type `/exit`, then the command that agy prints, `agy --conversation=…`, in the same folder, and `/slash-rc` there. The conversation goes on where it was. `/slash-rc off` and then `/slash-rc` is enough only if agy was started with slash-rc 0.6.0 or later: agy reads the text of `/slash-rc` when it starts and keeps it, and up to 0.5 that text told the model not to run anything. If this computer has slash-rc already, `~/.slash-rc/slash-rc install antigravity` is enough.

This puts two links into agy's folders for your own plugins and skills: `~/.gemini/config/plugins/slash-rc` has the hooks, and `~/.gemini/config/skills/slash-rc` is the command. Your settings, hooks and permissions stay as they are, and agy doesn't ask you about it. An agy that is open has to be started again. `uninstall antigravity` takes both links away and ends what is shared. While agy is at work in a shared session, or a refusal holds, it changes nothing and says so. The same goes if slash-rc has ended or doesn't answer while agy is still open there, because then it can't tell: close agy, or type `~/.slash-rc/slash-rc restart` and wait a few seconds. Don't delete the links by hand then: without them agy goes on, and in `always-proceed` it does what the phone was asked about.

## Use

| Type | What it does |
|---|---|
| `/slash-rc` | shares this session with your phone, and shows a code while no phone is paired. agy then asks whether it may run `bell.sh`: say yes |
| any key, while the phone is asked something | brings that prompt to the terminal, and the next ones open there |
| `/slash-rc pair` | shows a code for one more phone |
| `/slash-rc status` | says whether it is on, and which phones are paired |
| `/slash-rc off` | ends it for this session |
| `/slash-rc cloud`, or a chat app's name, as in `/slash-rc slack` | the same through slash-rc Cloud, or in a chat app that is set up. `/slash-rc confirm <number>` lets you in there |

agy shows you the answer. Its model is only asked after a `/slash-rc` that shares the session: it runs `bell.sh` then, which takes two short requests.

## The terminal and the phone at once

- **At agy's prompt,** you can type at any time, and a message from the phone starts a turn, about a second later. A line that you have half written stays where it is, and isn't sent.
- **While agy works,** a message from the phone goes in before its next step.
- **Prompts and questions** open where you last were. Within a minute after your last key at the terminal, and typing a prompt counts, they open there, but not before you have stopped typing for two seconds (nine on Linux). Once you have used the phone (sent a message, answered something, or tapped Stop), or after a minute without a key, they go to the phone. A key brings one from the phone to the terminal: the line below "Running" says so, and two seconds after the last key agy asks there. The phone can't answer that one any more. So the first answer counts, but one prompt is never open in both places. When slash-rc can't tell when you last pressed a key, or that the terminal shows this session, the phone is asked.
- **A prompt that is open in the terminal** has to be answered there: agy offers no way to bring it to the phone, even if you have walked away. From about two seconds after the step has gone to the terminal, the phone says "Running or asking there", until the step is done. It can't say which: agy may do the step without asking, as it does with most in `auto`, and tells slash-rc nothing about that. So there is no notification for it either. For a question it says "Asking at the computer", because agy always asks those.
- **Esc** ends the turn, as it always does. The phone can start the next one.

This works by a bell. Nothing outside can start a turn while agy waits at its prompt. But agy gives the commands of its model a program, `agentapi`, that sends a message to their own conversation, "useful for async notifications", as its help says. `bell.sh` runs in the background, waits for slash-rc, and sends one fixed line that way, which says that it is no message of yours. That wakes agy, and a hook brings what you wrote. What you wrote doesn't go by way of the bell, and the bell can't answer prompts.

agy asks you about `bell.sh` by its own rules, as about any command: slash-rc never says yes to that for you. "Always allow" is there as well, and then agy doesn't ask the next time. You see the bell below the input line for as long as it runs. After `/slash-rc off` it ends with the next thing that you type: agy tells its model whenever something in the background ends, and that would be a turn about nothing. If you type `/slash-rc` before that, it is used again, and nobody is asked.

**If the bell ends** while the session is shared (the model can end it, and agy doesn't ask you about that), prompts go where they went before. Only messages from the phone can't start a turn any more. The phone gets a note, and `/slash-rc` starts the bell again.

**With agy's sandbox on,** which it is unless you have turned it off (`enableTerminalSandbox` in its settings, or `--sandbox=false`), agy asks whether `bell.sh` may run outside the sandbox, and slash-rc says so first. Inside, it can't work: the sandbox normally lets a command neither read `~/.slash-rc` nor connect to anything on this computer, and `agentapi` has to connect to agy. Outside, it has your own rights, as any program that you start. It is a few lines of shell: [read them](bell.sh). Only the bell runs outside. agy asks each time that the bell starts there, even if you have allowed it for good, because slash-rc tells it to. Where nothing makes agy ask, as with the tool permission `always-proceed`, slash-rc doesn't start the bell outside the sandbox, and says so: no hook of ours decides that something leaves it. If you say no, the terminal and the phone both say that the sandbox keeps it from running.

**If you say no,** the session stays at the computer, and agy asks there by its own rules: the phone follows, and its messages get in only while agy is working. `/slash-rc` asks again.

**If the bell doesn't start,** nothing holds the terminal: you go on there as always, and prompts go where they went before. Only one thing is missing: a message from the phone can't start a turn. It goes in while agy works. While agy waits at its prompt, the phone says that Antigravity didn't take it. The terminal and the phone both say why, and what to do: agy's sandbox keeps `bell.sh` from running, agy was started before an update, its model hasn't run it, or it isn't running for another reason, for example because a rule of yours refuses it, or because an older agy has no `agentapi`. While agy still asks you about `bell.sh`, a message from the phone waits for ten seconds at most, and then comes back as well. If the bell is there later after all, both say so.

**What the phone was asked isn't done without a yes.** If nobody answers for an hour, if a key brings it back, if slash-rc is turned off, or if it is gone or hangs for about 20 seconds, agy asks in the terminal, in `accept-edits` too. By its changelog that goes for `auto` as well, which hasn't been tried. When agy's tool permission is `always-proceed`, or it was started with `--dangerously-skip-permissions` or `--settings`, nothing makes it ask. The same goes if somebody has typed `/config` or `/settings` since agy was started, in this one or in another, and `settings.json` was written since: then nobody can tell which mode it is in, until it is started again. Trusting a folder and saving an "always allow" change nothing about that. There the step is refused, also after a key at the computer. One thing can't be seen: a `settings.json` that an editor or another program has set to `always-proceed` and back again while agy was running, if agy saved an "always allow" in between. The one thing that goes without a yes is a look at a picture that you have just sent.

**What you have refused stays refused until you write again:** a prompt in the terminal, or a message from the phone. That goes for Deny and Stop on the phone, and for No and Esc at the computer to what the phone was asked. A key isn't enough, and neither is anything that agy begins by itself: it starts its model again whenever a command in the background, a subagent or a timer has something to report. In such a turn the model only hears what has ended: each step that it wants is refused, and the turn ends with its reply, which the terminal and the phone say. Until you write, nothing that the phone would be asked about is done without a yes, by subagents neither, and also if slash-rc is turned off or gone: the phone is asked, or agy in the terminal, and where agy can't be made to ask, the step is refused. A line that was already waiting in the terminal when you refused goes in, but it is no yes. Only one typed in the last 2 seconds before a No or Esc at the computer, while the phone was being asked, counts as one. `/slash-rc` isn't one either. If you denied something to a subagent, the main conversation goes on, under the same rule. What you have typed counts by agy's `history.jsonl`: a line counts if its time wasn't in there yet when you refused, whatever the clock says. The transcript doesn't count, because the model can write into it without asking. While a session is shared, slash-rc refuses the model's changes to that file and to what agy keeps in `.system_generated`. It can't take back a command that was already running when you refused: in `always-proceed`, agy starts those without asking you while you are at the computer, and such a command can do the same later, or write into that file.

**What the phone wasn't asked follows agy's own rules,** and by these agy does much without asking in `accept-edits`, `auto` and `always-proceed`. That is: what goes to the terminal because you are there, everything after the end of the sharing, and everything while slash-rc is gone.

## What to know

- **Your phone is asked more often than the terminal would ask.** Hooks aren't told which mode agy is in, or what you have allowed in its settings. So the phone gets everything that agy's documentation lists as "Ask": each command and workflow, changes to files, files outside the project, MCP servers, and pages on the web. The difference is largest in `accept-edits` and in `auto`, which is the default on personal accounts. What opens in the terminal at once, because you are there, agy asks only if it would without slash-rc. What the phone was asked first and a key brings there, it always asks.
- **What its model thinks** between two steps is on the phone too, where it thought it. agy folds it up, and Ctrl+O opens it there. Its settings `showThinking` and `verbosity` are only about that, so the phone shows it either way.
- **Pictures from the phone** reach the model as lines with their paths, behind your words, because a hook takes only words. It opens them with agy's `read_file` and sees them, and agy keeps a copy with the conversation, in `~/.gemini/antigravity-cli/brain`. Neither the phone nor the terminal asks about that while the session is shared: you have just sent them. For any other file, and for a command that reads one of these, the phone is asked as always. Where the computer has the session, agy asks about them itself, as about every file outside the project.
- **Pictures at the computer:** the phone sees those that the model opens, those that a tool of an MCP server returns, and those that you paste in the terminal. One that the model makes itself should be there too, but that needs an account and hasn't been tried.
- **Artifacts,** which are files that the model makes for you, are on the phone as files, each new version with its summary. A plan that waits for your yes is part of the conversation instead. When an artifact was edited several times before you typed `/slash-rc`, the phone has the last of these versions, and for the others only the step.
- **A prompt for a file** says where its path leads, as agy's own does: outside the project, or through a link. It also says when that can't be told. If a link is changed while your phone is asked, an Allow doesn't count for the new place: agy asks in the terminal. agy says "Create file" even if there is one already. The phone says that it would be replaced. And agy's edits replace every match in the file. The phone says how many there are, if it is more than one.
- **A workflow** (`/run-workflow`) is a program that runs outside agy's sandbox. The phone shows all of its text, and just that runs, even if it came from a file that has changed since. What it is given isn't checked against a `workflow.json` beside that file then.
- **"Allow for this session"** is for exactly that command, or for all changes to files in the project, or for that tool of an MCP server. A file belongs to the project if its path really leads there. It is only kept in memory, and ends with the sharing.
- **Your own rules count.** What agy's settings deny stays denied, whatever the phone says. Where they say "Ask", and for files that agy guards, the prompt opens in the terminal even after an Allow. The phone gets a note when nothing comes of one. So it is with the pictures from the phone, if one of your rules is about their folder, `~/.slash-rc/pictures`.
- **Deny ends the turn,** as No does in the terminal. The model isn't asked again until you write, except that it hears when something in the background has ended. Nothing else that it wanted in the same reply is done, and agy waits for what you write next, or goes on with a message that was waiting. When a subagent asked, only the subagent ends. The main conversation hears that you denied it, and goes on. A prompt that already opened in the terminal stays there until somebody answers it.
- **Stop acts before the next step.** A hook can't cut short a reply or a command that is running. That comes to its end first, and the phone says so. Subagents work on, as after Esc, and what they report is all that the model hears until you write. A message that was still waiting isn't sent: the phone says that Antigravity didn't take it, and you can send it again.
- **"Done" means that subagents and workflows are done, too,** and the commands that they wait for. The phone says "Working" until then. What the main conversation itself left in the background, such as a server, doesn't count. If somebody ends a subagent in agy's own list, the phone only hears of it with your next message.
- **Questions are answered in a roundabout way.** A hook can only refuse one, so it does, with your answer as the reason. How well real models take that hasn't been tried. A plan is part of the conversation: answer it with a message.
- **Esc before the first word** of a reply is something agy tells nobody. The phone says "Working" until something new is typed, or a message from the phone starts a turn: that takes ten seconds longer then. Without the bell, the message comes back instead.
- **After `/clear`,** or when you choose another conversation in the list of agents (alt+[), the earlier conversation is still shared, and works on behind the new one. Its prompts go to the phone, and a key doesn't bring them back, because the terminal shows another conversation. The same goes for `/resume` and `/fork`, until the shared session is in the terminal again. Turn it off from the phone.
- **agy writes down what it shows you,** the pairing code too, in its log of the conversation on this computer. The code works once, and only for some minutes.

It ends with `/slash-rc off`, from the phone, and when agy ends.

## What doesn't work

- The Antigravity App, the IDE extensions, and Agent View, which all have a server between you and the session. `/slash-rc` needs a terminal that runs agy by itself, and is made to say so elsewhere. That hasn't been tried.
- Windows, where agy runs hooks in another way.

Not tried: `auto` mode, and `/swarm`, `/boost` and `/teamwork`, which set many agents to work at once.

## Who can turn it on

You, by typing it in a terminal. What the model writes or reads, a message from a phone, a subagent and an agy that the model starts can't, and neither can `/slash-rc` in a shell of the model's. One thing can: a command that you allow runs as you, so a program that is made for it could pretend to be a person.

## What it costs

As long as nobody types `/slash-rc`, agy runs a few lines of shell at each step, which find nothing to do: 2 to 4 milliseconds each time, and 9 for a prompt that takes no other step. The model gets nothing. In a session that is shared, it is about 80 milliseconds each time, and the model gets one more line with each message that wakes it.

## How it is made

`plugin/` and `skill/` are what agy reads. `hook.sh` decides in the shell whether there is anything to do, and only then runs `main.mjs`. A person's `/slash-rc` starts a process beside agy, which stays for as long as the session is shared, and the hooks ask that one. `session.mjs` follows the session, `bell.sh` wakes agy, as above, by way of a named pipe in `~/.slash-rc/bells`, and `refusal.mjs` keeps what you have refused, and `records.mjs` puts agy's transcript into the words of [docs/harness.md](../../docs/harness.md).

All of this goes through what Google documents for others to use: hooks, skills, the plugins folder, and the transcript whose path every hook is given. It leaves `agy server`, your sign-in and agy itself alone. In agy's own folder it only reads: the tool permission in `settings.json`, agy's log and `history.jsonl`, to know whether agy asks when it is told to and when something was typed, and whether agy has the file of this session in `presence` open, to know whether the terminal shows it. Five things aren't documented there:

- `agentapi` in the CLI. Google's pages describe it for [sidecars](https://antigravity.google/docs/sidecars), which only the App has. In the CLI, agy puts it on the path of its model's commands, and `agentapi send-message --help` says that it is for messages to yourself, too. slash-rc uses just that, and not `--as-user`, which is only for sidecars. If it goes away, a phone can't start a turn any more.
- What agy's log says about the tool permission when agy starts, and what a line of `history.jsonl` looks like, where agy keeps what was typed. It also tells slash-rc whether a line was typed before or after a refusal. If that changes, a prompt that comes back from the phone is refused whenever `settings.json` is newer than agy, and what you type in the terminal doesn't lift a refusal any more: a message from the phone does, or a new start of agy, and both sides say so. The same happens if the log says `toolPermission=always-proceed` anywhere else, as in the name of a folder.
- The files in `presence`: agy 1.6.6 keeps the one open that belongs to the conversation in the terminal. If that changes, or an older agy has none, keys don't count any more, and all prompts go to the phone.
- What a line of the transcript looks like. If that changes, the phone shows less, or `/slash-rc` goes to the model, which then says that the hooks aren't running.
- `ANTIGRAVITY_AGENT`, a variable in the shells that agy starts for its model. It is one of three ways to tell those from a person's; the others are the terminal and the processes above it.

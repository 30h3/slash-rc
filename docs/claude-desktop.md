# slash-rc in Claude's desktop app

Type `/slash-rc` in a session in the app's **Code** tab: your phone shows that session and follows it. You can send messages, answer prompts
and press Stop there, and the app goes on as usual. It's the same plugin as for Claude Code in a terminal, and [the README](../README.md)
goes for both. This page says what is different in the app.

**It's new, and only one person has used it in the app itself so far.** It was built with a stand-in for it: the Claude Code that the app runs, started and
answered the way the app does that. [What was tried](#tried-with).

## Install

You need Node 20 or later, and the `claude` command in a terminal for these two lines:

```sh
claude plugin marketplace add 30h3/slash-rc
claude plugin install slash-rc@slash-rc
```

The app has [the plugins that you install there](https://code.claude.com/docs/en/plugins/install), in sessions on this computer. Begin a
new session in the app, or type `/reload-plugins` in one that is open.

Without that command, the app's own page for plugins should do: **+** beside the message box, **Plugins**, **Browse plugins**. By the app's
program it has *Add marketplace*, which takes `30h3/slash-rc`. Not tried.

## Use

`/slash-rc`, `/slash-rc cloud`, `pair`, `status`, `off` and `confirm <number>` do [what they do in a terminal](../README.md#first-pairing).

**The code for your phone** is on a page that opens in the browser, if no phone is paired yet. The app folds up what a plugin has to show, and
no phone could read a code there. The page is `~/.slash-rc/pair.html`, should none open.

**What Claude asks** opens in the app and on the phone at the same moment, and the first answer closes it on the other. That goes for what a
subagent in the background asks, too, with one difference: if somebody allows it in the app, the phone learns that only when the command has
ended, because Claude Code writes nothing about it before. Until then it looks open there. *Deny* does nothing any more, and the phone says
*Answered at the computer*.

**Stop** on the phone ends a reply at once, and also a turn that waits for an answer. A command that is running is finished first, and nothing
comes after it; the app's own Stop ends the command, too. Subagents in the background go on, and what they ask stays open. The app may show
*A hook blocked your prompt* and *Stopped from your phone.* That is how the word gets into the session. Claude doesn't read it.

**`/clear`** ends sharing, as in a terminal.

## When the app closes a session

The app runs every session as a program of its own, and closes some of them by itself. At the computer nobody notices, because it starts one
again as soon as somebody opens it. A phone can't do that. So it keeps the session for a day, with everything that was said, and says:

> This session was closed in the Claude app. The app also does that by itself, with sessions that aren't on its screen. To go on, open it
> there and type /slash-rc.

A message to it is refused with these words, and not kept for later. What was open when it was closed says so: nobody has allowed or denied it.

For that day it counts as shared. With `/slash-rc cloud` your computer stays connected to the relay, so that a phone that isn't at home can say
this, too. `~/.slash-rc/slash-rc status` lists the session and says until when, and `~/.slash-rc/slash-rc off <id>` ends that at once, as does
*Stop sharing* on a phone of your own. On another phone that ends only the way that it comes in.

This is what the app's program (20.3155.2) says about it. It leaves a session alone that is on its screen, that works or waits for an answer, or
that has a command or a subagent running in the background. Of the others it closes the one that was used longest ago once there are too many:
more than six, or more than one for every 3 GB of memory if that comes to more, and fewer if the computer runs short of memory. There can also
be a time after which it closes them, which Anthropic sets. Quitting the app closes them all.

Some changes make the app close a session and start it again at once, while you look at it: another output style, a plugin that has come or
gone, and now and then the permission mode. Then the phone says the same, and `/slash-rc` in the session brings it back there.

**So leave the session that you want on your phone on the app's screen, and the app open.**

## What doesn't work, and why

- **Sessions in the cloud or in WSL.** The app [has no plugins from your computer there](https://code.claude.com/docs/en/desktop#install-plugins),
  so there is no `/slash-rc`.
- **Sessions over SSH** run on the other computer: slash-rc has to be installed there, and a phone has to reach that one. Not tried.
- **The app's other tabs.** Claude Code's plugins are only in the Code tab.
- **Sharing doesn't come back by itself.** A session that the app has closed and opened again is shared once you type `/slash-rc` in it, as after
  `--resume` in a terminal. Only a person shares a session.
- **Stop goes a way that isn't documented**: a line for the session's inbox that is marked to come first. If a later version of Claude Code
  doesn't go by that mark, Claude stops before its next step, as it does in a terminal without tmux.

## Tried with

Claude's desktop app 20.3155.2 for macOS as far as its program can be read, and the Claude Code 2.1.358 that belongs to it, started with the
app's options and answered as the app answers. The model was scripted, and the phone was the phone app's own code:

- Installing it, updating it, and taking it out again
- Sharing, `status`, `off`, `/clear`, and the conversation as it goes on
- Messages from the phone, idle and at work, and right after a Stop. Pictures from the phone, and those that Claude looks at
- Commands, once and for the session, a plan, and questions: answered on the phone, and in the app, refused, skipped, or left until the session
  was closed
- What a subagent in the background asks, answered in either place
- Stop: before the first word, in a reply, while a command runs, with a prompt open, and while subagents work
- A model that can't be reached, slash-rc started again, and a session that is closed, killed, and opened again

On 2026-12-30 one person used it in the app itself (20.10192.1), with a real model and an iPhone, and found it fine. Not every point above was gone
through there.

Not tried: slash-rc Cloud, Linux, sessions over SSH or
in a worktree, files that Claude sends, and Claude Code on another provider in the app.

# slash-rc in GitHub Copilot CLI

Type `/slash-rc` in a Copilot session on your computer, scan the code, and that session is on your phone: the conversation, permission
prompts, questions and plans, messages and Stop. The terminal goes on as before, and whichever of the two answers first counts.

Tried with **Copilot CLI 1.0.129** on a Mac, in a real terminal, with a scripted model. Not tried: a real model, Linux, Windows, and Copilot
anywhere but in the terminal. slash-rc isn't made by or affiliated with GitHub.

## Put it in

```sh
~/.slash-rc/slash-rc install copilot    # if you have slash-rc already. From a clone: node bin/slash-rc.mjs install copilot
```

That puts two small files into `~/.copilot/extensions/slash-rc` and changes nothing else. Then, once, in Copilot:

1. `/settings experimental on`. Copilot's extensions are experimental, and this is their switch. It turns on Copilot's other experimental
   features too; `/experimental` lists them. Copilot starts again by itself, and may ask once more whether you trust the folder.
2. `/slash-rc`. Copilot asks **Launch extension "user:slash-rc"?** "Yes" is for this session. The last choice, "Yes, and always allow
   "user:slash-rc" in any repository or folder", keeps it from asking in every session.

Copilot can also get slash-rc by itself, as a plugin:

```sh
copilot plugin marketplace add 30h3/slash-rc
copilot plugin install slash-rc@slash-rc
```

The two steps after that are the same, but here Copilot offers to remember your answer for one repository at a time only.

**Take it out:** `~/.slash-rc/slash-rc uninstall copilot`, or `copilot plugin uninstall slash-rc@slash-rc` and `copilot plugin marketplace remove slash-rc`.
`/settings experimental off` if you don't want the rest of that either.

## What to type

`/slash-rc`, `/slash-rc off`, `/slash-rc status`, `/slash-rc pair`, and the same after `cloud` or the name of a chat app, as in
`/slash-rc cloud off`. While Copilot is busy, its commands wait until the turn is over, and so does this one.

## What works

| | |
|---|---|
| The conversation | From its first message on, then live: replies as they are written, calls with their output, changes as diffs |
| Messages | Like Enter in the terminal. If Copilot is busy, it takes them in before its next step |
| When it is done | When Copilot and the agents it sent off have finished; in Autopilot, when Copilot says that it is over. A command left in the background, such as a server, doesn't keep a turn open |
| Permission prompts | Allow, Deny, and what Copilot offers for the rest of the session, in its words. Copilot keeps such a choice with the session, so it holds again after `--resume`, and writes it into no settings. The whole request is there, and whether it would go outside Copilot's sandbox; one over 200 KB can only be denied |
| Questions, forms, plans | Answered on either side. "Start" on a plan means Copilot's Interactive mode, never Autopilot |
| Stop | At once, for Copilot, its agents and Autopilot. As with Ctrl+C, Copilot also drops messages that still wait; the phone shows which. A command in the background goes on |
| The code | Is shown to you only. Neither the model nor the session's history gets it |

It costs nothing until you type `/slash-rc`: nothing runs, and nothing is added to what the model gets. From then on one process of about
30 to 80 MB belongs to that session until it ends, also after `/slash-rc off`: Copilot would forget the command without it.

## What doesn't, and why

- **Only a person can turn it on.** A `/slash-rc` that Copilot runs on a schedule (`/every`, `/after`, or the model's own) does nothing, and
  neither does one in a Copilot that an agent started.
- **Some prompts are for the computer:** signing in somewhere in a browser, and Copilot's offer to read a whole folder from now on, which
  doesn't hold if an extension gives the answer. The phone gets a note about the first, and can allow the one file.
- **In Autopilot, Copilot doesn't ask.** What your permission settings don't allow, it refuses by itself, and the phone shows that.
- **Copilot's own sandbox** (`/sandbox`) also holds its extensions, unless "Sandbox extensions" is off there. slash-rc was tried only with that off.
- **A message while a command runs** moves that command into the background. That is Copilot's way, from the terminal as well.
- **A new session needs `/slash-rc` again**, also after `/clear` and `--resume`. After `/fork` the terminal is in the new session, while the
  phone stays with the first one, which goes on; a note says so.
- **Modes, models and other commands** are for the terminal. A phone's message that starts with `/` is text.
- **It may stop working with an update.** All of this is marked experimental by Copilot. If something is missing, `/slash-rc` says what, and
  shares nothing.

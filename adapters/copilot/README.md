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

The two steps after that are the same, but here Copilot offers to remember your answer for one repository at a time only. For a newer
version: `copilot plugin update slash-rc@slash-rc`, then start Copilot again.

**Take it out:** `~/.slash-rc/slash-rc uninstall copilot`, or `copilot plugin uninstall slash-rc@slash-rc` and `copilot plugin marketplace remove slash-rc`.
`/settings experimental off` if you don't want the rest of that either.

## What to type

`/slash-rc`, `/slash-rc off`, `/slash-rc status`, `/slash-rc pair`, and the same after `cloud` or the name of a chat app, as in
`/slash-rc cloud off`. While Copilot is busy, its commands wait until the turn is over, and so does this one.

## What works

| | |
|---|---|
| The conversation | From its first message on, then live: replies as they are written, calls with their output, changes as diffs |
| What its model thinks | Between two steps, where it thought it, as far as Copilot has it in words: some of it comes encrypted. In the terminal it is folded up, and a click opens it. With `showReasoning` set to `false` in Copilot's settings, which Ctrl+T does too, the phone gets none, from the next thought on |
| Messages | Like Enter in the terminal. If Copilot is busy, it takes them in before its next step |
| Pictures from the phone | Go along with a message as if you had added them in the terminal, also while Copilot is busy, and Copilot keeps them with the session. The answer to a question takes only words: there the model gets the path of the picture, and opens it with Copilot's `view`. Nobody is asked about that, because you have just sent it; about any other file outside the project Copilot asks as before. A form of an MCP server takes no picture: the server would get the path, and nobody would look |
| Pictures at the computer | The phone sees those that the model looks at, those that a tool of an MCP server returns, and those that you add to a message in the terminal. Of the last Copilot only says which file it was: one from before `/slash-rc` is missing if its file has changed since. Other files that a tool returns are named |
| When it is done | When Copilot and the agents it sent off have finished; in Autopilot, when Copilot says that it is over. A command left in the background, such as a server, doesn't keep a turn open |
| Permission prompts | Allow, Deny, and what Copilot offers for the rest of the session, in its words. Copilot keeps such a choice with the session, so it holds again after `--resume`, and writes it into no settings. The whole request is there, with the place that a path really leads to if there is a link on the way, and whether it would go outside Copilot's sandbox. A parameter that the model made up is in “quotes”. A request over 200 KB can only be denied |
| Deny | Ends the turn: nothing else of it runs, and Copilot waits for what you say next. If an agent asked, that agent ends and the rest goes on, which the prompt says before you decide. Only if Copilot itself waits for that agent, its turn ends too, once what runs beside it is done |
| Questions, forms, plans | Answered on either side. "Start" on a plan means Copilot's Interactive mode, never Autopilot. Refusing it ends the turn |
| Stop | At once, for Copilot, like Esc twice in the terminal. Agents in the background go on, which the phone says, and so do commands there. When an agent reports, Copilot has a new turn about that. A message that still waits gets its turn |
| The code | Is shown to you only. Neither the model nor the session's history gets it |

It costs nothing until you type `/slash-rc`: nothing runs, and nothing is added to what the model gets. From then on one process of about
30 to 80 MB belongs to that session until it ends, also after `/slash-rc off`: Copilot would forget the command without it.

## What doesn't, and why

- **Only a person can turn it on.** A `/slash-rc` that Copilot runs on a schedule (`/every`, `/after`, or the model's own) does nothing, and
  neither does one in a Copilot that an agent started.
- **Some prompts are for the computer:** signing in somewhere in a browser, and Copilot's offer to read a whole folder from now on, which
  doesn't hold if an extension gives the answer. The phone gets a note about the first, and can allow the one file.
- **In Autopilot, Copilot doesn't ask.** What your permission settings don't allow, it refuses by itself, and the phone shows that. If it
  only waits for an agent or a command there, Stop also switches to Interactive mode, or it would go on by itself afterwards; a note says so.
- **A Deny drops messages that still wait,** like Esc on the prompt in the terminal. A Stop does so only while a plan is open, or while
  Copilot and an agent ask at the same time. The phone shows its own as not delivered, and a note names those typed at the computer.
- **A Stop in the middle of Copilot's work also closes what its agents ask at that moment.** Copilot does that, and they go on without. While
  Copilot itself asks, or only waits for them, their prompts stay open.
- **At the computer, Ctrl+C and Esc on a prompt end the agents too.** Stop and Deny from a phone don't.
- **Copilot's own sandbox** (`/sandbox`) also holds its extensions, unless "Sandbox extensions" is off there. slash-rc was tried only with that off.
- **A message while a command runs** moves that command into the background. That is Copilot's way, from the terminal as well.
- **A new session needs `/slash-rc` again**, also after `/clear` and `--resume`. After `/fork` the terminal is in the new session, while the
  phone stays with the first one, which goes on; a note says so.
- **Modes, models and other commands** are for the terminal. A phone's message that starts with `/` is text.
- **It may stop working with an update.** All of this is marked experimental by Copilot. If something is missing, `/slash-rc` says what, and
  shares nothing.

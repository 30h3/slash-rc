# slash-rc in OpenCode

Type `/slash-rc` in OpenCode, scan the code, and the session is on your phone: the conversation as it goes on, permission prompts with Allow and Deny, questions, messages to the session, and Stop.

It needs OpenCode 2 and Node 20 or later, and on Linux the `ps` command (`procps`), which small systems leave out. Tried with OpenCode 2.6.7 on macOS. OpenCode 1 (`opencode-ai`) is a different program inside and isn't supported; installing says so and changes nothing.

## Install

If slash-rc is on this computer already, for example in Claude Code:

```sh
~/.slash-rc/slash-rc install opencode
```

From a clone it is `node slash-rc/bin/slash-rc.mjs install opencode`. This puts one link into OpenCode's plugins folder, `~/.config/opencode/plugins/slash-rc`, and touches none of your settings. An OpenCode that is open has the command at once. `uninstall opencode` takes the link away again and ends what is shared.

Without slash-rc on the computer, OpenCode can fetch it from GitHub:

```sh
opencode plugin add github:30h3/slash-rc
```

It asks nothing. It keeps a copy in its cache and adds one line to `~/.config/opencode/cli.json`. `opencode plugin update` brings a newer version, `opencode plugin remove github:30h3/slash-rc` removes it.

## Use

Send a first message, because that is when OpenCode begins a session. Then:

| Type | What it does |
|---|---|
| `/slash-rc` | shares this session, and shows a code while no phone is paired. Enter twice: the first one only completes the word |
| `/slash-rc pair` | shows a code for one more phone |
| `/slash-rc status` | says whether it is on, and which phones are paired |
| `/slash-rc off` | ends it for this session |
| `/slash-rc cloud`, `/slash-rc confirm <number>`, `/slash-rc mine <phone>`, `/slash-rc guest <phone>` | the same as in Claude Code, with slash-rc Cloud or a chat app that is set up |

The answer is a dialog in your terminal. The model never sees it, or that you typed anything.

## What to know

- **OpenCode rarely asks.** Out of the box it allows everything except reading `.env` files. A phone can only decide what OpenCode asks, so if you want to be asked, say so in `opencode.jsonc`: `"permissions": [{ "action": "shell", "resource": "*", "effect": "ask" }]`, and the same with `edit` and `external_directory`.
- **Deny ends the turn,** and OpenCode waits for your next message, as after Reject in the terminal. What else it was asking for in that turn falls with it. When you write again, the model reads "The user declined this tool call", and a message that was waiting already goes in with yours. If a subagent asked, only that one ends, and the model hears that it was cancelled.
- **Deny is stricter than Reject** in two things. If the model is still writing its reply, that is cut off: after Reject, OpenCode waits for the end of it and runs whatever else comes in it. And a program that the model wrote is stopped: after Reject, it only gets an error and can try something else.
- **There is no "Allow for this session".** OpenCode's own "Allow always" is saved for the project, for good, so it stays in the terminal.
- **Subagents are part of the turn.** OpenCode runs them in the background: the reply that sends for one is over long before it is. The phone says "Working" until all of them are done, and tells you once.
- **Pictures from the phone** go along with a message as if you had added them in the terminal, and OpenCode keeps them with the conversation. A model that can't see pictures hears that from OpenCode, and tells you. The answer to a question takes only words: there the model gets the path of the picture, and opens it with a tool of its own. A form of an MCP server takes none, because the server would get the path and nobody would look.
- **Pictures that the model looks at** are on the phone with their step: those that it reads, and those that an MCP server's tool returns. A picture that you paste in the terminal is there with your message. Anything else, such as a PDF, is only named.
- **What its model thinks** between two steps is on the phone too, if OpenCode has it in words: some of it comes encrypted. In OpenCode's terminal it is folded up, and a click opens it. The setting `session.thinking` is only about that, so the phone shows it either way.
- **Stop does what Esc does.** The turn is over at once, and so is everything it was asking for. Subagents go on: the phone says so, what they ask stays open, and what one reports starts a new turn. A message that was waiting gets its turn, and one that you queued stays in the queue.
- **What happens to a file:** the phone says when a link takes a path somewhere else, which OpenCode's terminal doesn't, and when a file that is there already is replaced. In a patch it looks at every file, moved ones included. When `write` replaces a file, the phone shows which lines go, as the terminal does.
- **A program that does several things at once:** OpenCode says what is asked for, but not which of the program's calls asks. So the phone shows that and the whole program.
- **When the model doesn't answer,** OpenCode tries again for more than a minute, and without a network for up to an hour. The phone says so once, and says why it stopped if it gives up.
- **The session is shared, not the terminal.** OpenCode runs sessions in a server in the background. Close the terminal and the session goes on, with a note on the phone. Another session in the same terminal isn't shared until you type `/slash-rc` there.
- **It ends** with `/slash-rc off`, from the phone, when the session is deleted, when OpenCode's server is gone for a minute, and a day after the last thing happened in a session whose terminal is closed.

## What doesn't work

- `opencode mini` has no commands from plugins: there `/slash-rc` is a message to the model. The desktop app and the web app don't have it either. Open the session in the terminal instead: `opencode --continue`.
- `opencode --standalone`, `opencode --server …`, and OpenCode with its service disabled. `/slash-rc` says so there.
- An MCP server that wants a page opened, as for a sign-in. The phone gets a note, and the request stays open in the terminal. Texts, numbers and choices that a server asks for can be answered on the phone.
- While a prompt is open, and in a subagent's view, OpenCode's terminal has no line to type in. Answer the prompt or go back, then type `/slash-rc`.

## How it is made

`tui.js` is the plugin. It does nothing until a person types the command; then it starts `slash-rc adapter opencode <session>` and shows the answer. A normal prompt is the same, byte for byte, with it and without it.

That process (`main.mjs`) is a second client of OpenCode's server, beside the terminal, and stays for as long as the session is shared. `service.mjs` talks to the server, `session.mjs` follows one session, `records.mjs` puts what OpenCode says into the words of [docs/harness.md](../../docs/harness.md). It only answers a person: started from a command of the model's, it refuses.

It rests on some things that OpenCode may change:

- The routes for events and permissions are marked "Experimental". Without the first, `/slash-rc` says that this version works differently. Without the second, prompts stay in the terminal, and the rest works on.
- Not documented: a program of the model's lists its own calls with it (`metadata.toolCalls`), usually within a tenth of a second. Without that, a card shows the program instead of the one call.
- Not documented: a question from an MCP server is answered under `global` instead of a session. Without that, it stays in the terminal.
- Not documented: when a turn is stopped, OpenCode drops its requests, but its terminal goes on showing them. slash-rc makes each one again under its old id and refuses it, and then the terminal lets go of it. Without that, the prompt stays there until somebody answers it, which does nothing.
- Not documented: drawing with OpenTUI's functions without JSX. Without that, the dialog names a page that has the code.

OpenCode doesn't know which session a question from an MCP server belongs to, and shows it in every terminal of that folder. A phone gets it only if the session it follows, or a subagent of that, has a call to the server running.

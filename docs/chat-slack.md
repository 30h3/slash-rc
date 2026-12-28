# Slack

`/slash-rc slack` shares a session in your private chat with a Slack bot of your own. Each session is a thread there: what was said, the
answers, and its permission prompts and questions with buttons. What you write in the thread goes to the session.

**Slack and whoever runs your workspace can read all of it.** The phone app is encrypted end to end; a chat isn't. If that isn't fine for
what you work on, use the phone app.

## What you need

- **A workspace** where you are a full member, not a guest, and may install an app. In some, an admin has to agree to it first.
- **Nothing to pay.** Slack's free plan is enough. It takes up to 10 apps, and shows what was written in the last 90 days.
- **An app for each computer.** Slack hands every message to just one of the computers that share an app, so they can't share one.

## Setting it up

Type `/slash-rc slack` in a session. The first time, it tells you to run `~/.slash-rc/slash-rc slack setup` in a terminal, which goes
through this with you:

1. Open the link it shows. It makes a Slack app with everything filled in. Choose your workspace, then **Next** and **Create**.
2. Under **Basic Information**, **App-Level Tokens**, press **Generate Token and Scopes**. Give it any name, add the scope
   `connections:write` and press **Generate**. Copy the token, `xapp-…`, into the terminal.
3. Under **OAuth & Permissions**, press **Install to** your workspace, then **Allow**. Copy the **Bot User OAuth Token**, `xoxb-…`, into
   the terminal.
4. Open your private chat with the bot and send it any message. It answers with a number. Type that in the terminal.
5. Type `/slash-rc slack` in a session. Its thread appears in the chat.

The two tokens are as good as a password. They are kept in `~/.slash-rc/chat-slack.json`, which only you can read, and are never shown.

To give the bot the /rc logo: **Basic Information**, **Display Information**, **App Icon**, with
[`.claude-plugin/icon.png`](../.claude-plugin/icon.png).

## In the chat

- **A prompt** shows the command or change. One press decides, there or at the computer, whichever comes first. Of one that is over 3,000
  characters long you see the beginning, how much more there is, and where to read it.
- **What you write while a prompt is open** says what to do instead: the prompt is denied, and your words are passed on. A bare yes or no
  does nothing.
- **A question** is answered with a button, a form, or in your own words in the thread. A form that asks several things wants its buttons:
  what you write while it's open goes nowhere, and the bot says so.
- **"stop"** in the thread stops the session, and so does Slack's own Stop beside "Working…", in the workspaces that have it.
- **While your computer sleeps** nothing reaches it. What gets there more than a minute late isn't acted on, and the bot says so.
- **Text only.** Pictures and files aren't passed on, and neither is what you change in a message afterwards.

## What the bot may do, and why

| Permission | What for |
|---|---|
| `chat:write` | Write to you, and change what it wrote: a prompt that was answered loses its buttons |
| `im:history` | Read what is written to it in private. It sees no channel, and no chat between people |
| `users:read` | Ask Slack who wrote something or pressed a button, and whether they are a full member of this workspace. Guests, people from other organizations and bots get no answer |
| `assistant:write` | Count as an agent in Slack, which then shows "Working…" with a Stop button, and which session needs you. Not every plan may have that. Everything else works without it |
| `connections:write`, on the first token | Let your computer open the connection that all of this comes through, so that nothing has to connect to your computer |

It is told about two events: a message to it (`message.im`) and Slack's Stop (`agent_session_stopped`). Slack doesn't fetch the links in
what it writes. Your computer only ever connects out, to `slack.com` and addresses under it.

## Who can read what

- **Slack** keeps the messages. **Whoever runs the workspace** can get at private chats too: with a tool for it on Slack's larger plans,
  and on the smaller ones by applying to Slack, with a legal reason or everybody's consent.
- **Others in the workspace** can write to the bot. They get one line that says it isn't for them, and see nothing of yours.
- **What goes there:** what you and the tool say, whole commands and changes in prompts, and each session's title and folder. What runs
  without a prompt stays out, unless `chat.show` in `~/.slash-rc/config.json` is `"all"`. Output always does.
- **On a locked phone**, a notification says that there is an answer ("Claude answered."), and of a prompt what kind it is
  ("Run this command?", or "Claude Code asks for permission."). It never has the words, the command or the session's name.
- **With a screen reader**, Slack reads out only what a notification says. So if you use one, put `"chat": { "aloud": true }` into
  `~/.slash-rc/config.json` and run `~/.slash-rc/slash-rc restart`. Then the words are in both, also on a locked phone.
- **On your computer** nothing of the conversation is kept for this: only who is paired, which message belongs to what and, until a
  session's thread is closed, its title and folder. Some tools make the title from what was said.

## When it doesn't work

`~/.slash-rc/slash-rc slack`, in a terminal, says how things are.

| What you see | What to do |
|---|---|
| "Slack doesn't accept the bot token any more", or the app-level token | `~/.slash-rc/slash-rc slack setup` again. With the tokens of the same Slack app you stay paired |
| "The Slack app lacks a permission that slash-rc needs" | Make the app again, with the link that setup shows |
| "Socket Mode is switched off for the Slack app" | In the app's settings, under **Socket Mode**, switch on **Enable Socket Mode**. It goes on by itself within five minutes |
| There is no field to write to the bot in | In the app's settings, under **App Home**, switch on **Messages Tab** |
| Some of what you write or press doesn't arrive | Another computer uses the same Slack app. Make one for each |

## Removing it

- `/slash-rc slack off` ends it for one session. The thread stays in Slack, and says so.
- `~/.slash-rc/slash-rc slack forget` makes this computer forget the tokens, who was paired, and the threads.
- To delete the bot, open it at [api.slack.com/apps](https://api.slack.com/apps): **Basic Information**, **Delete App**. The tokens are
  worthless from then on. What it wrote stays in Slack.

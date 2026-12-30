# Discord

`/slash-rc discord` shares a session in a Discord server of your own, with a bot of your own. A private chat on Discord has no threads, so
each session is a private thread in that server, with only you and the bot in it: what was said, the answers, and its permission prompts
and questions with buttons. What you write in the thread goes to the session.

**Discord can read all of it, and so can whoever runs the server.** The phone app is encrypted end to end; a chat isn't. If that isn't
fine for what you work on, use the phone app.

## What you need

- **A Discord server that is yours**, best with nobody else in it. Making one takes a minute.
- **Nothing to pay.** The server and the bot are free.
- **One bot**, for one computer or several. Discord shows its token only once, and a new one cuts off every computer that has the old one.
  So type it on all of them in one go, or make a bot for each.

## Setting it up

Type `/slash-rc discord` in a session. The first time, it tells you to run `~/.slash-rc/slash-rc discord setup` in a terminal, which goes
through this with you:

1. If you have no server of your own yet: in Discord, choose **+** on the left, then **Create My Own**, then **For me and my friends**.
2. Open the [Developer Portal](https://discord.com/developers/applications), choose **New Application** and call it slash-rc. That is the
   bot's name.
3. Open **Bot** on the left and choose **Reset Token**. Copy the token into the terminal.
4. The terminal shows a link that lets the bot into your server. Open it, choose the server, and **Authorize**. The terminal notices by
   itself, and does the same with whatever else is missing: it says what, and goes on once you've done it.
5. In your server, type `/pair` and send it. The bot answers with a number that only you see. Type that in the terminal.
6. Type `/slash-rc discord` in a session. Its thread appears in the server.

The token is as good as a password: whoever has it is the bot. It is kept in `~/.slash-rc/chat-discord.json`, which only you can read, and
is never shown.

The threads are in the channel where Discord greets new people, normally **#general**. If you'd rather have them elsewhere, make a text
channel called `slash-rc`.

## In the chat

- **A prompt** shows the command or change, and names you, so that your phone rings. One press decides, there or at the computer,
  whichever comes first. Of one that is over 3,000 characters long you see the beginning, how much more there is, and where to read it.
- **What you write while a prompt is open** says what to do instead: the prompt is denied, and your words are passed on. A bare yes or no
  does nothing. If you reply to another message instead, your
  words are about that one: they are passed on, and the prompt stays open.
- **A question** is answered with a button, with a few of them and **Send answer**, or in your own words in the thread. A form that asks
  several things wants its buttons: what you write while it's open goes nowhere, and the bot says so.
- **While it works**, the last line says so and has a **Stop** button. "stop" in the thread does the same.
- **When it's over**, the thread says why and is closed. It stays readable, under the channel's threads.
- **While your computer sleeps** nothing reaches it. What gets there more than a minute late isn't acted on, and the bot says so.
- **Only your words are passed on**, no pictures or files of yours, and not what you change in a message afterwards.

The bot is online only while a session is shared there, or while you are pairing, and for a moment when slash-rc starts, if a thread still
has to hear that it is over.

## Pictures, films, files and artifacts

What the tool sends you is in the thread, below what it says about it:

- **A picture** shows there, and **a film** plays, each up to 20 MB. A larger picture goes as a smaller copy if your computer is a Mac.
- **Any other file**, up to 20 MB, is there to be saved.
- **An artifact** is its title, as a link to its page.

What can't be posted is a line with its name: "Claude sent film.mp4 (64 MB). It's on your computer and in the slash-rc app."

The bot needs the permission **Attach Files** for this. If you let it into your server before the link asked for that, it may have it all the
same, from the role **@everyone**. If not, you get that line and, once in each thread, what to do: open the settings of the channel, then
**Permissions**, and allow the bot's role **Attach Files**.

This follows Discord's documentation. It hasn't been tried with the real Discord yet.

## What the bot may do, and why

| Permission | What for |
|---|---|
| View Channel | See the channel it makes the threads in |
| Create Private Threads | Make a thread for each session, with only you and the bot in it |
| Send Messages in Threads | Write there |
| Read Message History | See what you wrote in a thread while the connection was interrupted |
| Attach Files | Put the pictures and files there that the tool sends you |
| Message Content Intent | Read what you write. It isn't a permission in the server, but a switch of the bot's. Setup turns it on, or tells you where it is |

The link asks for the first five and nothing else. Like everybody in the server, the bot also has what the role **@everyone** may do. It
uses none of that.

Discord sends a bot every message in the channels that it can see. slash-rc looks only at those in its own threads, and drops the others
at once. The one thing that it answers elsewhere is `/pair`. Your computer only ever connects out, to `discord.com` and to addresses under
`discord.gg`.

## Who can read what

- **Discord** keeps the messages, and can read them.
- **The server's owner**, and whoever has a role with **Administrator** or **Manage Threads**, can read every private thread. Setup says how many
  that can be at most, as far as Discord tells a bot, and so does `~/.slash-rc/slash-rc discord`.
- **Others in the server** don't see the threads. Somebody who is in one can add others to it: the bot then says so there, and does nothing
  for them. If they type `/pair`, they get a number that is worth nothing until it's typed on your computer, or one line that says it isn't
  for them.
- **What goes there:** what you and the tool say, the pictures and files that it sends you, whole commands and changes in prompts, and each
  session's title and folder. What runs without a prompt stays out, and so do pictures that the tool only looks at, unless `chat.show` in
  `~/.slash-rc/config.json` is `"all"`. What a command prints always stays out.
- **On a locked phone**, a prompt or a question rings, and its notification has the session's title and no other words: what the tool
  wants to do shows once you open Discord. An answer arrives without a sound and without a notification, and so does a picture or a file. Your
  phone's settings can hide the title as well.
- **Your tool's maker** gets what you write, as always. Discord's rules for bots forbid training an AI on what was written there, so if your
  tool learns from conversations, switch that off.
- **On your computer** nothing of the conversation is kept for this: only who is paired, which message belongs to what, what the server and
  its channel are called and, until a session's thread is closed, its title and folder. Some tools make the title from what was said.

## When it doesn't work

`~/.slash-rc/slash-rc discord`, in a terminal, says how things are.

| What you see | What to do |
|---|---|
| `/pair` isn't there, or gets no answer | The bot is offline while nothing is shared. `~/.slash-rc/slash-rc discord pair` brings it online |
| "Discord doesn't accept the bot's token any more" | Make a new one, on the page **Bot**, and run `~/.slash-rc/slash-rc discord setup` again. You stay paired |
| "Discord doesn't let the bot read what you write" | On the page **Bot**, switch on **Message Content Intent** and save it. Then share the session again |
| "The bot isn't in your Discord server any more" | Open the link that comes with it, and share the session again |
| "The bot may not do what it has to" | In the settings of the channel it names, under **Permissions**, allow the bot's role what it says |
| Your phone doesn't ring for a prompt | The server may be muted, or its notifications off: **Only @mentions** is enough. And while you use Discord on a computer, it can keep the phone quiet: there, under **Notifications**, **Push Notification Inactive Timeout** says for how long |
| A notification without words | That's a prompt or a question. What it says stays off the locked screen |

## Removing it

- `/slash-rc discord off` ends it for one session. The thread stays in the server, and says so.
- `~/.slash-rc/slash-rc discord forget` makes this computer forget the token, who was paired, and the threads.
- To delete the bot, open it in the [Developer Portal](https://discord.com/developers/applications): **General Information**, **Delete App**.
  The token is worthless from then on. What the bot wrote stays, until you delete the threads or the server.

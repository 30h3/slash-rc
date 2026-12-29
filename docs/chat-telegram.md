# Telegram

`/slash-rc telegram` shares a session in your private chat with a Telegram bot of your own. Each session is a thread there: what was
said, the answers, and its permission prompts and questions with buttons. What you write in the thread goes to the session. On an Android
phone, all sessions are in [one chat](#threads-or-one-chat) instead.

**Telegram can read all of it.** The phone app is encrypted end to end; a chat with a bot isn't. If that isn't fine for what you work
on, use the phone app.

## What you need

- **A Telegram account.** There's nothing to pay, and you don't need Premium.
- **A bot for each computer.** Telegram tells only one computer what you write to a bot, so two can't share one.

## Setting it up

Type `/slash-rc telegram` in a session. The first time, it tells you to run `~/.slash-rc/slash-rc telegram setup` in a terminal, which goes
through this with you:

1. In Telegram, open [@BotFather](https://t.me/BotFather), Telegram's own bot for making bots. Press **Start**, then send it: `/newbot`
2. It asks what the bot is to be called: `slash-rc` is fine. Then it asks for a username. Anybody can find a bot by that, so setup
   shows you one that doesn't say whose it is.
3. It answers with a token. Copy that into the terminal, and say whether your phone is an Android phone: sessions have
   [no threads](#threads-or-one-chat) there. Setup then gives the bot its settings, its commands, a description and the /rc logo.
4. Open your chat with the bot, with the link that setup shows, and press **Start**. It answers with a number. Type that in the terminal.
5. Type `/slash-rc telegram` in a session. It appears in the chat.

The token is as good as a password. It is kept in `~/.slash-rc/chat-telegram.json`, which only you can read, and is never shown. If
somebody else may have seen it, have @BotFather revoke it, and set the bot up again with the new one. You stay paired.

## In the chat

- **A prompt** shows the command or change. One tap decides, there or at the computer, whichever comes first. Of one that is over 3,400
  characters long you see the beginning, how much more there is, and where to read it.
- **What you write while a prompt is open** says what to do instead: the prompt is denied, and your words are passed on. A bare yes or no
  does nothing. If you reply to another message instead, your
  words are about that one: they are passed on, and the prompt stays open.
- **A question** is answered with a button, a form, or in your own words in the thread.
- **While it works**, Telegram says that the bot is typing, and the session's first message has a **Stop** button. "stop" and `/stop` in
  the thread do the same.
- **What you write outside of any thread**, under **All**, belongs to no session. The bot asks which one it's for, with a button for each.
- **While your computer sleeps** nothing reaches it. A message that gets there more than a minute late isn't passed on, and the bot says
  so. After a day, Telegram drops it. A button that you press while it sleeps does nothing: press it again once it's awake.
- **Only your words are passed on**: no pictures, voice messages, files or scheduled messages of yours, and not what you change in a message
  afterwards. Telegram's apps cut what has more than 4,096 characters into several messages, and each reaches the session by itself. In a
  form with several questions they are one answer.
- **Names like `README.md` and `@someone`** are shown as code. Telegram would make links of them, some to places that have nothing to do
  with you.
- **When a session is over**, its thread is called "Ended: …". `/delete` in it deletes it: at once if another session is still shared,
  otherwise when you next share one. Telegram keeps your message for a day. If that has passed, send it again.

## Pictures, films, files and artifacts

What the tool sends you is in the thread, with what it says about it:

- **A picture** shows there, up to 10 MB. A larger one goes as a smaller copy if your computer is a Mac, or else as a file.
- **A film** plays there if it's an MP4, up to 50 MB.
- **Any other file**, up to 50 MB, is there to be opened or saved.
- **An artifact** is its title, as a link to its page.

What can't be posted is a line with its name: "Claude sent film.mp4 (64 MB). It's on your computer and in the slash-rc app."

There's nothing to set up for this, also if you have had the bot for longer. It follows Telegram's documentation, and hasn't been tried with
the real Telegram yet.

## Threads, or one chat

In a chat with threads, Telegram for Android makes no sound for a new message as long as an older one there is unread, in whichever
thread. That is so in version 13.4.6 of December 2026, and [reported](https://bugs.telegram.org/c/66465). You would miss permission prompts.

So if you tell setup that your phone is an Android phone, there are no threads: all sessions are in one chat, and each message says which
one it's from. To write to one of several, reply to one of its messages. If you just write, the bot asks which one you mean.

To change that later, switch **Threaded Mode** on or off for the bot in [@BotFather's app](https://t.me/botfather?startapp). It counts for
the sessions that you share from then on.

## What the bot may do, and why

Telegram has no permissions to choose from. A bot can do this:

| It can | Because |
|---|---|
| Write to you, once you have pressed Start | That's how a session gets into the chat |
| Change what it wrote | A prompt that was answered loses its buttons |
| Make, rename and delete threads in your chat with it | Each session has one, unless you chose one chat for all |
| See what you write to it and which of its buttons you press | That's how you answer. With each, Telegram tells every bot your account's number, which is how it knows you, your name, your username, your app's language and whether you have Premium |

It sees no other chat, none of your contacts and not your phone number. Setup switches off what else a bot can have: being added to
groups, being used from other chats, acting for people's accounts, and running or talking to other bots. Only the bot can make threads.
Otherwise everything you write outside of one would make another.

Telegram doesn't fetch the links in what the bot writes. Your computer only ever connects out, to `api.telegram.org`. Nothing can connect
to it.

## Who can read what

- **Telegram** keeps the messages, encrypted with keys that it has itself. It also sees when your computer is connected, and its address
  on the internet.
- **Whoever is logged in to your Telegram account**, on any device, can read the chat and allow things in it. Look at **Settings >
  Devices**, and switch on **Two-Step Verification** under **Settings > Privacy and Security**.
- **Whoever has the bot's token** can read what you write to the bot, write to you as the bot, and change what it wrote, so that a prompt
  says something else than what it allows. They can't press a button for you.
- **Others** can find the bot by its username and write to it. They get one line that says it isn't for them, and see nothing of yours.
- **What goes there:** what you and the tool say, the pictures and files that it sends you, whole commands and changes in prompts, and each
  session's title and folder. What runs without a prompt stays out, and so do pictures that the tool only looks at, unless `chat.show` in
  `~/.slash-rc/config.json` is `"all"`. What a command prints always stays out.
- **On a locked phone**, a notification can show the session's title and how a message begins, the command in a prompt or a picture included. The bot
  can't change that. You can, for this chat alone. On Android: the three dots at the top of the chat, **Mute**, **Customize**, and switch
  **Message Preview** off. On an iPhone: under **All**, tap the bot's name, then **Mute**, **Customize**, and under **Message Preview**
  choose **Always Off**. An iPhone can also hide it for all of Telegram until you unlock it: **Settings > Notifications > Telegram > Show
  Previews > When Unlocked**.
- **On your computer** nothing of the conversation is kept for this: only who is paired, which message belongs to what and, until a
  session's thread is closed, its title and folder. Some tools make the title from what was said.

## When it doesn't work

`~/.slash-rc/slash-rc telegram`, in a terminal, says how things are.

| What you see | What to do |
|---|---|
| "Telegram can't be reached" | Some networks, and some countries, don't let Telegram through. It goes on by itself once it's back |
| "Another computer or program uses this bot" | Make a bot for each computer: send @BotFather `/newbot`, then run `~/.slash-rc/slash-rc telegram setup` |
| "Telegram doesn't accept the bot's token any more" | Send @BotFather `/token`, and run `~/.slash-rc/slash-rc telegram setup` again with what it answers. You stay paired |
| You get no notification of a prompt | See whether the chat, or the session's thread, is muted. On Android, see [Threads, or one chat](#threads-or-one-chat). Telegram Desktop for Windows has been [reported](https://bugs.telegram.org/c/67161) to show no notifications at all from a bot with threads |
| A prompt has no buttons | Is there a bar at the top of the chat to report or block the bot? Close it, or write something to the bot. As long as that bar is there, Telegram's iPhone app hides the bot's buttons |
| You write in a thread, and the bot asks which session it's for | Update the Telegram app. Versions 13.2.2 to 13.4.4 for Android don't say which thread you wrote in |
| All sessions are in one chat, and you want threads | Update the Telegram app: older versions don't show threads in a chat with a bot. If that isn't it, see [Threads, or one chat](#threads-or-one-chat) |
| The bot is silent, and there's a button to restart it | You have blocked it. Press the button |

## Removing it

- `/slash-rc telegram off` ends it for one session. Its thread stays until you [delete it](#in-the-chat) with `/delete`. Without threads,
  its messages stay.
- `~/.slash-rc/slash-rc telegram forget` makes this computer forget the bot's token, who was paired, and the threads.
- To delete the bot, send @BotFather `/deletebot`. What it wrote stays in Telegram until you delete the chat.

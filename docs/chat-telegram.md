# Telegram

`/slash-rc telegram` shares a session in your private chat with a Telegram bot of your own. Each session is a thread there: what was
said, the answers, and its permission prompts and questions with buttons. What you write in the thread goes to the session.

**Telegram can read all of it.** The phone app is encrypted end to end; a chat with a bot isn't. If that isn't fine for what you work
on, use the phone app.

## What you need

- **A Telegram account.** There's nothing to pay, and you don't need Premium.
- **A bot for each computer.** Telegram tells only one computer what you write to a bot, so two can't share one.

## Setting it up

`~/.slash-rc/slash-rc telegram setup`, in a terminal, goes through it with you:

1. In Telegram, open [@BotFather](https://t.me/BotFather), Telegram's own bot for making bots. Press **Start**, then send it: `/newbot`
2. It asks what the bot is to be called: `slash-rc` is fine. Then it asks for a username. Anybody can find a bot by that, so setup
   shows you one that doesn't say whose it is.
3. It answers with a token. Copy that into the terminal. Setup then switches on threads for the bot, and gives it its commands, a
   description and the /rc logo.
4. Open your chat with the bot, with the link that setup shows, and press **Start**. It answers with a number. Type that in the terminal.
5. Type `/slash-rc telegram` in a session. Its thread appears in the chat.

The token is as good as a password. It is kept in `~/.slash-rc/chat-telegram.json`, which only you can read, and is never shown. If
somebody else may have seen it, have @BotFather revoke it, and set the bot up again with the new one. You stay paired.

## In the chat

- **A prompt** shows the whole command or change. One tap decides, there or at the computer, whichever comes first. What you write
  can't allow anything. What is too long to show whole, over 3,400 characters, can't be allowed from Telegram.
- **A question** is answered with a button, a form, or in your own words in the thread.
- **"stop"** in the thread stops the session, and so do `/stop` and Telegram's own Stop beside "Working".
- **While your computer sleeps** nothing reaches it. What gets there more than a minute late isn't acted on, and the bot says so. After a
  day, Telegram drops it.
- **Text only.** Pictures, voice messages, files and scheduled messages aren't passed on, and neither is what you change in a message
  afterwards. Telegram's apps cut what has more than 4,096 characters into several messages, and each reaches the session by itself.
- **Names like `README.md` and `@someone`** are shown as code. Telegram would make links of them, some to places that have nothing to do
  with you.
- **When a session is over**, its thread is called "Ended: …". `/delete` in it deletes it.

## What the bot may do, and why

Telegram has no permissions to choose from. A bot can do this:

| It can | Because |
|---|---|
| Write to you, once you have pressed Start | That's how a session gets into the chat |
| Change what it wrote | A prompt that was answered loses its buttons |
| Make, rename and delete threads in your chat with it | Each session has one |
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
- **What goes there:** what you and the tool say, whole commands and changes in prompts, and each session's title and folder. What runs
  without a prompt stays out, unless `chat.show` in `~/.slash-rc/config.json` is `"all"`. Output always does.
- **In a notification**, Telegram shows the session's title and the beginning of the message, a command in a prompt included, on a locked
  phone too. The bot can't change that. You can, under Notifications in your phone's settings and in Telegram's.
- **On your computer** nothing of the conversation is kept for this: only who is paired, and which message belongs to what.

## When it doesn't work

`~/.slash-rc/slash-rc telegram`, in a terminal, says how things are.

| What you see | What to do |
|---|---|
| "Telegram can't be reached" | Some networks, and some countries, don't let Telegram through. It goes on by itself once it's back |
| "Another computer or program uses this bot" | Make a bot for each computer: `/newbot`, then `~/.slash-rc/slash-rc telegram setup` |
| "Telegram doesn't accept the bot's token any more" | Send @BotFather `/token`, and set the bot up again with what it answers. You stay paired |
| All sessions are in one chat, without threads | Update the Telegram app. If that isn't it, set the bot up again, or switch on threaded mode for it in @BotFather. Until then, reply to one of a session's messages to write to it |
| The bot is silent, and there's a button to restart it | You have blocked it. Press the button |

## Removing it

- `/slash-rc telegram off` ends it for one session. Its thread stays until you send `/delete` in it.
- `~/.slash-rc/slash-rc telegram forget` makes this computer forget the bot's token, who was paired, and the threads.
- To delete the bot, send @BotFather `/deletebot`. What it wrote stays in Telegram until you delete the chat.

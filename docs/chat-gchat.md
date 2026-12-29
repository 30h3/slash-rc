# Google Chat

`/slash-rc gchat` shares a session in your private chat with a Google Chat bot of your own. Each session is a thread there: what was
said, the answers, and its permission prompts and questions with buttons. What you write in the thread goes to the session.

**Google and whoever runs your organization's Google Workspace can read all of it.** The phone app is encrypted end to end; a chat isn't.
If that isn't fine for what you work on, use the phone app.

## What you need

- **Google Workspace**, on a Business or Enterprise plan. Google has no bots like this for personal Google accounts.
- **A Google Cloud project for each computer**, or [one for the whole company](chat-hub.md), with a billing account. What slash-rc does there stays within what's free: about 60 MB a
  month, of 10 GB. Use the project for nothing else, and [give nobody else access to it](#who-can-read-what). Setting up another
  computer in it cuts the first one off. You need the role *Owner* there, which you have in a project you made. *Editor* isn't enough,
  because the script also sets who may use the bot's queue.
- **An organization that lets you.** You don't have to be an admin of it: normally everybody may make projects and billing accounts, and
  a bot that only they can find. If yours has changed that, or turned Chat apps off, an admin has to help. In organizations made since
  May 2024, somebody also has to [make an exception for the bot's key](#if-google-doesnt-take-the-key).

## Setting it up

Type `/slash-rc gchat` in a session. The first time, it tells you to run `~/.slash-rc/slash-rc gchat setup` in a terminal, which goes
through this with you. Leave that open until you're done: the bot's key is in it.

1. Make [a project](https://console.cloud.google.com/projectcreate), and
   [give it a billing account](https://console.cloud.google.com/billing/projects).
2. Choose that project at the top of the [Google Cloud console](https://console.cloud.google.com). Only then open **Cloud Shell**, the
   button with `>_` at the top right. Paste the script that setup shows and press Enter. It makes the bot, and says what it's doing. That
   takes a minute or two.
3. In [Google Chat](https://chat.google.com), choose **New chat**, type the bot's name, such as `slash-rc desk`, choose the bot and send
   it: hello
4. Type the project's id into the terminal. It's in the last line in Cloud Shell. The bot then says in the chat that it works.
5. Send the bot another message. It answers with a number. Type that in the terminal.
6. Type `/slash-rc gchat` in a session. Its thread appears in the chat.

The script runs with your rights, in Google's own terminal. slash-rc gets none of them. The bot's key is made on your computer and stays
there, in `~/.slash-rc/chat-gchat.json`, which only you can read. The script has only its public half, which is no secret.

### If Google doesn't take the key

The script then stops at its step 3 and names a rule, `iam.disableServiceAccountKeyUpload`. Google sets it for new organizations, because a
key like the bot's works for whoever has it, until it's deleted. So this is for whoever runs your organization's Google Cloud to decide.
An exception for the bot's project alone, typed in Cloud Shell:

```sh
gcloud resource-manager org-policies disable-enforce iam.disableServiceAccountKeyUpload --project=<project id>
```

That takes the role Organization Policy Administrator. If you run the organization yourself, you can give it to yourself first:

```sh
gcloud organizations list
gcloud organizations add-iam-policy-binding <organization id> --member=user:<your address> --role=roles/orgpolicy.policyAdmin
```

`remove-iam-policy-binding` instead of `add-…` takes it back afterwards. The exception can take 15 minutes to count. Then paste the script
again. If the rule it names begins with `iam.managed.`, make the exception under
[Organization policies](https://console.cloud.google.com/iam-admin/orgpolicies) instead, with the project chosen: open the rule, then
**Manage policy**, **Override parent's policy**, **Add a rule**, Enforcement **Off**, **Set policy**.

## In the chat

- **A prompt** shows the command or change. One press decides, there or at the computer, whichever comes first. Of one that is over 8,000
  characters long you see the beginning, how much more there is, and where to read it.
- **What you write while a prompt is open** says what to do instead: the prompt is denied, and your words are passed on. A bare yes or no
  does nothing. If you reply to another message instead, your
  words are about that one: they are passed on, and the prompt stays open.
- **A question** is answered with a button, a form, or in your own words in the thread. A form that asks several things wants its buttons:
  what you write while it's open goes nowhere, and the bot says so.
- **"stop"** in the thread stops the session, and so does Google's own Stop beside "Working…".
- **While your computer sleeps** nothing reaches it. What gets there more than a minute late isn't acted on, and the bot says so. After a
  day, Google drops it.
- **Only your words are passed on**, no pictures or files of yours.

If your chat with the bot has no threads, all sessions share it. To write to one of several, reply to one of its messages.

## Pictures, films, files and artifacts

What the tool sends you is in the thread, below what it says about it:

- **A picture or a film** shows there, up to 100 MB.
- **Any other file**, up to 100 MB, is a message of its own, to be opened or saved.
- **An artifact** is its title, as a link to its page.

What can't be posted is a line with its name: "Claude sent film.mov (240 MB). It's on your computer."

There's nothing to set up for this, also if you have had the bot for longer: what it may do already is enough. But an admin can forbid files
in Google Chat, or allow pictures only. Then you get that line and, once in each thread, where to change it: in the Admin console under *Apps >
Google Workspace > Google Chat > Chat File Sharing*.

This follows Google's documentation, which lets bots do it since December 15, 2026. It hasn't been tried with the real Google Chat yet.

## What the bot may do, and why

| Permission | What for |
|---|---|
| `chat.bot` | Write to you, with pictures and files, change what it wrote, and ask Google whether a chat is a private one. It sees what you write to it and which of its buttons you press, and nothing else in Google Chat |
| `pubsub`, with the role *Pub/Sub Subscriber* on one queue | Fetch what you write and press. That queue is in your project, and the bot may do nothing else there |
| *Pub/Sub Publisher* on that queue, for the account that Google uses for this bot | Put what you write and press into it. Nobody else is given that, because it's how your computer knows that something comes from Google Chat |

The script turns on four of Google's services in the project: Chat, Pub/Sub (the queue), IAM (the bot's key) and Workspace add-ons (what
Google makes new Chat bots as). Your computer only ever connects out, to `chat.googleapis.com`, `pubsub.googleapis.com` and
`oauth2.googleapis.com`. Nothing can connect to it.

## Who can read what

- **Google** keeps the messages, and your organization's admins can get at them, with Google Vault for example. Where chat history is
  turned off, Google deletes messages after 24 hours.
- **Whoever has access to the project** can read what waits in the queue. They can also put something into it that looks like it came from
  you, **a press on Allow included**. So keep the project to yourself. Whoever runs your organization's Google Cloud can always give
  themselves that access.
- **Others in your organization** don't find the bot. If somebody gets to it all the same, they get one line that says it isn't for them.
  Guests and people from elsewhere get no answer.
- **What goes there:** what you and the tool say, the pictures and files that it sends you, whole commands and changes in prompts, and each
  session's title and folder. What runs without a prompt stays out, and so do pictures that the tool only looks at, unless `chat.show` in
  `~/.slash-rc/config.json` is `"all"`. What a command prints always stays out.
- **In a notification**, an answer shows as "Claude answered." and a prompt as "Run this command?" or "Claude Code asks for permission.",
  without what's in it. What it shows of a picture or a file, Google doesn't say.
- **On your computer** nothing of the conversation is kept for this: only who is paired, which message belongs to what and, until a
  session's thread is closed, its title and folder. Some tools make the title from what was said.

## When it doesn't work

| What you see | What to do |
|---|---|
| "This organization's administrator must allow users to install this Chat app" | An admin turns on *Allow users to install Chat apps*, in the Admin console under *Apps > Google Workspace > Google Chat > Chat apps* |
| The bot isn't under **New chat** | Give it a few minutes. Only the account that you used in Cloud Shell finds it |
| Google says that the bot can't process your request | *Logging > Logs Explorer* in the project says why. Search for `severity=ERROR resource.type="chat.googleapis.com/Project"` |
| "Google has stopped the bot's queue" | Most often the project has lost its [billing account](https://console.cloud.google.com/billing/projects). It goes on by itself once that's solved |
| "Google doesn't accept the bot's key any more" | Set it up again, in the same project. Some organizations let a key work for a limited time only |

## Removing it

- `/slash-rc gchat off` ends it for one session. The thread stays in Google Chat, and says so.
- `~/.slash-rc/slash-rc gchat forget` makes this computer forget the bot's key, who was paired, and the threads.
- To delete the bot, delete its project: [IAM & Admin, Settings](https://console.cloud.google.com/iam-admin/settings), **Shut down**. It
  stops at once, and after 30 days Google deletes it for good. What it wrote stays in Google Chat.

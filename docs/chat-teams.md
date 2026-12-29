# Your sessions in Microsoft Teams

`/slash-rc teams` shares a session in your private chat with a bot of your own. You see what is said, the answers, and each permission
prompt with its command and buttons to allow or deny it. What you write there goes to the session.

**This is a beta, on two previews of Microsoft's.** One is how the bot connects ("socket mode"), so that nothing on your computer has
to be reachable from outside. The other gives each session a thread of its own. Microsoft offers them for developing and testing, not
for production, and can change or end them any day. If you rely on reaching your sessions, use the [phone app](../README.md): it needs
nobody's permission, and what goes between your computer and your phone is encrypted all the way.

## What you need

- **A Microsoft 365 work or school account.** Teams with a personal account doesn't take apps like this one.
- **An admin who lets you upload custom apps.** Two settings in the Teams admin center: *Teams apps > Setup policies > Global >
  Upload custom apps*, and custom apps in the org-wide app settings. A change can take up to a day. In GCC High, DoD and Teams run by
  21Vianet it isn't possible.
- **Teams for desktop or the web** to add the bot. After that it is on your phone too.
- **npm**, for Microsoft's command line tool.

It needs no Azure subscription, and Microsoft names no price for it. Only the account that made the bot can change it later.

## Setting it up

Type `/slash-rc teams` in a session. The first time, it tells you to run `~/.slash-rc/slash-rc teams setup` in a terminal, which goes
through this with you:

1. `npm install -g @microsoft/teams.cli`, then `teams login`. `teams status` shows whether you may upload apps ("Sideloading").
2. `teams app create --name slash-rc --messaging-mode socket --color-icon <picture>`. Setup fills in where the picture is.
   It prints `CLIENT_ID`, `CLIENT_SECRET` and `TENANT_ID`. The secret is shown this once only: it goes into setup and nowhere else.
3. `teams app list` shows the app's id. `teams app update <app id> --scopes personal` keeps the bot out of teams and group chats.
4. `teams app get <app id> --install-link` prints a link. Open it and choose **Add**.
5. Back in setup, paste the three values. It tries them at once.
6. Write anything to the bot. It answers with a number, and you type that number into the terminal: now it is yours.

Then type `/slash-rc teams` in a session.

**Every computer needs a bot of its own.** Teams gives each thing you do to only one of a bot's connections, so with two computers on
one bot, half of it would end up at the wrong one.

## A thread per session, or one chat

Threads in a chat with a bot are the second preview. In Teams, switch on *Settings and more (…) > Settings > About Teams > Early access >
Public preview*. If it isn't there, your admin has to allow it.

The bot says which of the two you have when it is paired: "Each session gets a thread here", or "a message here". Without threads all
sessions share the chat. Every message then begins with its session's title, and to write to a session you reply to one of its messages.
While only one is shared, you can just write.

## Using it

- **One tap decides.** The card changes at once and shows what became of it.
- **Only you.** Teams says who pressed or wrote, and only who was paired counts. Guests and people from other organizations can't be paired.
- **What you see is what runs.** A command is shown as it is, as plain text. What can't be seen in it, or passes for something else, is
  marked with ⟦ ⟧. Letters that run from right to left can make Teams show what is around them in another order, so the card says when a
  command has any. Of one that is over 4,000 characters long you see the beginning, how much more there is, and where to read it.
- **What you write while a prompt is open** says what to do instead: the prompt is denied, and your words are passed on. A bare yes or no
  does nothing. If you reply to another message instead, your
  words are about that one: they are passed on, and the prompt stays open.
- **A question** is answered with a button, a form in its card, or in your own words in the thread. A form that asks several things wants
  its buttons: what you write while it's open goes nowhere, and the bot says so.
- **Write `stop`** to stop what it's doing.
- **Only your words are passed on**, no pictures or files of yours, and not what you change in a message afterwards.
- **Your computer has to be awake.** Teams doesn't keep what you do for it: if it was away, write or tap again.

## Pictures, films, files and artifacts

Of what the tool sends you, pictures and text show in Teams:

- **A picture** shows if it's a PNG, JPEG or GIF of up to 1 MB and 1024 pixels. A larger one goes as a smaller copy if your computer is a Mac,
  unless it's so long that nobody could read it then.
- **A text file**, such as a report, is posted as text, if it isn't longer than an answer may be.
- **An artifact** is its title, as a link to its page.
- **A film or any other file** is a line with its name: "Claude sent film.mp4 (12 MB). It's on your computer and in the slash-rc app." So is a
  picture that is too large. For files, Teams would ask you each time and put them into your OneDrive.

There's nothing to set up for this, also if you have had the bot for longer. It follows Microsoft's documentation, and hasn't been tried with
the real Teams yet.

## What the bot may do, and why

| It can | Because |
|---|---|
| Get what you write to it and which button you press, in your private chat with it | That is how you answer |
| Write there, and change its own messages | That is how you see your session |
| Look you up in the list of who is in that chat: name, sign-in name, organization | To be sure that you aren't a guest. slash-rc keeps your name and your ids, not the sign-in name |

It asks for nothing else: no other chats, no channels, files, mail or calendar.

## Who can read it

**Microsoft, and whoever runs your organization's Teams.** Messages and cards in a chat with a bot are kept in your mailbox, and admins can
search them. Your organization may keep them after you delete them. Nothing there is encrypted end to end. So:

- What a tool prints, such as a file or a log, never goes there. What it sends you does. With `"chat": { "show": "all" }` in
  `~/.slash-rc/config.json`, so do one line per step and the pictures that it looks at.
- Secrets are never asked for there.
- A notification is meant to say only that there is an answer ("Claude answered.") or a picture, or that a request is waiting. Microsoft doesn't say
  for sure what Teams shows of a card. A session's first message has to be ordinary text, so its notification can show the session's title
  and folder. Your phone's settings can hide all of this while it is locked.

On this computer, `~/.slash-rc/chat-teams.json` has the bot's keys, your name and ids, which thread belongs to which session and, until the
thread is closed, the session's title and folder. Some tools make the title from what was said. Only you can read it, and no message is in it.

## When it doesn't work

`~/.slash-rc/slash-rc teams` in a terminal says how things are.

| It says | Do this |
|---|---|
| Microsoft doesn't accept the bot's secret | Secrets run out. `teams app auth secret create` makes a new one, and `~/.slash-rc/slash-rc teams setup` takes it. You stay paired |
| Teams doesn't let this bot connect | `teams app update <app id> --messaging-mode socket`, wait a minute, then `/slash-rc teams` again. If it was on all along, your organization doesn't have the preview, or Microsoft has ended it |
| This bot has too many connections open | Another computer uses the same bot. Make one for each |
| Teams didn't say whether you belong to this organization | Write again in a minute. If it goes on, slash-rc can't tell members from guests there, and won't let anybody in |

Behind a firewall, the computer has to reach `login.microsoftonline.com`, `*.botapi.skype.com`, `*.service.signalr.net` and
`smba.trafficmanager.net`, all on port 443.

## Removing it

1. `~/.slash-rc/slash-rc teams forget` ends all sharing there and deletes the bot's keys, who was paired and which threads there were.
2. In Teams, *Apps > Manage your apps*: remove slash-rc.
3. At [entra.microsoft.com](https://entra.microsoft.com), *Entra ID > App registrations > slash-rc > Delete* ends the bot's secret for
   good. This can need an admin.

What was said stays in the chat, for as long as your organization keeps chats.

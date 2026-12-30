# One bot for a whole company

To share sessions in a chat app, everybody needs a bot of their own, and for Google Chat a Google Cloud project as well. With a **hub**,
one person does that once, for everybody: one bot, and one small server that the company runs. All others type a command and a number.

It works with [Google Chat](chat-gchat.md), [Slack](chat-slack.md), [Microsoft Teams](chat-teams.md), [Discord](chat-discord.md) and
[Telegram](chat-telegram.md). Their pages say what a session looks like in the chat, and with a hub it looks the same.

**It is new.** It was tested against stand-ins for Google Cloud and the chat apps, and hasn't been tried with the real ones yet.

[Is it for you?](#is-it-for-you) · [Setting it up with Google Chat](#setting-it-up-with-google-chat) ·
[For everybody who uses it](#for-everybody-who-uses-it) · [Looking after it](#looking-after-it) · [How it works](#how-it-works)

## Is it for you?

**You have to trust whoever runs the hub with every computer that is linked to it.** All that is said passes through the hub, and each
computer goes by what the hub says about who wrote or pressed something. So whoever controls it can read everybody's sessions, write to
them, and answer a prompt in anybody's name: have a command run on that person's computer that they never saw. That works while a session
is shared, and only then. It goes for everybody who may change the hub's server, its Google Cloud project or the code it runs, so let that
be the few people who look after those computers anyway.

| Who | What they can see and do |
|---|---|
| The chat app's company, and whoever runs your workspace there | Read all of it, as with a bot of one's own |
| Whoever runs the hub | Read all of it, write to every session that is shared at that moment, and answer prompts there |
| Colleagues | Nothing of each other's. Everybody has a private chat with the bot, and each computer is linked to one person |
| Somebody on the internet who knows the hub's address | See the bot's name, your domain and whether it works. By typing wrong numbers they can keep new computers from being linked for a while, though not at an address where a linked one is connected. Opening many connections doesn't do that: whoever comes next gets in |

**What the hub keeps** is a small file for each linked computer: the person's id in the chat app, the computer's name and key, and the
date. A computer's name often has its owner's in it. There are no messages, files, titles or addresses, and the hub's own log has events and counts
only. Google Cloud Run, though, writes down each connection by itself, with the address that it comes from: where everybody's computer is,
and when. The script below has Google leave that out, and says so if it can't.

**Pictures and files** that a tool sends go through the hub's memory and never onto its disk. All that belong to one message can have 8 MB
together. A larger picture goes as a smaller copy if the person's computer is a Mac. Of anything else that is larger, the chat has a line with
its name, and it stays on their computer.

**What it costs** doesn't depend on how many people use it. The hub has to run day and night, because it holds the connections.

| Where it runs | A month | |
|---|---|---|
| Google Cloud Run | About $45 | What [the script below](#setting-it-up-with-google-chat) sets up. Google looks after the server and its certificate |
| A small virtual machine, such as Google's e2-micro | About $10, or $4 in the three US regions where Google gives one away | [With Docker](../hub/README.md#on-a-server-of-your-own). You look after it, and it needs a name of its own, such as `hub.example.org` |
| A server that you have | Nothing | The same |

These are Google's prices of 26 December 2026: [Cloud Run](https://cloud.google.com/run/pricing) with one CPU and 512 MB in us-central1,
[machines](https://cloud.google.com/products/compute/pricing/general-purpose) and
[their addresses](https://cloud.google.com/vpc/network-pricing). What else the script uses comes to less than a dollar.

**While the hub is down**, sessions go on, and prompts can be answered at the computer as ever. What people write in the chat meanwhile isn't
passed on later. Once the hub is back, the bot tells them so, except in Teams, which doesn't keep it.

About 800 computers can share sessions at the same time, and one person can link ten.

## Setting it up with Google Chat

On Google Cloud the bot needs no key that somebody could copy. You need:

- **Google Workspace**, on a Business or Enterprise plan. Google has no bots like this for personal accounts.
- **A Google Cloud project for nothing else**, with a billing account, and the role *Owner* in it. *Editor* isn't enough.

Then:

1. Make [a project](https://console.cloud.google.com/projectcreate), and
   [give it a billing account](https://console.cloud.google.com/billing/projects).
2. Choose that project at the top of the [Google Cloud console](https://console.cloud.google.com). Only then open **Cloud Shell**, the
   button with `>_` at the top right. Paste this and press Enter:

   ```sh
   git clone --depth 1 https://github.com/30h3/slash-rc && bash slash-rc/hub/google.sh
   ```

3. It asks who may find and use the bot. A Google group is best, such as `developers@example.org`: whoever you put into it later can use
   the bot as well. Press Enter if it's only you for now. The rest takes about five minutes.
4. Once it says Done, [link your own computer](#for-everybody-who-uses-it).

The script runs with your rights, in Google's own terminal, and it is [there to be read](../hub/google.sh). You can run it again at any time. It makes:

| | |
|---|---|
| **A queue** | Google Chat puts into it what people write and press. Nobody else may, because whatever is in there counts as theirs |
| **The hub** | One program on Cloud Run, always on. Anybody can connect to its address, since your computers have to, and it decides itself whom it lets in |
| **Its account** | It may read that queue and use that folder, and nothing else in the project |
| **A folder** | A bucket in Cloud Storage, for the files about linked computers |
| **A rule for Google's log** | It leaves out the connections to the hub, and with them from where everybody's computer connects |
| **An account that builds the hub** | From the files that you got from GitHub, whenever you run the script |
| **The bot** | It can be found by those you named, and only people at your domain can link a computer |

**Give nobody else a role in that project.** Whoever can put something into the queue can press Allow for others.

### For more people, or for everybody

Run the script again and name them: `bash slash-rc/hub/google.sh --who everybody@example.org`. A group can be as large as you like. If your
organization allows only listed apps from Google's Marketplace, though, Google takes no group here, and five people at most, until an admin
has put the app on that list.

If your people have addresses at several domains, add them all: `--domains example.org,example.net`.

### If Google refuses

- **"Your organization has a rule about who may be given access."** Organizations made since May 2024 have it: only their own people may be
  given a role. It can also leave out the account that Google Chat itself uses. The script says how whoever runs your organization's Google
  Cloud can make an exception for this project alone.
- **"This organization's administrator must allow users to install this Chat app"**: an admin turns on *Allow users to install Chat apps*,
  in the Admin console under *Apps > Google Workspace > Google Chat > Chat apps*.
- **"It hasn't reached Google Chat yet."** Above that is what the hub said, if it did. Its log is in the console under **Cloud Run**,
  `slash-rc-hub`, **Logs**.

## For everybody who uses it

Something to pass on:

> 1. [Install slash-rc](https://github.com/30h3/slash-rc#install), and type `/slash-rc gchat` in a session. In Codex it's `$slash-rc gchat`.
>    The first time, it says that nothing is set up yet.
> 2. In [Google Chat](https://chat.google.com), choose **New chat**, type `slash-rc`, choose the bot and send it: hello. It answers with a
>    number, and with a line for a terminal: `~/.slash-rc/slash-rc gchat join https://…`
> 3. Paste that line into a terminal and type the number there. It shows whose number that is. Answer `yes` if that's you.
> 4. Type `/slash-rc gchat` in the session again. It appears in the chat, as a thread.
>
> Only ever type a number that the bot gave you, in your own chat with it. Whoever's number you type gets to see and steer what you share.

Send the bot `link` for another computer, and `unlink` for a list of yours, or with a computer's name to take that one away.

**If you manage people's computers**, put the hub's address into `~/.slash-rc/config.json` there. Then nobody needs a terminal:
`/slash-rc gchat` asks for the number, and `/slash-rc confirm <number>` in the session takes it.

```json
{ "chat": { "hubs": { "gchat": "https://slash-rc-hub-….run.app" } } }
```

## Looking after it

- **A new version.** In Cloud Shell, with the project chosen: `git -C slash-rc pull && bash slash-rc/hub/google.sh`. It knows what you told it
  before. For about a second there's no hub, and nobody has to do anything.
- **Who is linked.** `bash slash-rc/hub/google.sh list` shows every computer, and its person by the id that Google has for them.
  `bash slash-rc/hub/google.sh unlink <id>` takes one away within a minute.
- **When there's something to look into**, such as somebody who keeps trying numbers:
  `gcloud logging sinks update _Default --remove-exclusions=slash-rc-hub-requests`. From then on Google writes down each connection to the
  hub, with the address that it comes from. Running the script again ends that.
- **When somebody leaves**, nobody can write or press in their name once their account is gone. Take their computers away as well.
- **Whether it works.** `https://<the hub>/health` says `"state":"on"`.
- **If you think that somebody has got into it**, delete `slash-rc-hub` under **Cloud Run**. From then on nothing reaches anybody's computer.
- **To remove all of it**, delete the project: [IAM & Admin, Settings](https://console.cloud.google.com/iam-admin/settings), **Shut down**.
  On each computer `~/.slash-rc/slash-rc gchat forget` removes the rest.

With Slack, Teams, Discord or Telegram, or on a server of your own, [hub/README.md](../hub/README.md) goes on from here.

## How it works

The hub runs the same modules for chat apps that a computer has for a bot of one's own ([chat.md](chat.md)). It decides one thing: whose
something is. On each computer `lib/chat/hub.mjs` takes the module's place, and `lib/chat/bridge.mjs` goes on deciding everything else: who
is linked, what came too late, what came twice, and that only a button allows something.

### The connection

A computer connects to `wss://<hub>/v1` while a session is shared there or somebody is being linked, and for a moment when slash-rc starts, if a
thread still has to hear that it is over. The subprotocol is `slash-rc-hub.v1`.
Messages are JSON in text frames of at most 256 KB, uncompressed.

```
hub      → {"t":"hello","n":<random>}
computer → {"t":"sign","app":"gchat","key":<public key>,"sig":…}
hub      → {"t":"welcome","who":{"id","team"}|null,"about":{…},"limits":{…},"state":"on","renew":<ms>,"forms":<random>,"replies":true}
computer → {"t":"mine","threads":[{"ref","head"},…],"marks":[…],"asks":[…],"more":false}
```

`key` is an Ed25519 key that the computer has for this hub only. `sig` signs `"slash-rc hub v1"`, the hub's address as the computer knows it, the
app, `n` and `key`, joined with a zero byte. So it is good for one connection, to one hub. `who` is the person that the computer is linked to.

`mine` tells the hub what is this computer's in the chat: its threads and what they are called, and the marks and open requests that it had
before. The hub keeps none of that. After it was started again it learns it from here.

`forms` is there in Telegram and Discord, where what somebody has chosen in a form is only in the hub's memory until they send it. It is another
one each time the hub is started. Then the computer sends its open questions again as changes, and those forms start again. `replies` is
there if the chat app says which message a reply is to.

Before `renew` is over the computer opens the next connection. Once that is ready, events come over it, and the hub says `{"t":"old"}` on the
one before, which closes when its last answer has arrived. Cloud Run ends every connection after an hour at the latest.

`{"t":"state","state":"on"|"connecting"|"refused"}` says how the bot's own connection to the chat app is, whenever that changes. While it is
`refused`, or `connecting` for more than half a minute, no prompt waits for somebody there ([chat.md](chat.md#what-the-service-says-on)).
Somebody can have blocked the bot for a while. Once they write again, each of their computers that holds something back gets `connecting` and
`on` right after one another, and tries it at once.

`{"t":"unlinked"}` says that this computer was taken away.

### What a computer asks for

`{"t":"call","id":<128 random bits>,"do":…}` is answered with `{"t":"result","id":…}` and what came of it, or
`"error":{"code","retryMs","gone","never","lacks"}`, which mean the same as [in a module](chat.md#service).

| `do` | With | Gets |
|---|---|---|
| `open`, `post`, `edit`, `status` | What the module's method of that name takes. `open` has no person in it: it goes to the one that the computer is linked to. A card has to be one that [cards.mjs](../lib/chat/cards.mjs) makes: what isn't known there is left out, and if something is missing, or a button isn't the request's own, it is turned down. A `post` with files names their `parcel` | `ref`, or a list of them |
| `parcel` | `parcel`: an id for the files of one message. `of`: how many bytes they have. `at`, `data`: where this piece of them begins, and the piece in base64 | Nothing, but the answer only comes when it's time for the next piece |
| `drop` | `parcel`: files that aren't wanted any more, because the session is over | |
| `reply` | `event`, `text` | |
| `link` | `number` | `who`: whose number it is. Nothing is linked yet, and a number that was typed there before counts no more |
| `yes` | `who`: the `id` and `team` of whoever the person at the computer has said they are. `name`: the computer's | `who`: whom it is linked to now, which can't be anybody else. `name`: what it's called |
| `leave` | | |
| `anew` | | Somebody has just shared a session there, see below |

If the chat app says to leave somebody's chat alone for half a minute or longer, all of their computers do, until they write or press something
there or share a session.

If a connection breaks before the result is there, the computer asks again under the same `id`. The hub remembers for ten minutes what came of
each call, so nothing is posted twice. If the hub itself has died in between, Google Chat recognizes the call by its id; the other apps don't,
and there something can appear twice.

Files go ahead of their message, in pieces of 48 KB, so that everything else gets its turn in between. The hub has them in its memory until the
message is there, or until nothing has come of them for five minutes. If it doesn't have them (`NO_PARCEL`), because it was started again, say,
the computer sends them once more, and asks for the message under the same `id`.

### What a person does

`{"t":"event","id","kind":"message"|"press"|"stop","age","until","after","thread","about","flat","who",…}`. The computer answers
`{"t":"got","id"}` at once and `{"t":"done","id"}` when it's through. An event is sent once. If no `got` arrives, the person hears that it
isn't clear whether it got there. `age` is how long ago it was, and `until` how long ago it was at least, where the app's times don't say it
exactly. `after` is the module's: how long a message had been there when they pressed, or 0 if they can't have seen it when they wrote. All
of them are in milliseconds, so the clocks needn't agree. A thread or a message that isn't this computer's is called `"-"`.

An event goes to the computer whose thread it is in, or else whose message or request it is about. Outside of any thread, it goes to the only
one that is connected. A computer that was there a moment ago gets 15 seconds to come back, and 45 when the hub has only just started. What one
person does gets there in the order in which they did it. Only what is for another computer doesn't wait for it.

### References

What a computer gets as the reference of a thread or a message is the chat app's own, with 22 characters in front: a mark, made with a secret of
the hub's from the app, the person, the computer and the reference. The hub checks it each time. So a computer reaches nothing that it wasn't
given, and the hub needn't remember what it gave.

### One hub at a time

When a hub starts, it writes its name into its folder. The one before it sees that within five seconds, finishes what it's doing and says so
there, and only then the new one begins. Two at once would each get half of what people write.

### What it has to withstand

| | |
|---|---|
| **Somebody who tries numbers** | A number has six digits and works for ten minutes, on one computer. After three wrong ones a computer has to start again, and all together have 30 wrong ones in ten minutes, nine from one address. An address from which a linked computer is connected doesn't share those 30 |
| **Somebody who sends you their number** | The computer shows whose it is and asks. slash-rc takes a `yes` only from somebody who types it there, and neither from what an AI tool says nor from a command that it runs. Limit: an agent that you let run any command as you, unattended, can do whatever you can on that computer, and no program of the same user's can prevent that. The bot says which computer was linked, and how to undo that |
| **A computer that somebody has got into** | It reaches its own person's chat with the bot, and its own threads there. What it posts can only look like what every computer posts, and none of that takes the hub long |
| **Somebody who writes to the bot all day, or whose computer does** | Each person has a limit, and so has each of their computers. Only in Slack can one slow down others, because it lets a bot change no more than about 50 messages a minute. There, people take turns, and every other turn is for what says that a request is over, if there is something like that. What waits is what the first message of a thread says, such as “Working”, and what is added to an answer |
| **Large files** | All of them together take up 24 MB of its memory at most, and one person's half of that. After 3 MB a computer's go at 192 KB a second, and one that doesn't keep to that is cut off. So the 384 MB that the hub has [with Docker](../hub/README.md) are enough |
| **A page in a browser** | Whatever has an `Origin` is refused |
| **Floods** | Nothing is allocated before a limit was checked: connections, bytes, calls, what waits to be sent. When too many haven't said who they are, or aren't linked, the oldest from the network that has the most of them makes room for whoever comes next. A computer where a right number was typed keeps its place |
| **A chat app that repeats itself** | An event has the same id each time, also after the hub was started again |

| Close code | |
|---|---|
| 1000 | Not needed any more |
| 1013 | Full, or too long without being linked, or another one that isn't linked needed the place. When all connections are taken, the answer is HTTP 429 instead |
| 4400 | A message that isn't one of these, or not now |
| 4401 | The signature is wrong, most often because the hub has another address by now |
| 4404 | This hub has no bot in that app |
| 4410 | Another hub is taking over: come back in a moment |
| 4429 | Sent too much |

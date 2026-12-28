# The hub

One chat bot for a whole company. [docs/chat-hub.md](../docs/chat-hub.md) says what it is, **who can read what and what whoever runs it could
do**, what it costs, and how to set it up for Google Chat on Google Cloud: one script does all of it there, and you need nothing from this page.

This page is for running it anywhere else, or with another chat app.

## On a server of your own

It takes a server with Docker that the internet can reach on ports 80 and 443, and a name that points at it, such as `hub.example.org`. The
hub itself needs about 30 MB of memory, and more while pictures and files go through it: `hub.yaml` lets it have 384 MB. When six people sent
files without a pause, it took 260 at most, measured on a Mac.

```sh
git clone https://github.com/30h3/slash-rc && cd slash-rc/deploy/compose
echo HUB_HOST=hub.example.org > .env                                              # your name for it
docker compose -f hub.yaml build
docker compose -f hub.yaml run --rm hub hub/src/main.mjs account slack            # or gchat, teams, discord, telegram
docker compose -f hub.yaml up -d
curl https://hub.example.org/health                                               # "state":"on"
```

`account` goes through making the bot with you, as `slash-rc slack setup` does for a bot of one's own, and keeps its keys in the hub's volume.
Where it says that each computer needs a bot, this one is for all of them. For several chat apps, run it once for each, and then
`docker compose -f hub.yaml restart hub`. The picture for the bot is `web/icon-192.png` in the repository.

Then tell people to install slash-rc and to write to the bot: [For everybody who uses it](../docs/chat-hub.md#for-everybody-who-uses-it). In Slack
that is `/slash-rc slack`, and so on.

If the server only has an IPv4 network for its containers, which is Docker's default, publish an A record and no AAAA record. Otherwise
everybody who comes over IPv6 looks like one visitor to the hub's limits.

| | What to know |
|---|---|
| **Slack** | Every full member of the workspace can use the bot, guests can't. Slack allows about 50 changes to messages a minute for the whole bot. People take turns, and every other turn is for what says that a request is over. So with many sessions at once the rest lags behind: what the first message of a thread says, such as "Working", and what is added to an answer that is there already. New messages wait for none of that |
| **Google Chat** | Only the person who ran the setup's script finds the bot. In the project, open **Google Chat API**, **Configuration**, **Visibility** and enter your group. On a machine of Google's you can do without a key, see `GCHAT_PROJECT` below |
| **Microsoft Teams** | A beta on two previews of Microsoft's, for developing and testing only. Don't rely on it for a company yet. People need the link from step 4 of the setup, and permission to add apps |
| **Discord** | People have to be in the server with the bot, and get their number with `/pair`. Whoever may manage threads there can read all of them |
| **Telegram** | Anybody can write to a bot there, so `HUB_PEOPLE` has to say who may link a computer. A locked phone can show what is in a prompt: [how to stop that](../docs/chat-telegram.md#who-can-read-what) |

**A new version**: `git pull && docker compose -f hub.yaml up -d --build && docker compose -f hub.yaml restart caddy`. People's computers come back
by themselves. In Telegram and Discord, questions that somebody has half filled in start again.

**Without Docker**, with Node 24.24, 26.15.1 or later and a proxy in front of it: strangers reach this one, and older ones have [known holes](https://nodejs.org/en/blog/vulnerability). There is nothing to install:

```sh
HUB_URL=https://hub.example.org HUB_STATE=/var/lib/slash-rc-hub BIND=127.0.0.1 TRUSTED_PROXIES=127.0.0.1 CLIENT_IP_HEADER=x-forwarded-for \
  node hub/src/main.mjs
```

The proxy has to do HTTPS, pass on WebSockets, and put the address it sees into that header instead of what a client claims. If it ends
connections after a time, `RENEW_MINUTES` has to be shorter than that.

## Settings

All of them are environment variables. With something missing or malformed the hub doesn't start, and says what it is.

| | |
|---|---|
| `HUB_URL` | The address that people's computers reach it at, `https://…`. If it changes, everybody has to link again |
| `HUB_STATE` | The folder for [what it keeps](#its-folder) |
| `HUB_ACCOUNTS` | The folder with the bots' keys, a file for each chat app. Without this, `accounts` in the folder above |
| `HUB_PEOPLE` | Who may link a computer, with commas: `ada@example.org` or `*@example.org` in Google Chat and Teams, `@ada` in the others. Without this, everybody who may write to the bot. Telegram needs it. It counts for new links only: `unlink` takes away what is there |
| `GCHAT_PROJECT` | On a machine of Google's, instead of a key: the id of the project with the bot. The machine has to run as an account that may read the subscription `slash-rc-hub` there, with the scopes `chat.bot` and `pubsub` |
| `GCHAT_DOMAINS`, `GCHAT_NAME` | With that: whose people the bot answers, such as `example.org`, and what the bot is called |
| `BIND`, `PORT` | Where it listens: `0.0.0.0` and `8080`, if they aren't set |
| `TRUSTED_PROXIES`, `CLIENT_IP_HEADER` | Which addresses may say what a client's address is, and in which header. On Cloud Run it needs neither |
| `RENEW_MINUTES` | How long a connection lasts before the next one takes over. 50, if it isn't set, because Cloud Run ends them after 60 |
| `LIMIT_FILE_MB` | How many MB the files of one message can have together: 8, if it isn't set. They are in memory only, never on the disk. With 0 they stay on people's computers, and the chat has a line with their names. For more than 12, `LIMIT_FILES_MB` has to go up as well: that's for all files at one moment, 24 if it isn't set, and one person can have half of it. The hub needs more memory then |
| `LIMIT_…` | Limits, such as `LIMIT_COMPUTERS_PER_PERSON=10`. [config.mjs](src/config.mjs) has all of them, and what they are for |

## Looking after it

```sh
node hub/src/main.mjs list            # every linked computer. With Docker: docker compose -f hub.yaml run --rm hub hub/src/main.mjs list
node hub/src/main.mjs unlink <id>     # take one away
```

It needs `HUB_STATE` to be set, and the hub can go on running: it notices within a minute.

**Its log** has a line of JSON for each event. There is never a word, a name, an address or anybody's id in it. Where one computer is the reason,
it says which, by the number that `list` has for it.

**What is in front of the hub** sees from which address each computer connects, and when: where everybody is, more or less. Caddy, as it is
set up here, writes none of that down. Google Cloud Run does by itself, and `hub/google.sh` has Google leave it out. A proxy of your own may
have a log, too.

**`/health`** says for each chat app what the bot is called, where, and how things are: `on`, `connecting`, or `refused` if the app doesn't take
the bot any more. Why, and what to do, is in the log. Most often its keys don't count any more: run `account` again, and start the hub again.
What is put right in the chat app, such as a permission, the hub notices by itself within ten minutes. Until then people's computers say that
it's up to whoever runs the hub.

### Its folder

| | |
|---|---|
| `secret` | What references are signed with. With another one, nothing that people's computers know is worth anything |
| `<id>.json` | A linked computer: the app, the person's id and workspace there, the computer's name and public key, and since when |
| `at-work.json`, `replaced.json` | Which hub is at work, so that there's only ever one. A second one with the same folder takes over from the first |
| `accounts/` | The bots' keys. Whoever has one can be that bot |

Nobody but the hub should be able to read it. If it is lost, make the accounts again, and people link their computers again.

**Never run two hubs with different folders for one bot.** Each would get half of what people write.

## Working on it

`src/hub.mjs` has the server and its connections, `src/bot.mjs` what belongs to whom, `src/state.mjs` the folder, `src/config.mjs` the settings.
[docs/chat-hub.md](../docs/chat-hub.md#how-it-works) has the messages. `lib/chat/hub.mjs` is the other end, on people's computers.

The tests are `test/hub*.test.mjs`: whose something is, what breaks, and running it; every scenario of the chat bridge's own tests with a hub in
between; the real modules for the chat apps against their stand-ins; and `google.sh` against a `gcloud` that isn't one.

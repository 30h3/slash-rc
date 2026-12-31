# slash-rc

Control your AI sessions from anywhere. Type `/slash-rc` in the AI tool on your desktop or server, and the session you already have open is on your phone, or in the chat app you use anyway: read along, send messages, answer permission prompts and questions, and stop it. The window on your computer keeps working as before, and either side can answer.

It is open source (MIT), and works with whatever model and provider your tool runs on. At home and in a chat app it needs no account.

<p>
  <img src="docs/screens/session.png" alt="A session on the phone: messages, a tool call and Claude's reply" width="250">
  <img src="docs/screens/permission.png" alt="A permission prompt on the phone with Allow and Deny" width="250">
  <img src="docs/screens/question.png" alt="Claude asking a multiple-choice question on the phone" width="250">
</p>

More: [the pairing page on the computer](docs/screens/pair-page.png), [a wide screen](docs/screens/desktop.png). The conversation in these pictures is made up.

slash-rc is an independent project. It isn't made by or affiliated with the makers of the tools and chat apps it works with.

## Where you run it

| | Put it in | Type |
|---|---|---|
| **Claude Code** | [Install](#install) | `/slash-rc` |
| **[Claude's desktop app](docs/claude-desktop.md)**, in its Code tab | The same | `/slash-rc`. New, and tried in the app itself by one person so far |
| **[Codex](adapters/codex/README.md)**, in a terminal and in the ChatGPT app on a Mac | `git clone https://github.com/30h3/slash-rc`, then `node slash-rc/bin/slash-rc.mjs install codex` | `$slash-rc`. The ChatGPT app is new, and one person has tried it there so far |
| **[OpenCode](adapters/opencode/README.md)** | `opencode plugin add github:30h3/slash-rc` | `/slash-rc` |
| **[GitHub Copilot CLI](adapters/copilot/README.md)** | `copilot plugin marketplace add 30h3/slash-rc`, then `copilot plugin install slash-rc@slash-rc` | `/settings experimental on` once, then `/slash-rc` |
| **[Antigravity CLI](adapters/antigravity/README.md)** | `git clone https://github.com/30h3/slash-rc`, then `node slash-rc/bin/slash-rc.mjs install antigravity` | `/slash-rc`, and yes to its `bell.sh`. A prompt opens where you last were, and a key brings it from your phone to the computer |
| **[Hermes Agent](adapters/hermes/README.md)** | `git clone https://github.com/30h3/slash-rc`, then `node slash-rc/bin/slash-rc.mjs install hermes` | `/slash-rc` |
| **[OpenClaw](adapters/openclaw/README.md)** | `openclaw plugins install git:github.com/30h3/slash-rc@v0.6.0` | `/slash-rc` |

Each name leads to a page that says what works there, what doesn't, and what it was tried with. Once slash-rc has run on a computer, `~/.slash-rc/slash-rc install codex` puts it into another tool there. This page describes Claude Code in a terminal; what it says about phones, Cloud and chat apps goes for every tool.

## Where you control it from

What works without [slash-rc Cloud](#slash-rc-cloud), and with it:

| | Without Cloud | With Cloud |
|---|---|---|
| **Your phone, at home with your computer** | Works | Works too |
| **Your phone, anywhere else** | Only [over your own VPN](#away-from-home) | Works |
| **Your phone, and a session on a server** | Only [over your own VPN](#on-a-server) | Works |
| **Slack, Teams, Google Chat, Discord or Telegram** | From anywhere, and for a server too. New, and not tried with the real services yet | Not needed |

A phone can't connect to a rented server or to a workspace in the cloud directly: slash-rc refuses every request that comes from the internet. So `/slash-rc` alone shares nothing on one. It says why, and what works from there.

What to type, and who can read along:

| | Type | Who else can read it | State |
|---|---|---|---|
| **Your phone, at home** | `/slash-rc` | Nobody | Works |
| **Your phone, over your own VPN** | The same, with WireGuard or Tailscale: see [away from home](#away-from-home) | Nobody | Works |
| **Your phone, anywhere** | `/slash-rc cloud`, or one tap in the iPhone app at home. Computer and phone both connect out to a relay. No VPN, and no port to open to the internet | Nobody, the relay included. You trust whoever serves the app | A free beta, and you sign in with GitHub. Or through a relay that you run yourself, without an account: see [slash-rc Cloud](#slash-rc-cloud) |
| **[Slack](docs/chat-slack.md)** | `/slash-rc slack` | Slack, and whoever runs your workspace | New. Not tried with the real Slack yet |
| **[Microsoft Teams](docs/chat-teams.md)** | `/slash-rc teams` | Microsoft, and whoever runs your organization's Teams | New, and built on two previews of Microsoft's. Not tried with the real Teams yet |
| **[Google Chat](docs/chat-gchat.md)** | `/slash-rc gchat` | Google, and whoever runs your organization's Workspace | New. Not tried with the real Google Chat yet |
| **[Discord](docs/chat-discord.md)** | `/slash-rc discord` | Discord, and whoever runs the server | New. Not tried with the real Discord yet |
| **[Telegram](docs/chat-telegram.md)** | `/slash-rc telegram` | Telegram | New. Not tried with the real Telegram yet |

The phone needs no app from a store: the web app comes from your computer, or from the server you use for Cloud. There is also [an iPhone app](ios/README.md) that does the same without a browser. It's new, and it isn't in the App Store: you build it yourself, with a Mac. On a real iPhone it has paired at home, sent messages and allowed commands, and one tap has joined it to a relay on the internet: messages, an answered question, pictures and films came through. The rest has only been tried in Apple's simulator.

In a chat app, a session is a thread with a bot of your own. Your computer connects out to the chat app; nothing connects to your computer. The first time, the command tells you how to set the bot up. A company can run [one bot for everybody](docs/chat-hub.md) instead, so that nobody else has to set one up.

## Why it exists

Claude Code's own Remote Control (`/remote-control`, alias `/rc`) needs a claude.ai sign-in on a paid plan. Its [documentation](https://code.claude.com/docs/en/remote-control) says that API keys aren't supported, and neither are Bedrock, Google Cloud, Foundry or a gateway in `ANTHROPIC_BASE_URL`. So once Claude Code runs on another provider, there is no official way to reach it from a phone. Other tools have a way of their own, or none; slash-rc is the same one for all of them.

Other open-source tools start sessions through a wrapper of their own. slash-rc works with the window you already have open: nothing about how you start or use your tool changes.

## What works

In Claude Code in a terminal, that is. For [Claude's desktop app](docs/claude-desktop.md#tried-with), the other tools and the chat apps, see their own pages. Most of what was tried for the desktop app was tried with a stand-in for it, and the main steps once in the app itself.

Checked on 2026-12-31 with version 0.6.0, and *Claude Code* on 2026-12-29 with 0.3.0, except where a line says otherwise. *Script*: automatic tests with a real daemon. *Browsers*: the real app in Chromium and in WebKit, the iPhone's engine, at phone, tablet and desktop size. *Claude Code*: real sessions on 2.1.248, 2.1.296 and 2.1.358 on macOS, with a scripted model. **On a real iPhone**, the web app of 0.4.0 was paired through Cloud and used over mobile data, once; the iPhone app has been used for longer. Both have only been through a part of [the list for that](docs/iphone-checklist.md). [Everything that was and wasn't tested](docs/releasing.md#what-has-been-tested-and-how).

| Feature | How | Script | Browsers | Claude Code |
|---|---|---|---|---|
| Pairing at home | A QR code in the terminal; its link holds a key that works once, for 10 minutes, from your home network | Yes | Yes | Yes |
| Pairing through Cloud | The same, and you type the number your phone shows | Yes | Yes | Yes |
| Cloud by one tap in the iPhone app | **Use it away from home**: nothing to scan and no number. The computer's half is tested against a real relay, and on 2026-12-28 a real iPhone joined one on the internet this way | Yes | | |
| The conversation, live | Read from the session's transcript as it grows. After a lost connection only what changed is sent | Yes | Yes | Yes |
| Messages from the phone | Put into the session's own inbox: a new turn when it's idle, between two steps when it's busy | Yes | Yes | Yes |
| Pictures from the phone | A photo or a screenshot goes along with a message, an answer, or what to do instead. It stays on your computer for 7 days, and Claude looks at it without asking | Yes | Yes | Yes |
| What Claude shows you | Screenshots, films and files that it sends, pictures that it looks at, and pages that it publishes stand in the conversation. Films and files come once you tap: a film plays, text opens in the app, and anything else is saved. Films show how they begin if your computer is a Mac. Claude Code lets Claude send files [only in its desktop app and with Remote Control](https://code.claude.com/docs/en/tools-reference), and publish pages if you are signed in with a paid plan | Yes | Yes | On 2.1.358, pictures that it looks at, and pages from an MCP server. Not yet files that it sends |
| Permission prompts, plans, questions | The terminal shows its own dialog at the same time, and the first answer wins. Write instead of choosing, and the request is denied and Claude gets your words. What a subagent in the background asks for, it shows once somebody types there, or at once if no phone can be told | Yes | Yes | Yes |
| Stop | In tmux at once. Elsewhere at the next step, or at an open prompt | Yes | Yes | Yes |
| [What is connected](#what-is-connected) | **Connections** in the app: your phones and chat apps, and which session each of them gets. With Cloud, a phone of your own can end each of these | Yes | Yes | |
| Several computers in one app | With Cloud. Each is paired with a code of its own, and its sessions stand under its name | Yes | Yes | |
| [People who watch](#people-who-watch) | With Cloud, and an account for both. They see what you share and suggest; you send it or don't | Yes | Yes | |
| Models and commands from the phone | With Cloud, on a phone of your own, in Claude Code only: **Model** in the session's menu, and `/` in the box. `/clear` takes the phone along to the new session | Yes | Yes, with a stand-in for Claude Code | On 2.1.358 |
| Notifications on a locked phone | Web Push, over HTTPS only: with Cloud, not at home. No content, ever | With a stand-in for the push service | The settings | |

Version 0.1.0 was also used with DeepSeek V4.1 Flash through OpenRouter, and paired with a real iPhone on iOS 18.7, in a flow that has since been replaced.

## Requirements

- Claude Code 2.1.248 or later, on macOS or Linux. The plugin's tests pass on both. Claude Code itself was tried on macOS, and on Linux in a container.
  2.1.248 itself lists one of slash-rc's files as "failed to load": that one is only for newer versions, and everything else works
- Node 20 or later. If it is Node 26, 26.15.1 or later: [before that, it has a serious hole](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)
- For pairing at home: a phone on the same Wi-Fi

## Install

```sh
claude plugin marketplace add 30h3/slash-rc
claude plugin install slash-rc@slash-rc
```

A session that is open already gets it with `/reload-plugins`; nothing in it stops. [Claude's desktop app](docs/claude-desktop.md) has it from then on, too.

Or from a clone, without installing anything:

```sh
git clone https://github.com/30h3/slash-rc
claude --plugin-dir ./slash-rc
```

Start Claude Code inside tmux to get an instant Stop. [Updating and going back](docs/releasing.md#updating).

`examples/openrouter.sh` starts Claude Code on DeepSeek through OpenRouter with slash-rc loaded. It sets `ANTHROPIC_AUTH_TOKEN` itself, so a saved claude.ai login is never sent to OpenRouter, points every model slot at the same model, and gives the session a minimal environment, so the model can't read your other keys from its shell.

## First pairing

1. In the session, type `/slash-rc`. A QR code appears in the terminal, right under the command. In Claude's desktop app it's on a page that opens in the browser.
2. Scan it with the phone's camera.
   - **iPhone:** Safari opens slash-rc and shows how to add it to the Home Screen: Share in Safari's menu, View More, Add to Home Screen, Add. Open slash-rc from there and it pairs itself. (A Home Screen app keeps its own storage, separate from Safari, so the code is left for it.) **Use it in Safari instead** pairs Safari.
   - **Android and others:** the browser pairs at once. Add it to the Home Screen from the browser's menu if you like.
3. With Cloud, the phone now shows a 6-digit number. Type `/slash-rc confirm` and that number in Claude Code. Claude never sees it. Let in only a phone of your own: it can then see and steer what you share, allow commands, which run as you, and see, open and end everything else that is connected to the computer.

If the code doesn't scan, open the page Claude names (`~/.slash-rc/pair.html`). It has the same code, and a **Copy pairing link** button for the app's *This phone isn't paired* screen.

From then on, `/slash-rc` in any session makes that session appear on the phone. `/slash-rc pair` pairs another phone, `/slash-rc status` says what's running, `/slash-rc off` ends it for that session. With Cloud, another phone gets in without a code, too: sign in on it, and type the number that it shows on a computer or phone that is in already. Typed on a phone, it lets the new one in on each of your computers that is on.

## Away from home

At home, the app is never exposed to the internet: requests from a public address are refused at the socket, so even a router that forwards the port gives nothing away. **Never forward port 9480.** What is accepted: private network ranges, this computer, `100.64.0.0/10` (Tailscale and other VPNs), and IPv6 ULA and link-local.

Connect the phone to your own VPN first:

- **WireGuard on the router**: the phone gets an address on your network.
- **Tailscale**: the phone reaches the computer's 100.x address.

The app keeps its pairing per address, so open it at the address you paired at. With Tailscale, advertise your network as a subnet route so that address can be reached. A phone pairs from this computer's own network only, never through the VPN; `pairFrom` changes that.

### On a server

On a rented server, in a workspace such as Codespaces, or in a container of a cluster, there is no home network that a phone could be on. `/slash-rc` knows most of them, and shares nothing there. What works:

- **A chat app**, as in `/slash-rc slack`. The server only connects out.
- **slash-rc Cloud**, with `/slash-rc cloud`. It only connects out as well.
- **Your own VPN**, on the server and on the phone. With Tailscale, for one, let phones pair over it, in `~/.slash-rc/config.json`:

  ```json
  { "pairFrom": ["100.64.0.0/10"] }
  ```

  Then run `~/.slash-rc/slash-rc restart`. From now on `/slash-rc` there shows a code for the server's address in the VPN. Leave port 9480 closed to the internet; slash-rc refuses requests from public addresses in any case.

If `/slash-rc` is wrong about where it runs, set `pairFrom` to the network that your phone and this computer are on, or to both if they are on two: then it goes by that. If your phone's has public addresses, as at some universities, put it into `allowFrom` as well, or slash-rc refuses the phone.

In a virtual machine, in WSL or in a container on your own computer, it can't tell whether your phone gets there. It shows a code, and says so.

## slash-rc Cloud

For reaching a session without a VPN. Your computer connects out to a relay while a session is shared with `/slash-rc cloud`, your phone connects to the same relay, and the two talk through an encrypted channel of their own (Noise, with keys that never leave the two ends). The relay sees which addresses connect, when and how much. It can't read a conversation, change one, or let a phone in. A session that Claude's desktop app closes counts as shared for another day, so that your phone can still say what happened: `~/.slash-rc/slash-rc status` lists it, and `off <id>` ends that at once.

It is off until you turn it on, and separate from `/slash-rc` at home: a session shared one way isn't shared the other way.

**In the [iPhone app](ios/README.md) one tap joins the two.** At home, **Use it away from home** lets that iPhone in here as well, with nothing to scan and no number to type. From then on it sees every session that you share with `/slash-rc` from anywhere, and nobody else sees more than before. `/slash-rc cloud off` in a session keeps that one at home, and **Turn off** in the app ends it. While it is on, your computer is connected to the relay for as long as something is shared at home. [Why only that app has it, and what it trusts](docs/cloud/threat-model.md#one-tap-in-the-iphone-app).

**Nothing needs setting up.** The first `/slash-rc cloud` shows a code and the two words that your computer is called by. Scan it with your phone's camera, sign in there with GitHub, and add the computer. Then type the number that your phone shows, once. The computer needs no browser for that, so it is the same on a server or over SSH. Under the code there is a link as well, for signing in on any other device. `/slash-rc cloud leave` takes the computer out of the account again. [Accounts](docs/accounts.md) says what is kept, and who learns what.

- **It's a free beta**, run by 30h3 LLC, with short [terms](https://slash-rc.ai/terms) and a [privacy page](https://slash-rc.ai/privacy). Places are limited for now
- **Or run it yourself**, without an account: the relay and the app, on [one small server](docs/cloud/self-hosting.md) or on [Kubernetes](docs/cloud/operations.md), with both addresses in `config.json`
- **Your computer has to be awake and online.** There is no copy of the session anywhere else
- **You trust whoever serves the app.** The encryption keeps the relay out, but the app's code comes from a web server, and changed code could read what the phone shows. Host it yourself if that is too much. [Who can see and do what](docs/cloud/threat-model.md)
- **Several computers in one app.** Scan a code from each of them. Each has keys of its own, and nothing that you do for one goes to another. The page that your computer serves at home shows that computer alone
- **No independent security review** so far

`/slash-rc cloud off` stops sharing the session that way. `~/.slash-rc/slash-rc cloud off`, in a terminal, cuts off everything that goes through Cloud, and turns **Use it away from home** off for every iPhone. What is still shared then, at home or in a chat app, stays out of Cloud until you type `/slash-rc cloud` there.

## What is connected

The app's second tab, **Connections**, shows each computer, and under it the phones and the chat apps that are connected to it, with the sessions that each of them gets. The menu of a session begins with where that one is open.

- **With Cloud, on a phone of your own**, you can end each of these: remove another phone, disconnect a chat app, or end a session there or on your phones. You can also open a session in a chat app that lets you in already. Before something ends, the app says what follows, and asks.
- **You say that a phone is your own with a number** that it shows and that you type at the computer, as you do when you pair it through Cloud. A phone that an older version let in has a button for that, named after your computer: **Manage studio from this phone**. [What that keeps out, and what it doesn't](docs/cloud/threat-model.md#a-phone-of-your-own).
- **Without Cloud** the app shows your computer and the phones that are paired with it at home. It can stop sharing a session and unpair itself. For the rest there are the commands at the computer.
- **A computer is connected to Cloud only as long as something is shared through it.** When it isn't, the app shows what it heard last, and offers nothing that couldn't be done just then.

The iPhone app has it, too, from the next build on. So far that has been tried on a simulated iPhone only.

## People who watch

You can share a session with somebody else. They get it from then on, or with everything so far, and can't send, allow or stop anything. That takes slash-rc Cloud, and an account for both of you.

In the web app, and in the iPhone app from version 0.6.0 on. New, and tested with browsers, a simulated iPhone, a relay and an account service on one computer, not yet between two people.

1. Under **Connections**, then **People**, each of you picks a user name, and one asks the other to connect.
2. Their phone shows a 6-digit number: they tap you there, then **Show a number**. Take it from them in person or on the phone, tap them on yours, and type it under **Let bob in**. That is once for each phone.
3. The button at the top of a session shares it, and ends that again. So does the end of the session. The line below its name says who is watching.
4. What they suggest comes up as a card in the session. It goes to the tool only if you send it, as theirs or as yours.

At the computer: `/slash-rc confirm @bob 482913`, `~/.slash-rc/slash-rc share <id> @bob` (`… @bob everything` with what was said before), `unshare`, and `status`.

**They read whatever the tool prints from then on.** [What a guest can and can't do](docs/cloud/threat-model.md#people-you-share-with).

## Notifications

With Cloud, turn them on in the app's settings; on an iPhone the app has to be on the Home Screen. Your computer sends them to the push service of the phone's browser, and all they ever say there is "A session needs your attention.", or "Someone shared a session with you." on the phone of a guest. The first one goes out when nobody has answered for 10 seconds, and when somebody suggests something while none of your phones has the app open.

Browsers allow this only over HTTPS, so the web app at home can't have it. There, notices show while the app is open. The [iPhone app](ios/README.md) will have it at home as well, through [a small server that learns nothing about your work](docs/push.md). If you want more, `notify.ntfy` posts "Claude Code needs your attention." to an [ntfy](https://ntfy.sh) topic: whoever runs that server or knows the topic can read it.

## Security model

This is about the app at home. For Cloud, see its [threat model](docs/cloud/threat-model.md); for a chat app, "Who can read what" on its page. [What is kept where, and for how long](docs/privacy.md). [Reporting a problem](SECURITY.md).

- **Pairing:** the QR code's link carries a one-time id and a 256-bit key in its fragment (`#p=…`), which a browser never sends over the network. It works once, for 10 minutes, from the home network. The phone proves that it has the key by sealing its request with it, and the answer, sealed under the same key, gives the phone a key of its own. The page with the code is a local file that only you can read, and is deleted once used.
- **Phone keys:** each paired phone has its own 256-bit key, in its browser's storage and in `~/.slash-rc/devices.json` (0600, in a 0700 folder). Failed attempts are limited per address (10 in 10 minutes).
- **Removing a phone:** `~/.slash-rc/slash-rc devices` and `~/.slash-rc/slash-rc unpair <id>`, on each computer that it was paired with. Or **Unpair** on the phone itself. Or, with Cloud, on another phone of your own, under [**Connections**](#what-is-connected).
- **Transport:** plain HTTP, with everything after the app's own files sealed: ChaCha20-Poly1305 (RFC 8439), a random nonce per message. Each request carries its method, the phone's clock and a fresh id, bound to its path; the answer is bound to that id, and each event to its stream and numbered. An id is refused a second time, and so is a request more than 5 minutes off the computer's clock. Someone listening on your network sees that the two talk, when and how much, never what, and can't replay or change a request.
- **What that doesn't cover:** the app's own files come over plain HTTP. Someone who can alter traffic on your network, not just listen, could serve your phone a changed app that reads its key. Over a VPN such as WireGuard or Tailscale, that part is encrypted by the VPN.
- **What a phone can do:** see the shared session's whole conversation, tool output included, and get the files that the tool sent; send messages, with pictures if you like; answer the prompts that are open; stop. **So it can have the tool run a command and allow it, and that runs as you:** whoever has such a phone unlocked can do on your computer whatever you can. By a request of its own it can't reach a session that isn't shared, run a command or pair another phone. "Allow for this session" never writes to a settings file. Pair only phones of your own.
- **Old and repeated actions:** a decision counts once, for the prompt it was made for, while that prompt is open. Nothing is queued on a phone that is offline, and no timeout or reconnect ever allows anything. [How a phone stays in step](docs/sync.md).
- **On the computer:** the app doesn't work in a browser on the computer itself, and no phone pairs from there. A command of the model's may be allowed to read your files and to use the network without asking you, and could otherwise take a phone's place. Hooks talk to the daemon over a Unix socket that only you can open. Such a command may reach that too. So a request there to share a session or to let a phone in has to show that it can write in `~/.slash-rc`, which the command can't. Nor can it take the tool's place there, so what you send from a phone reaches the tool. In a session that is shared, it could still put made-up text or a made-up prompt on your phone: your answer would go back to it, and the tool would do nothing that you haven't seen and allowed. The daemon starts with a minimal environment, so it never holds the session's API key or inbox token. Its log has events, never keys, codes or text.
- **The app:** loads nothing from the internet. Its content security policy allows only its own files, with no inline script and no framing. A web page or an SVG that the tool sends is never opened there, only saved.
- **Messages from the phone** reach Claude through Claude Code's inbox, which labels them as coming from "another Claude session". When you type `/slash-rc`, Claude is told that messages with a random per-session code are yours. Other sessions don't know that code.

## How it works

```
 terminal: claude (your session, unchanged)
   │ hooks (plugin)                      ▲ inbox socket (CLAUDE_CODE_MESSAGING_SOCKET)
   │  PermissionRequest, PreToolUse,     │
   │  Stop, SessionEnd…                  │ courier: an async hook that stays running as a
   ▼                                     │ child of the session and posts the phone's messages
 slash-rc daemon ── Unix socket ─────────┘
   │  reads the transcript as it grows, holds prompts open until answered
   ├─▶ HTTP on your network or VPN, every call and event sealed ──────────▶ the app, served by this computer
   ├─▶ only with Cloud turned on: out to a relay, an encrypted channel ───▶ the app, served by app.<domain>
   └─▶ only with /slash-rc slack, teams…: out to that chat app ───────────▶ your chat with your own bot
```

Every other tool has an adapter in place of the hooks and the inbox: a small process that joins the tool's own session, and tells the daemon over the same socket what happens there. [What an adapter does](docs/harness.md).

- **Turning it on.** `/slash-rc` runs `slash-rc skill <session>`. That starts the daemon if needed, registers the session, and tells Claude the session's code. It does only what a person typed: Claude Code runs a hook for typed commands first, which leaves a ticket for this session and these words, and the command does nothing without one. Every hook exits in about 10 ms without starting Node while no session is shared, so the plugin costs next to nothing when it's off. Once slash-rc is uninstalled, the daemon ends by itself, or goes on from the copy that another tool has.
- **Messages from the phone** go to the session's own inbox, which exists on every provider. They are posted by the courier, a child process of the session: that is what lets Claude Code deliver them even in a session that bypasses permission prompts.
- **Prompts.** Claude Code runs the `PermissionRequest` hook beside its own dialog. When the terminal answers first, the transcript shows it, and the phone's prompt closes. For a subagent in the background Claude Code opens its dialog only after the hook. So the hook waits for a phone only while somebody could hear of it there, and lets go when somebody types in the session's terminal, for a second or two. One sign alone may be the terminal's own, such as that its window went to the back. On Linux it takes some ten seconds of typing: the system notes a key only every eight.
- **A refusal ends the turn**, as "No" does in the terminal: Claude waits for you to say what to do instead. Refusing a subagent ends that one, and Claude goes on.
- **Nobody needs slash-rc to be up.** A hook that can't reach the daemon says nothing, and Claude Code goes on as if it weren't there.

## Configuration

`~/.slash-rc/config.json`; every key is optional.

| Key | Default | What |
|---|---|---|
| `port` | 9480 | Port of the app at home |
| `bind` | `0.0.0.0` | Address to listen on; public sources are refused regardless |
| `pairFrom` | this computer's networks | Networks a phone may pair from, as CIDRs: [on a server](#on-a-server), for one |
| `allowFrom` | none | More networks a phone may use the app from, as CIDRs. Without this, only private addresses may, and never this computer's own. `127.0.0.1/32` lets phones in that come by way of a program on it: a proxy, or a VPN that ends in one |
| `permissionTimeoutSec`, `questionTimeoutSec` | 3600 | How long a phone can answer, an hour at most. The terminal's own dialog stays open regardless |
| `pairCodeMinutes` | 10 | How long a pairing code works |
| `notify.delaySec` | 10 | How long to wait for an answer before a notification goes out |
| `notify.service` | none | The host name of [your own push service](docs/push.md#running-one), for an iPhone app that you built yourself |
| `notify.ntfy`, `notify.ntfyDetail` | none, `false` | An ntfy topic's URL, and whether to say which project and what Claude wants |
| `cloud.relay`, `cloud.app` | slash-rc's own | For a relay of your own: its address (`wss://relay.example.org/v1`), and that of the app that belongs to it (`https://app.example.org/`). It takes both |
| `cloud.invite` | none | An invite, if that relay asks for one. `~/.slash-rc/slash-rc cloud invite <code>` saves it |
| `chat.show` | `"answers"` | What goes to a chat app: `"answers"` (what is said, what the tool sends you, and prompts), `"all"` (each step as well, with the pictures it looks at) or `"alerts"` (prompts, and when it's done). A command's output never does |
| `chat.aloud` | `false` | In Slack, whether a notification has a message's words, which is also all that Slack's screen reader reads out |

After changing it, `~/.slash-rc/slash-rc restart`. Set `SLASH_RC_HOME` to keep everything somewhere other than `~/.slash-rc`.

## Command line

Once it has run, slash-rc keeps its command at `~/.slash-rc/slash-rc`:

| | |
|---|---|
| `status` | What's running, paired phones, shared sessions |
| `off <id>` | Stop sharing a session that Claude's desktop app has closed and that your phones still show. One that goes on is turned off with `/slash-rc off` in it |
| `pair` | A pairing code here in the terminal, for example over SSH |
| `devices`, `unpair <id>` | List phones, and remove one |
| `cloud` | State of the connection. Also `cloud pair`, `cloud off`, `cloud invite <code>`, `cloud leave`, which takes this computer out of its account, and `cloud reset`, which removes every phone paired through Cloud and makes new keys, for an account as well |
| `slack`, `teams`, `gchat`, `discord`, `telegram` | Whether that chat app is connected, and who is paired. Also `slack setup`, `slack pair` and `slack forget`, `slack join <address>` for [a company's own bot](docs/chat-hub.md), and the same for the others |
| `confirm <number>` | Let in a phone by the number that it shows: one that has scanned a Cloud code, or a new one that is signed in to the same account as this computer. Or somebody in a chat app. Or say that a phone which is in already is your own |
| `confirm @<user name> <number>` | Let in a phone of somebody else, as a [guest](#people-who-watch) |
| `share <id> @<user name> [everything]`, `unshare <id> @<user name>` | Let a guest watch a session, and end that |
| `name <id> <name>`, `name computer <name>` | Call a session or this computer something else on your phones |
| `install <tool>`, `uninstall <tool>` | Put slash-rc into another AI tool on this computer, and take it out again |
| `start`, `stop`, `restart`, `logs` | The daemon |

## Limits

These are Claude Code's. Each other tool's page has its own.

- **How phone messages look to Claude.** Claude Code frames them as messages from another session, and `/slash-rc` tells Claude that the tagged ones are yours. A cautious model might still hesitate; its reply then says why.
- **Stop is instant only inside tmux.** It presses Escape there, and again if something else took it, such as an open menu. Elsewhere, Claude stops at its next step or at an open prompt. Claude's desktop app has [another way](docs/claude-desktop.md#use).
- **Stopped at once.** Claude Code before 2.1.335 leaves no trace of a turn that is stopped at the computer before Claude has said a word. The phone says "Working" until the next prompt.
- **The transcript's format isn't documented.** slash-rc reads it defensively, but an update of Claude Code could hide some items until it's adjusted.
- **What Claude thinks between two steps** reaches the phone as far as Claude Code writes it down: the short updates of newer models by default, summaries with `"showThinkingSummaries": true` in `~/.claude/settings.json`.
- **A new session needs `/slash-rc` again.** Ending a session, or `/clear`, ends sharing. `--resume` brings the same session back, not its sharing. Claude's desktop app [closes sessions by itself](docs/claude-desktop.md#when-the-app-closes-a-session), and then the phone says so.
- **Claude Code's inbox lies in `/tmp`.** When its disk is nearly full, macOS clears that folder of whatever nobody has touched for three days, the inbox of an open session included. slash-rc keeps it from that while a session is shared. If it is gone all the same, the app says so: end Claude Code, open the session again with `claude --resume`, and type `/slash-rc`.
- **Of a long command the phone shows the beginning**, and says how many more lines there are. A tap shows them, and nothing makes you read them before you allow it. One over 200 kB can only be allowed at the computer, because the phone doesn't get all of it.
- **macOS and Linux only.** One user per machine.

## Development

```sh
npm test                    # Node alone, about a minute
npm run setup:tests         # once: what the next two need, with two browsers
npm run test:relay          # real relays, daemons and phones' code
npm run e2e                 # the real app in Chromium and WebKit, at home and through a relay
node e2e/screens.mjs        # takes the pictures above
```

All commands, release steps and switches: [docs/releasing.md](docs/releasing.md).

| Path | What |
|---|---|
| `skills/`, `hooks/`, `bin/` | `/slash-rc`, the hooks (each does nothing while no session is shared), the command line |
| `lib/hook.mjs` | What each hook does, the courier included |
| `lib/orders.mjs`, `lib/cleared.mjs` | What a phone can order in a session, and how the session that its `/clear` begins stays shared |
| `hooks/mod.mjs` | What newer versions of Claude Code run inside themselves: it refuses a `/slash-rc` that nobody typed, and carries out a phone's orders |
| `lib/daemon.mjs`, `lib/localapi.mjs` | The bridge, and its private socket for hooks and the command line |
| `lib/core.mjs` | The rules: who sees which session, prompts, messages, stop |
| `lib/harness/` | What is particular to a tool: Claude Code's driver, and the connection for [other tools' adapters](docs/harness.md) |
| `lib/tail.mjs`, `lib/transcript.mjs`, `lib/sessionlog.mjs` | Reading Claude Code's transcript, and what changed since a phone last looked |
| `lib/lan.mjs`, `lib/auth.mjs`, `lib/seal.mjs`, `lib/net.mjs` | The app at home: requests, pairings, sealing, address rules |
| `lib/cloud/` | The computer's side of Cloud: the connection out, pairing, the encrypted channel |
| `adapters/` | slash-rc in the other AI tools, a folder and a page for each |
| `lib/chat/` | Sessions in chat apps: [what is the same for all of them](docs/chat.md), and a module for each |
| `lib/push.mjs`, `lib/qr.mjs` | Notifications; the QR encoder, with no dependency |
| `web/` | The app: plain HTML, CSS and JavaScript, no build step at home. [DESIGN.md](DESIGN.md): how it and everything else here looks |
| `ios/` | [The iPhone app](ios/README.md): the same in Swift, with the web app's own files for what a request says |
| `relay/` | The relay |
| `hub/` | [One bot for a whole company](docs/chat-hub.md): the small server that has it |
| `push/` | [Notifications in the iPhone app](docs/push.md): the small server that passes them on to Apple |
| `accounts/` | [Accounts in slash-rc Cloud](docs/accounts.md): the small service that says which computers may use the hosted relay |
| `site/` | The website |
| `deploy/` | One server with Compose, and Kubernetes with its isolation checks |
| `tools/`, `e2e/`, `test/` | Building and checking the hosted app; the tests |

The plugin has no dependencies to install. What it uses is in the repository, pinned, with licenses: [marked](https://github.com/markedjs/marked) for markdown, [@noble](https://paulmillr.com/noble/) ciphers, curves and hashes (audited) for encryption, [ws](https://github.com/websockets/ws) and [web-push](https://github.com/web-push-libs/web-push), the last two loaded only when Cloud or notifications are on.

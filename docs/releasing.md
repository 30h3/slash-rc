# Testing, releasing, updating and going back

## What is switched on, and where

Nothing public starts by itself. Each part has a switch of its own, and each starts at its most closed position.

| Part | Switch | Starts as | Open it when |
|---|---|---|---|
| The plugin at home | `/slash-rc` in a session | Off | Always yours to choose |
| Cloud on a computer | `cloud.relay` and `cloud.app` in `~/.slash-rc/config.json`, or slash-rc's own service once `PUBLIC` in `lib/cloud/public.mjs` names it (it is `null` until then), then `/slash-rc cloud` in a session, or **Use it away from home** in the iPhone app | Not set up: no connection, and the commands say so | There is an app and a relay you trust |
| The hub, one bot for a company | `hub/google.sh`, or `deploy/compose/hub.yaml` | Nothing is there before somebody runs one of them. Then everybody it is meant for can link a computer | You have read [who can read what](chat-hub.md#is-it-for-you) |
| The page | `--state preview`, `beta` or `off` when it is built | `preview`: Cloud isn't available, its walkthrough is a labelled simulation | `beta` only after the staging checks below, with `--app` and `--contact` |
| The relay | `mode` in its admission file: `closed`, `invite`, `open`, `off` | `closed` | `invite`, with a small `maxRooms`. `open`, for anyone up to that number, only if the relay sees visitors' own addresses |
| The Kubernetes chart | `stage`: `policy`, `workloads`, `routes` | `policy`: network rules only | One stage at a time |
| Notifications in the iPhone app | [`push/`](push.md) has to run, and the app has to be built with its address | Neither: the app doesn't offer them | The app is ready for other people. Then everybody who has it can turn them on, for sessions at home as well. Take Cloudflare's paid plan first: on the free one anybody can stop them for a day, [with 100,000 requests](push.md#running-one) |
| Accounts for Cloud | [`accounts/`](accounts.md) has to run, the relay needs its public key, and a computer needs the service's address: from `PUBLIC` for slash-rc's own, or `cloud.account` beside `cloud.relay` and `cloud.app` | None of the three: a computer gets in with an invite | The terms and the privacy page are online, with a way to reach you. For other people take Cloudflare's paid plan: on the free one [anybody can stop new sign-ins for a day](accounts.md#running-one) |
| Its public routes | `routes.enabled` with `routes.evidence` | Off. The chart refuses to render them without evidence from the isolation checks | The checks have passed on that cluster |

Version numbers live in `package.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `.github/plugin/plugin.json` (for
Copilot CLI), `adapters/openclaw/plugin/package.json` and `adapters/hermes/plugin/plugin.yaml`, and have to be the same; tests hold them
together. A new number is what makes a running daemon give way to the new one. OpenClaw's install line names the version as well, as the tag
`v…`, in `README.md` and in `adapters/openclaw/README.md`: the tag has to be there when they are published. **A published tag never moves:**
OpenClaw fetches it again whenever its gateway starts, and what a moved one leads to would run on people's computers without a question.

## What you have to supply

Keep all of it outside the repository.

| For | Values |
|---|---|
| The page on Cloudflare | An account that has the domain, and `wrangler login`. The domain itself is in `site/cloudflare/wrangler.jsonc` |
| The iPhone app's notifications | An Apple Developer account, a key for Apple Push Notifications, and a host name for `push/` in the same Cloudflare account |
| Accounts for Cloud | An OAuth app at GitHub, and a host name for `accounts/` in the same Cloudflare account, with a database there: [step by step](accounts.md#running-one) |
| The app and the relay | Two host names of their own, for example `app.` and `relay.`, and a way in that ends TLS for them |
| Invites | `node relay/tools/invite.mjs key <file>`: the file stays with you, the public half goes to the relay |
| A small server | The three lines of `deploy/compose/.env`, and `config/admission.json` |
| Kubernetes | Everything in [operations.md](cloud/operations.md#what-you-supply): hosts, image digests, the gateway's labels, TLS secrets, scheduling, trusted proxies |
| How much it may carry | `maxRooms` and `LIMIT_BYTES_PER_SEC`, from [the upload you measured](cloud/capacity.md) |
| For other people | Who runs it and how to reach them, in a [privacy notice](privacy.md#if-you-run-cloud-for-other-people); private vulnerability reporting turned on |

## The commands, in order

Local development. Node 22 or later for everything but the plugin itself, which runs on Node 20.

```sh
npm test                                    # the plugin: about a minute, needs nothing installed
npm run setup:tests                         # once: test tools and two browsers
npm run test:relay                          # real relays and real daemons on this computer
npm run test:accounts                       # the account service, against a stand-in for GitHub, and with a real relay
npm run e2e                                 # the app in Chromium and WebKit, at home and through a relay, and the account's pages, 2 minutes
npm ci --prefix site && npm test --prefix site
npm ci --prefix site/cloudflare && node accounts/test/workerd.mjs      # the account service in Cloudflare's own runtime, on this computer
npm ci --prefix deploy && npm test --prefix deploy      # the chart and the Compose file, no cluster. Needs Helm 4
```

On a Mac with Xcode, and `<id>` for a simulated iPhone that nothing else uses (`xcrun simctl list devices`):

```sh
swift test --package-path ios/Kit                                   # the iPhone app's encryption and texts
node --test ios/test/*.test.mjs                                     # the iPhone app against real daemons and a real relay, 5 minutes
SLASH_RC_SIMULATOR=<id> node --test ios/test/screens.test.mjs       # its screens, tapped, 10 minutes
SLASH_RC_SIMULATOR=<id> node --test ios/test/safari.mjs             # the web app in a real Safari, with the keyboard on the screen, 2 minutes
```

The last one is about the web app and worth a run before every release: what Safari does with a page while its keyboard is up changes from one
iOS to the next, and no browser on a computer has such a keyboard.

To try it by hand without touching your own setup, give everything a throwaway home:

```sh
SLASH_RC_HOME=/tmp/rc CLAUDE_CONFIG_DIR=/tmp/claude claude --plugin-dir .
```

If your own slash-rc runs on the same computer, the second one needs another port: put `{"port": 9481}` into `/tmp/rc/config.json` first.

Build and look at what would be published:

```sh
node site/build.mjs --state preview --origin https://example.org --out dist/site
node tools/build-app.mjs --relay wss://relay.example.org/v1 --origin https://app.example.org --account https://account.example.org --by github --out dist/app
helm template slash-rc deploy/chart -n slash-rc-release -f my.yaml          # what Kubernetes would get
```

Isolation, on a throwaway cluster in Docker:

```sh
node deploy/isolation/run.mjs lab
node deploy/isolation/run.mjs lab --dual-stack
```

Everything after this line reaches the outside world, and is for whoever owns the domain, the registry and the cluster to decide:

1. **Push** the commit with a tag for this version; the versions before have theirs, to go back to. It has to be on `main`: the install lines take what is there.
   `git tag v0.6.0 && git push origin main v0.6.0`.
   Before the first tag, have GitHub refuse to move or delete one, also for you: **Settings > Rules > Rulesets**, a tag ruleset for `v*` with
   *Restrict updates* and *Restrict deletions*. An install line names a tag, so whoever could move it could change what people install.
2. **The page**: [site/README.md](../site/README.md#publishing). It names commands that have to work, so it comes after step 1. Its privacy page
   comes with it, and `docs/privacy.md` links to that.
3. **Staging** of app and relay, with admission `closed`: [one server](cloud/self-hosting.md) or [Kubernetes](cloud/operations.md#rolling-out).
   Have trivy on the computer that builds the images: `build.sh` then stops before it publishes one with a serious hole that has a fix.
4. **Isolation checks** on that cluster, `tools/verify-app.mjs` from two networks, the load test through the real way in.
5. **The [iPhone list](iphone-checklist.md)**, with yourself as the only guest: `invite`, `maxRooms: 1`.
6. **Switch it off** once for real, and bring it back.
7. **Guests**, a few at a time. Then the page's `beta` state, in `site/cloudflare/package.json`, and in the same change what Cloud handles,
   in `docs/privacy.md`: a test keeps the two together. That state says that people sign in with GitHub, so the sign-in comes first. It also has
   the terms, at `/terms`.

Later, **once a month**: GitHub's Dependabot proposes newer base images, actions and relay packages (`.github/dependabot.yml`). Look at
them, run the checks above, and release what matters. An image that faces the internet gets old by itself.

## Updating

**The plugin.**

```sh
claude plugin marketplace update slash-rc && claude plugin update slash-rc@slash-rc     # or `git pull` in your clone
```

Then start Claude Code again, or type `/reload-plugins` in a session that is open, and after that `/slash-rc` once: that replaces the
running daemon. Without the first step, an open session goes on with the version it began with, and nothing says so. After `git pull` in a
clone, `/slash-rc` alone does it, except in Antigravity: there, `/slash-rc off` comes first, and an agy that was started with 0.5 or before has to be started again. Phones stay paired and shared sessions stay shared; an open app offers to load the new version.

A daemon that says it is this version already isn't replaced, for example one from a clone that was ahead of the release: `slash-rc restart`.

*From 0.5.1*: phones stay paired and shared sessions stay shared. Nobody else sees anything until you connect with them, let in their phone and share a session.
In Claude Code, `/reload-plugins` or a new start comes before `/slash-rc`: the model and commands from the phone need a part that Claude Code loads then, and
2.1.287 or later for the model. In Antigravity, a new start of agy: `/exit`, the command that it prints, and `/slash-rc`. `/slash-rc off` and `/slash-rc` isn't enough there, because agy keeps the text of `/slash-rc` from its start, and 0.5's told the model not to run anything. From then on the terminal and the phone work at the same time there, and
agy asks once whether `bell.sh`, a small script of slash-rc's, may run. Whoever runs the servers updates them first, in this order: the account
service with its migration, and the two rules in front of it ([accounts](accounts.md)); the push service, before an iPhone app that can be somebody else's guest; the relay; the app. Computers
and phones that still have 0.5 go on with the new servers.

*From 0.5.0 to 0.5.1*: only Antigravity changes. There, a step that your phone was asked about could be done although nobody had allowed it: when slash-rc was
turned off meanwhile, a key took the prompt back, the hour was up, or slash-rc had ended or hung. agy then went by its own rules. That concerns
`accept-edits` (changes to files), `always-proceed` and `--dangerously-skip-permissions` (everything), and by agy's changelog very probably `auto`, which
is the default on personal accounts. In agy's default mode it asked in the terminal, as it should. Now it asks there in every mode in which it can be made to, and
otherwise the step is refused, until you write the next prompt. If somebody has typed `/config` since agy was started and its `settings.json` was written since, nobody can tell the mode, and the step is refused as well, until agy is started again. What can't be seen is a `settings.json` that another program has set to `always-proceed` and back while agy was running, if agy saved an "always allow" in between. `uninstall antigravity` now changes nothing while agy is at work in a shared session or a refusal holds, as long as slash-rc runs. **Update, and then start agy again, or type `/slash-rc off` and `/slash-rc` in a session that is shared:** until then, it goes on with the old version.

*From 0.4.0*: phones stay paired and shared sessions stay shared. A phone that was let in through Cloud before sees what it saw. To see and end everything that is connected, it
has a button in the app, **Manage** and the computer's name, which shows a number to type at the computer, once. The same goes for an iPhone that uses *Use it away from home*, once
its app has that button, too. `~/.slash-rc/slash-rc cloud off`, in a terminal, now keeps every session out of Cloud that is shared then: a later tap in the iPhone app doesn't bring those back, only
sharing them anew does.

*From 0.2.0*: tried with real sessions, in Claude Code and Antigravity. What is shared stays shared, and phones stay paired. In a session that was
open before, `/slash-rc` may answer "slash-rc has been updated" until `/reload-plugins`: it now has to show that a person can have asked for it, and the files
from before don't know that. Everything else goes on there. For Codex in the ChatGPT app, `slash-rc install codex` once more: the app takes two more hooks. Phones
that come by way of a proxy, or a VPN that ends in a program on this computer, need `127.0.0.1/32` in `allowFrom` now.
What closes [the hole that 0.2.0 had](https://github.com/30h3/slash-rc/releases/tag/v0.4.0) for tools whose sandbox lets commands use the network counts in a session that was open
before only once it runs with the new files: `/reload-plugins`, then `/slash-rc`, or `$slash-rc` in Codex.

*From 0.1.0*: tried with real sessions. A phone doesn't pair any more from a network that the computer has only for its own containers, nor through a
proxy that runs in one: `pairFrom` can name that network. One that is open during the update goes on working from Claude Code 2.1.296 on. Older versions
of Claude Code had ignored 0.1.0's hooks altogether, so there a restart is needed. A session keeps the hooks it was opened with until `/reload-plugins`, so in
one from before the update `/slash-rc` opens a new pairing code in the computer's browser, not in the terminal;
`~/.slash-rc/slash-rc pair` shows one in any terminal. The app's icon is new, and an iPhone keeps the one from
the day the app was added: to get the new one, remove it from the Home Screen, scan a new code and add it again. `questionTimeoutSec` and `permissionTimeoutSec` are an hour
now; they were ten minutes.

**The account service, the relay, then the app, then the page, and the plugin last.** The account service takes [its migrations first, then the Worker](accounts.md#running-one).
The app has to be there before the plugin: from version 0.5.0 on, a computer that is in no account shows a code that only the newer app can add to one. An
older one only says that the computer isn't waiting for that code; the link below it still works. A computer or phone with the previous version keeps working with the new relay as long as the
[protocol's version](cloud/protocol.md) is the same. Replacing the relay disconnects everybody for some seconds, and they come back by themselves.

## Going back

| | How | What stays |
|---|---|---|
| The plugin | `~/.slash-rc/slash-rc stop`, then `git checkout v0.1.0` in your clone (929777b, if it has no such tag), and start Claude Code with `--plugin-dir` | Phones paired at home and shared sessions. Cloud pairings wait in `cloud.json`, which 0.1.0 doesn't read |
| The page | In `site/cloudflare`: `npm exec -- wrangler rollback` | |
| Notifications in the iPhone app | In `push`: `npm exec --prefix ../site/cloudflare -- wrangler rollback`. `… wrangler delete` ends them | The rest of the app works without |
| Accounts for Cloud | In `accounts`: `npm exec --prefix ../site/cloudflare -- wrangler rollback`. To end them: [turning it off](accounts.md#turning-it-off) | The database. Computers that are in stay in, for up to three days |
| One server | `git checkout <version>`, then `docker compose up -d --build && docker compose restart caddy` | Certificates and the admission file |
| Kubernetes | `helm rollback`: [operations.md](cloud/operations.md#rolling-back) | |
| A bad version of the app | A rollback isn't enough: [incidents.md](cloud/incidents.md#the-app-was-changed) | |

The plugin has to be stopped first because an older one doesn't replace a newer daemon.

*To 0.4.0*: phones stay paired and shared sessions stay shared. It doesn't know that a phone can open a session in a chat app, and forgets which one it was. So what a phone has
opened there doesn't end with that phone any more, also once you have updated again: `/slash-rc slack off`, typed in that session, ends it.
A browser that is paired with several computers shows only the first of them then, and finds the others again after an update.

## What has been tested, and how

As of 2026-12-30, version 0.5.0. What has an earlier date was done then, with the version of that day. Four kinds of evidence that shouldn't be mixed up:

| | By script, on one computer | In a browser engine | In real Claude Code | On real devices and networks |
|---|---|---|---|---|
| Home network: pairing, reading, messages, prompts, questions, stop | Passed | Passed, Chromium and WebKit | Passed on 2.1.248, 2.1.296 and 2.1.358 with a scripted model; an earlier version with DeepSeek | **Not the web app** in this version. The iPhone app has: see its row |
| Cloud: pairing with the number, the same, revoking | Passed | Passed, both | Passed on the same three | The app and the relay on their real addresses, on a real cluster behind a Cloudflare Tunnel (2026-12-28): both browser engines and a throwaway computer, with pairing, messages, prompts, a picture, opening the app again and coming back after a break. On 2026-12-30 one person, as somebody new, with 0.4.0 and an iPhone: signing in, pairing the web app with the number, and messages, also over mobile data |
| Cloud by one tap in the iPhone app (2026-12-28) | Passed, with a real daemon and a real relay. The app's half was played by the web app's code | | | Once, on an iPhone 17 Pro with iOS 27.2.1 and the relay on its real address: the tap, reading, and messages (2026-12-28). **Not** checked on mobile data |
| What is connected, and ending it from a phone (2026-12-29, 0.5.0) | Passed, at home and through a real relay, with stand-ins for Slack and Discord behind [a company's hub](chat-hub.md) | Passed, both | | **No** phone, and no real chat app |
| Several computers in one app (2026-12-29, 0.5.0) | Passed, with two real daemons behind one relay | Passed, both. Notifications for each: the worker in Node, and in Chromium the subscriptions, with a stand-in for the browser's push service | | **No**. Whether iOS keeps notifications apart for several is [the first thing to try](iphone-checklist.md#e-what-is-connected-and-several-computers) |
| Pictures from the phone (2026-12-27) | Passed | Passed, both, at home and through a relay | Passed on the same three, at home. Claude looks at exactly the picture that was sent, and nothing else is let in with it | A screenshot from an iPhone, through the iPhone app, at home (2026-12-28). **No** camera, no HEIC, and none from the web app |
| What the tool shows: pictures, films, files, artifacts (2026-12-28) | Passed, for each chat app against its stand-in as well | Passed, both, at home and through a relay | A picture that Claude looks at and a page that it publishes: passed on 2.1.358. Files that it sends need a Claude Code that is signed in: tried in the session that this was built in | Pictures and an artifact on an iPhone, in the iPhone app, at home. **No** film, no PDF, nothing of it through Cloud, and no real chat app |
| Reconnecting: sleep, a dropped connection, a restarted daemon or relay | Passed | Passed, emulated | Passed for a restarted relay | **No** change from Wi-Fi to mobile data |
| Notifications | Passed, against a stand-in for the push service | The permission question and the settings, emulated | | **No**: none has gone through Apple's or Google's service |
| Notifications in the iPhone app (2026-12-28) | Passed, against a stand-in for Apple, also in Cloudflare's own runtime on one computer | | | The service on its real address (2026-12-30): Apple takes its key, and said that it doesn't know a made-up phone. **No** real iPhone has rung yet |
| Signing in on a phone, and letting one in by its number (2026-12-30, 0.5.0) | Passed, with a real relay, real daemons and the real account service, against a stand-in for GitHub | Passed, both | | **No** phone, not from an iPhone's Home Screen either, and nobody has signed in through GitHub itself |
| Accounts for Cloud (2026-12-29) | Passed, against a stand-in for GitHub and with a real relay, also in Cloudflare's own runtime on one computer | Passed, both, and in macOS's own WebKit | | One person, on its real address and through GitHub itself (2026-12-30): signing in, adding a computer, deleting the account, and nothing was left of it. **Not** tried: that a computer hears of it there within minutes |
| Updating from 0.2.0 and going back | Passed | | Passed, both ways, with a session that goes on meanwhile | **No** |
| Updating from 0.1.0 and going back (2026-12-28) | Passed | Passed, both | Passed, updating | **No** |
| The relay under load | Passed: [100 pairs](cloud/capacity.md), without TLS or internet | | | **No** |
| Isolation on Kubernetes | | | | Passed on a throwaway k3s in Docker, and on a real cluster of Raspberry Pis with the tunnel in front (2026-12-28): 204 checks passed, none failed. **No** restart of a real node |
| The [iPhone app](../ios/README.md): pairing, reading, messages, prompts, questions, stop, reconnecting | Passed, at home and through a relay | | | Its screens passed in Apple's simulator (iOS 27.3). On an iPhone 17 Pro with iOS 27.2.1 it started, paired at home, sent messages and allowed commands (2026-12-27), and sent and showed pictures and opened an artifact (2026-12-28). **Not** the rest |
| One server with Compose | Passed, with a private certificate | Passed, both | | **No** server on the internet |
| The page | Passed | Passed, both, all three states | | In its `preview` state at slash-rc.ai since 2026-12-26: every file and header is the one that was built |

The other tools on macOS, with a scripted model and a scripted phone, each in its own terminal unless it says otherwise:

| | Version | **Not tried** |
|---|---|---|
| Codex CLI | 0.180.0 | Linux, a real model, a real phone, Codex in an editor |
| Codex in the ChatGPT app (2026-12-29) | The Codex inside version 26.1218, with a script in the place of the app. The main steps once in the app itself, with a real model and an iPhone (2026-12-30) | slash-rc Cloud |
| OpenCode | 2.6.7 | Linux, a real model, a real phone |
| GitHub Copilot CLI | 1.0.129 | Linux, a real model, a real phone |
| Antigravity CLI | 1.6.6 with the terminal and the phone at once, 1.6.4 for the rest | Linux, a real model (which has to run `bell.sh` when slash-rc asks it to), a Google account, agy's sandbox, a real phone, `auto` mode, `/swarm`, `/boost` and `/teamwork` |
| Hermes Agent | 1.1.1, in its ordinary terminal and with `--tui` | Linux, a real model, a real phone, its desktop app and dashboard, editors that use it, what MCP servers ask |
| OpenClaw | 2026.12.21 | Linux, a real model, a real chat app (only a pretend one, which was refused as it should be), a real phone |

Each was also installed from GitHub on that Mac, with the lines from its own page, in a home with nothing in it (2026-12-28, version 0.2.0).

[Claude's desktop app](claude-desktop.md) has the plugin for Claude Code, and was tried with a stand-in for it (2026-12-28): the Claude Code
2.1.358 that belongs to version 20.3155.2, started and answered as the app's program does that, with a scripted model and a scripted phone. The
main steps once in the app itself, with a real model and an iPhone (2026-12-30).

Pictures from the phone got to the model of each of them, on these versions (2026-12-28). Whether a real one can make them out wasn't tried.

The chat apps, each against a stand-in for its service that refuses what the service's own documentation doesn't allow. **None has been
used with the real service yet:** Slack, Microsoft Teams, Google Chat, Discord, Telegram.

[The hub](chat-hub.md), with real daemons, against the same stand-ins and a `gcloud` that isn't one; its image and Compose file with Docker. **None of it
has been on Google Cloud, or on the internet.**

The computer was a Mac (macOS 27, Node 26.9). The plugin's tests also pass on Linux (Alpine, ARM64) with Node 20 and 24 (in 0.2.0 with 22, too), and the relay's
with Node 24. GitHub runs them again at every change, on Ubuntu and on macOS with Node 20, 22 and 24, and the checks for Kubernetes on ARM64
and AMD64: [how that went](https://github.com/30h3/slash-rc/actions). Claude Code 2.1.337 itself was tried on Linux in a small Debian
container on that Mac, with no network, a scripted model and a scripted phone: sharing, prompts, words after Deny, messages, Stop at the
next step, helpers, and a prompt that goes to the terminal when somebody types there. Not in tmux.

**Failed and not fixed:** nothing known. **Never tried anywhere:** a router's port forward, a real AMD64 server (its three images ran on the
Mac under emulation), a tool on a Linux computer of its own, Android phones.

# slash-rc

Control a live Claude Code session from your phone: `/slash-rc` in the terminal, then follow along, send messages, answer permission prompts and questions, and stop Claude from a phone app served by your own computer. Self-hosted, open source (MIT), and it works with any model provider, including DeepSeek through OpenRouter or a local SGLang server.

<p>
  <img src="docs/screens/session.png" alt="A session on the phone: messages, a tool call and Claude's reply" width="250">
  <img src="docs/screens/permission.png" alt="A permission prompt on the phone with Allow and Deny" width="250">
  <img src="docs/screens/question.png" alt="Claude asking a multiple-choice question on the phone" width="250">
</p>

More: [the pairing page on the computer](docs/screens/pair-page.png), [a wide screen](docs/screens/desktop.png).

slash-rc is an independent project. It isn't made by or affiliated with Anthropic.

## Why it exists

Claude Code's own Remote Control (`/remote-control`, alias `/rc`) only works with a claude.ai sign-in. Its documentation says API keys aren't supported, and that with `ANTHROPIC_BASE_URL` pointed at a gateway you must "unset the variable to use Remote Control". Channels (the Telegram and Discord plugins) also require Anthropic authentication. So once Claude Code runs on another provider, there is no official way to reach it from a phone.

The open-source tools that do exist (Happy, HAPI, and the Agent SDK web UIs) start sessions through their own wrapper. None of them drives the interactive window you already have open. slash-rc does: the session keeps running in your terminal, unchanged, and you and the phone can both use it.

## What works

Tested on 2026-12-23 with Claude Code 2.1.296 on macOS, against `deepseek/deepseek-v4.1-flash-1214` through OpenRouter's Anthropic-compatible endpoint. The phone side was driven by a script and by the real app in WebKit, the iPhone's engine, at iPhone 15 size. The first pairing flow, with a certificate, and the Home Screen app were tried on a real iPhone (iOS 18.7) on 2026-12-24. The one-QR pairing with an encrypted link that replaced it on 2026-12-25 has been tested by script and in WebKit only, not yet on a real phone. The screenshots above are of a demo conversation.

| Feature | How | Tested |
|---|---|---|
| `/slash-rc` turns it on for the session | A plugin skill: typing `/slash-rc` picks `/slash-rc:slash-rc`. It isn't called `/slash-rc`, because that is Claude Code's own Remote Control in a session signed in to claude.ai | Yes, in Claude Code 2.1.296 |
| Pairing a phone | `/slash-rc` shows one QR code in the terminal (a `UserPromptExpansion` hook's message, white on black); its link carries a one-time key, accepted only from the home LAN | The terminal code in Claude Code 2.1.296, and pairing from its link by script; in WebKit too. Reuse, a replayed request, a wrong key and a clock 10 minutes off are refused. Not yet on a real phone |
| Encrypted link | Every API call and event is sealed with ChaCha20-Poly1305 under the phone's own key | By script and in WebKit: request bodies and the event stream carry only ciphertext |
| The conversation, live on the phone | The daemon reads the session's transcript as it grows: your messages, Claude's replies (markdown), tool calls and results, and turn ends | Yes |
| Messages from the phone | Posted into the session's own inbox socket, which starts a turn when idle or arrives between tool calls when busy | Yes, including in bypass-permissions mode |
| Permission prompts | A `PermissionRequest` hook. The terminal's own dialog shows at the same time, and whichever answers first wins; the other side closes | Yes, both ways |
| Questions (`AskUserQuestion`) | A `PreToolUse` hook returns the answers | Yes |
| Stop | Inside tmux, an Escape key press stops Claude at once. Otherwise Claude stops at its next tool call, and an open prompt is denied | Yes, all three |
| Notices | In-app toasts when Claude finishes or needs you, and an optional ntfy topic for push | Toasts yes; ntfy not tested |
| Reconnects | After drops, sleep, the network coming back, or the daemon restarting | Yes |

## Requirements

- Claude Code 2.1.248 or later, on macOS or Linux. Earlier versions have no session inbox on other providers.
- Node 20 or later.
- A phone on the same Wi-Fi for pairing. Away from home, use your own VPN (see below).

## Install

From a clone, without installing anything:

```sh
git clone https://github.com/30h3/slash-rc
claude --plugin-dir ./slash-rc
```

As a plugin:

```sh
claude plugin marketplace add 30h3/slash-rc
claude plugin install slash-rc@slash-rc
```

`examples/openrouter.sh` starts Claude Code on DeepSeek through OpenRouter with slash-rc loaded. It does three things for safety:
- It sets `ANTHROPIC_AUTH_TOKEN` explicitly, so a saved claude.ai login is never sent to OpenRouter.
- It points every model slot at the same model.
- It gives the session a minimal environment, so the model can't read your other keys from its shell.

Run it inside tmux to get an instant Stop.

## First pairing

1. In the session, type `/slash-rc`. The daemon starts, and a QR code appears in the terminal, right under the command. (Claude Code versions without the `UserPromptExpansion` hook open a page with the code on the computer instead.)
2. Scan it with the phone's camera, on the same Wi-Fi.
   - **iPhone:** Safari opens slash-rc and asks you to add it to the Home Screen: Share → Add to Home Screen → Add. Open slash-rc from the Home Screen and it pairs itself. (A Home Screen app keeps its own storage, separate from Safari, so the code is left for it.) **Use it in Safari instead** pairs Safari.
   - **Android and others:** the browser pairs at once. Add it to the Home Screen from the browser's menu if you like.
3. If the code doesn't scan, or the Home Screen app opens unpaired, open the pairing page Claude names (`~/.slash-rc/pair.html`): it has the same code, and a **Copy pairing link** button for the app's *This phone isn't paired* screen.

The code works once and expires after 10 minutes.

After that, `/slash-rc` in any session just makes that session appear on the phone. `/slash-rc pair` pairs another phone, `/slash-rc status` reports what's running, and `/slash-rc off` turns it off for the session. From a terminal over SSH, `slash-rc pair` prints the pairing QR code in the terminal.

## Away from home

The app is never exposed to the internet:
- Requests from a public address are refused at the socket, so a router port-forward gets nothing.
- What is accepted: private LAN ranges, loopback, `100.64.0.0/10` (Tailscale and other CGNAT VPNs), and IPv6 ULA and link-local.

To use it away from home, connect the phone to your own VPN first:
- **WireGuard on the router:** the phone gets a LAN address.
- **Tailscale:** the phone reaches the computer's 100.x address.

The app keeps its pairing per address, so open it at the address you paired at. With Tailscale, advertise your LAN as a subnet route so that address is reachable.

Pairing stays home-only: a phone pairs from this computer's own LAN subnets, never through the VPN. Set `pairFrom` to change that.

## Security model

- **Pairing:** the QR code's link carries a one-time pairing id and a 256-bit key in its fragment (`#p=…`), which a browser never sends over the network. It expires after 10 minutes and works only from the home LAN. The phone proves it has the key by sealing its pairing request with it, and the answer, sealed under the same key, gives the phone its own device key. The QR page is a local file that only you can read; it is never served over the network, and it is deleted once used.
- **Device keys:** each paired phone has its own 256-bit key. The phone keeps it in its own storage; the daemon keeps it in `~/.slash-rc/devices.json` (0600, in a 0700 folder), because it needs it to open and seal. Failed attempts are throttled per address (10 per 10 minutes).
- **Revoking a phone:** `slash-rc devices` and `slash-rc revoke <id>`, or **Unpair** on the phone itself.
- **Transport:** plain HTTP on the LAN, with everything after the app's own files sealed end to end: ChaCha20-Poly1305 (RFC 8439), a random nonce per message. Each request carries the method it stands for, the phone's clock and a fresh request id, bound to its path; the answer is bound to that request id, and each event to its stream and numbered in order. A request id is refused a second time, and so is a request more than 5 minutes off the computer's clock. Keys only ever travel by camera or sealed. Someone listening on your network sees which endpoints are called, when and how much, never what, and can't replay or alter a request.
- **What it doesn't cover:** the app's own files (its HTML and JavaScript) come over plain HTTP. Someone who can actively intercept traffic on your LAN, not just listen, could serve your phone a modified app that reads its key. A certificate would have stopped that; it was dropped because installing one on a phone was the hardest part of setting up. On a VPN such as WireGuard or Tailscale, traffic away from home is encrypted by the VPN as well.
- **Hook-to-daemon link:** a Unix socket that only you can open (0600, in a 0700 folder). The daemon starts with a minimal environment, so it never holds the session's API key or inbox token.
- **The phone app:** loads nothing from the internet. Its content security policy allows only its own files, with no inline script and no framing. Logs record events (paired, answered, stopped), never keys, codes or message text.
- **Messages from the phone:** they reach Claude through Claude Code's inbox, which labels them as coming from "another Claude session". When you type `/slash-rc`, Claude is told that messages tagged with a random per-session code are yours. Other sessions don't know the code, so a stray peer message isn't taken as yours.
- **What the phone sees:** while `/slash-rc` is on, a paired phone sees the session's whole conversation, including tool output. Pair only phones you trust.

## How it works

```
 terminal: claude (your session, unchanged)
   │ hooks (plugin)                      ▲ inbox socket (CLAUDE_CODE_MESSAGING_SOCKET)
   │  PermissionRequest, PreToolUse,     │
   │  Stop, Notification, SessionEnd…    │ courier: an async hook that stays running as a
   ▼                                     │ child of the session and posts the phone's messages
 slash-rc daemon ── Unix socket ─────────┘
   │  reads the transcript (JSONL) as it grows
   │  holds prompts and questions open until answered
   ▼ HTTP on the LAN / your VPN, every call and event sealed (event stream + API)
 phone app (PWA)
```

- **Turning it on.** `/slash-rc` runs `slash-rc skill <session>`. That starts the daemon if needed, registers the session, writes `~/.slash-rc/on/<session>.json`, and tells Claude the session's tag. Every hook exits in about 10 ms without starting Node while that folder is empty, so the plugin costs next to nothing when it's off.
- **Messages from the phone.** These go to the session's own inbox, which exists on every provider, so no Remote Control and no sign-in is needed. They are posted by the courier, which is a child process of the session. That's what lets Claude Code deliver them even in a session that bypasses permission prompts; a message from an unrelated process would be held for approval there.
- **Permission prompts.** Claude Code runs the `PermissionRequest` hook alongside its own dialog. When the terminal answers first, the hook that asked the phone is settled by the tool's `PostToolUse` or by the end of the turn.

## Configuration

`~/.slash-rc/config.json`; every key is optional.

| Key | Default | What |
|---|---|---|
| `port` | 9480 | HTTP port for the app and its sealed API |
| `bind` | `0.0.0.0` | Listen address; public sources are refused regardless |
| `pairFrom` | this machine's LAN subnets | CIDRs a phone may pair from |
| `allowFrom` | none | Extra CIDRs allowed to use the app |
| `permissionTimeoutSec` | 600 | How long a prompt waits for the phone. With no phone connected and no push set up, it waits at most 60 s |
| `questionTimeoutSec` | 600 | The same, for questions |
| `notify.ntfy` | none | An ntfy topic URL for push notifications. Notification text goes to that server |

Set `SLASH_RC_HOME` to keep state somewhere other than `~/.slash-rc`.

## Command line

`node bin/slash-rc.mjs` (or `slash-rc`, if it's on your PATH):
- `status`: what's running, paired phones and sessions.
- `pair`: a pairing QR code in the terminal.
- `devices` and `revoke <id>`: list and unpair phones.
- `start`, `stop`, `restart`, `logs`.

## Limits

- **How phone messages look to Claude.** Claude Code frames them as peer messages ("not typed by your user"), and `/slash-rc` tells Claude the tagged ones are yours. DeepSeek V4.1 Flash followed that every time in testing. A more cautious model might hesitate; if so, its reply says why.
- **Questions don't show in the terminal while the phone is asked.** The hook runs before the question's dialog. The terminal gets the question when the phone doesn't answer: after 60 s with no phone connected, otherwise after `questionTimeoutSec`.
- **No push notifications while the app is closed.** iOS ends a web app's connection in the background, so notices arrive only while the app is open, unless `notify.ntfy` is set. Web Push isn't built yet.
- **Stop is instant only inside tmux.** Elsewhere, Claude stops at its next tool call, or at an open prompt.
- **The transcript's format isn't documented.** slash-rc reads it defensively, but a Claude Code update could hide some items until it's adjusted.
- **A resumed session needs `/slash-rc` again.** Ending a session turns remote control off for it.
- **Version warning.** The `Interrupt` hook needs Claude Code 2.1.335 or later; older versions warn about it in `claude plugin validate` and ignore it.
- **Platforms.** macOS and Linux only. One user per machine. No relay.

## Development

```sh
npm test          # node --test test/  (QR codes, addresses, pairing and device keys, sealing, transcript reading)
```

| Path | What |
|---|---|
| `skills/slash-rc/SKILL.md` | `/slash-rc` |
| `hooks/hooks.json` | The hooks, each gated on `~/.slash-rc/on/` |
| `lib/daemon.mjs` | The bridge: the app and its sealed API over HTTP, local socket, prompts, queues |
| `lib/hook.mjs` | Hook roles, including the courier |
| `lib/transcript.mjs` | Transcript reader |
| `lib/seal.mjs` | Sealing for the phone link (ChaCha20-Poly1305, Node's own crypto) |
| `lib/auth.mjs` | Pairings, device keys, throttle |
| `lib/net.mjs` | Address rules |
| `lib/qr.mjs` | QR encoder, no dependency |
| `web/` | The app: plain HTML, CSS and JavaScript, with marked 18.2.1 for markdown (vendored, MIT; its license is in `web/vendor/LICENSE-marked.txt`) and the ChaCha20-Poly1305 part of @noble/ciphers 2.4.0 for sealing (vendored, MIT, audited; `web/vendor/noble-ciphers/`). A page served over plain HTTP gets no `crypto.subtle`, so the phone can't use the browser's own |

How the QR encoder was checked: macOS's own decoder (CoreImage) read back all 52 test codes (versions 1–27, all four error-correction levels, UTF-8 text).

## Open items

- **A real phone.** The terminal QR code scanned by a real iPhone camera, and the one-QR pairing on it: that the Home Screen icon keeps the pairing link's fragment (the manifest has no `start_url` so that it does), that the Home Screen app opens standalone over plain HTTP, and a long session.
- **Web Push** for notifications while the app is closed. This would replace ntfy.
- **The question flow.** Show the question in the terminal at the same time, if Claude Code ever runs the `AskUserQuestion` dialog alongside the hook as it does for permission prompts.
- **Optional end-to-end-encrypted relay**, for people without a VPN.

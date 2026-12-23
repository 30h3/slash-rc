# slash-rc

Control a live Claude Code session from your phone: `/rc` in the terminal, then follow along, send messages, answer permission prompts and questions, and stop Claude from a phone app served by your own computer. Self-hosted, open source (MIT), and it works with any model provider, including DeepSeek through OpenRouter or a local SGLang server.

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

Tested on 2026-12-23 with Claude Code 2.1.296 on macOS, against `deepseek/deepseek-v4.1-flash-1214` through OpenRouter's Anthropic-compatible endpoint. The phone side was driven by a script and by the real app in WebKit, the iPhone's engine, at iPhone 15 size. It has not been tried on a real phone yet. The screenshots above are of a demo conversation.

| Feature | How | Tested |
|---|---|---|
| `/rc` turns it on for the session | A plugin skill. In a session on another provider, the built-in `/remote-control` isn't registered, so typing `/rc` and pressing Enter picks `/slash-rc:rc` | Yes |
| Pairing a phone | A one-time code, shown as a QR code on the computer, accepted only from the home LAN | Yes; reuse, loopback and VPN addresses are refused |
| The conversation, live on the phone | The daemon reads the session's transcript as it grows: your messages, Claude's replies (markdown), tool calls and results, and turn ends | Yes |
| Messages from the phone | Posted into the session's own inbox socket, which starts a turn when idle or arrives between tool calls when busy | Yes, including in bypass-permissions mode |
| Permission prompts | A `PermissionRequest` hook. The terminal's own dialog shows at the same time, and whichever answers first wins; the other side closes | Yes, both ways |
| Questions (`AskUserQuestion`) | A `PreToolUse` hook returns the answers | Yes |
| Stop | Inside tmux, an Escape key press stops Claude at once. Otherwise Claude stops at its next tool call, and an open prompt is denied | Yes, all three |
| Notices | In-app toasts when Claude finishes or needs you, and an optional ntfy topic for push | Toasts yes; ntfy not tested |
| Reconnects | After drops, sleep, the network coming back, or the daemon restarting | Yes |

## Requirements

- Claude Code 2.1.248 or later, on macOS or Linux. Earlier versions have no session inbox on other providers.
- Node 20 or later, and `openssl` (both ship with macOS's command line tools or Homebrew).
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

1. In the session, type `/rc`. The daemon starts, and a page with two QR codes opens on the computer.
2. **Trust the computer (first time only).** On the phone, scan the first code. It opens a page that serves slash-rc's certificate.
   - **iPhone:** Settings → Profile Downloaded → Install. Then Settings → General → About → Certificate Trust Settings → turn on *slash-rc CA*.
   - **Android:** install it as a CA certificate.
   - **Check:** the fingerprint shown on both pages should match.
3. **Pair.** Scan the second code. slash-rc opens with **Pair**. Pair the phone, then use Share → Add to Home Screen.

After that, `/rc` in any session just makes that session appear on the phone. `/rc pair` pairs another phone, `/rc status` reports what's running, and `/rc off` turns it off for the session. From a terminal over SSH, `slash-rc pair` prints the pairing QR code in the terminal.

## Away from home

The app is never exposed to the internet:
- Requests from a public address are refused at the socket, so a router port-forward gets nothing.
- What is accepted: private LAN ranges, loopback, `100.64.0.0/10` (Tailscale and other CGNAT VPNs), and IPv6 ULA and link-local.

To use it away from home, connect the phone to your own VPN first:
- **WireGuard on the router:** the phone gets a LAN address.
- **Tailscale:** the phone reaches the computer's 100.x address.

The certificate names every address of every interface. It is renewed on the daemon's next start when addresses change, so run `slash-rc restart` after joining a new VPN.

Pairing stays home-only: a phone pairs from this computer's own LAN subnets, never through the VPN. Set `pairFrom` to change that.

## Security model

- **Pairing:** a 144-bit one-time code that expires after 10 minutes and works only from the home LAN. The QR page is a local file that only you can read; it is never served over the network, and it is deleted once used.
- **Device tokens:** each paired phone gets a 256-bit token. Only its SHA-256 is stored (`~/.slash-rc/devices.json`). Every API call needs the token. Failed attempts are throttled per address (10 per 10 minutes).
- **Revoking a phone:** `slash-rc devices` and `slash-rc revoke <id>`, or **Unpair** on the phone itself.
- **Transport:** HTTPS with a certificate authority made on, and kept on, this computer. The CA key never leaves `~/.slash-rc/ca/` (0600). The plain-HTTP port serves only the CA's public certificate and its instructions.
- **Hook-to-daemon link:** a Unix socket that only you can open (0600, in a 0700 folder). The daemon starts with a minimal environment, so it never holds the session's API key or inbox token.
- **The phone app:** loads nothing from the internet. Its content security policy allows only its own files, with no inline script and no framing. Logs record events (paired, answered, stopped), never tokens, codes or message text.
- **Messages from the phone:** they reach Claude through Claude Code's inbox, which labels them as coming from "another Claude session". When you type `/rc`, Claude is told that messages tagged with a random per-session code are yours. Other sessions don't know the code, so a stray peer message isn't taken as yours.
- **What the phone sees:** while `/rc` is on, a paired phone sees the session's whole conversation, including tool output. Pair only phones you trust.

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
   ▼ HTTPS on the LAN / your VPN (event stream + JSON API)
 phone app (PWA)
```

- **Turning it on.** `/rc` runs `slash-rc skill <session>`. That starts the daemon if needed, registers the session, writes `~/.slash-rc/on/<session>.json`, and tells Claude the session's tag. Every hook exits in about 10 ms without starting Node while that folder is empty, so the plugin costs next to nothing when it's off.
- **Messages from the phone.** These go to the session's own inbox, which exists on every provider, so no Remote Control and no sign-in is needed. They are posted by the courier, which is a child process of the session. That's what lets Claude Code deliver them even in a session that bypasses permission prompts; a message from an unrelated process would be held for approval there.
- **Permission prompts.** Claude Code runs the `PermissionRequest` hook alongside its own dialog. When the terminal answers first, the hook that asked the phone is settled by the tool's `PostToolUse` or by the end of the turn.

## Configuration

`~/.slash-rc/config.json`; every key is optional.

| Key | Default | What |
|---|---|---|
| `port` | 9443 | HTTPS port for the app |
| `httpPort` | 9480 | Plain-HTTP port that serves only the CA certificate |
| `bind` | `0.0.0.0` | Listen address; public sources are refused regardless |
| `pairFrom` | this machine's LAN subnets | CIDRs a phone may pair from |
| `allowFrom` | none | Extra CIDRs allowed to use the app |
| `hostnames` | none | Extra names for the certificate |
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
- `install-rc`: adds a personal `/rc` skill. It's only needed where `/rc` doesn't find the plugin's skill. In a session signed in to claude.ai, `/rc` is the built-in Remote Control, so use `/slash-rc:rc` there.

## Limits

- **How phone messages look to Claude.** Claude Code frames them as peer messages ("not typed by your user"), and `/rc` tells Claude the tagged ones are yours. DeepSeek V4.1 Flash followed that every time in testing. A more cautious model might hesitate; if so, its reply says why.
- **Questions don't show in the terminal while the phone is asked.** The hook runs before the question's dialog. The terminal gets the question when the phone doesn't answer: after 60 s with no phone connected, otherwise after `questionTimeoutSec`.
- **No push notifications while the app is closed.** iOS ends a web app's connection in the background, so notices arrive only while the app is open, unless `notify.ntfy` is set. Web Push isn't built yet.
- **Stop is instant only inside tmux.** Elsewhere, Claude stops at its next tool call, or at an open prompt.
- **The transcript's format isn't documented.** slash-rc reads it defensively, but a Claude Code update could hide some items until it's adjusted.
- **A resumed session needs `/rc` again.** Ending a session turns remote control off for it.
- **Version warning.** The `Interrupt` hook needs Claude Code 2.1.335 or later; older versions warn about it in `claude plugin validate` and ignore it.
- **Platforms.** macOS and Linux only. One user per machine. No relay.

## Development

```sh
npm test          # node --test test/  (QR codes, addresses, pairing and tokens, transcript reading)
```

| Path | What |
|---|---|
| `skills/rc/SKILL.md` | `/rc` |
| `hooks/hooks.json` | The hooks, each gated on `~/.slash-rc/on/` |
| `lib/daemon.mjs` | The bridge: HTTPS app and API, local socket, prompts, queues |
| `lib/hook.mjs` | Hook roles, including the courier |
| `lib/transcript.mjs` | Transcript reader |
| `lib/tls.mjs` | The local CA and server certificate (openssl) |
| `lib/auth.mjs` | Pairing codes, device tokens, throttle |
| `lib/net.mjs` | Address rules |
| `lib/qr.mjs` | QR encoder, no dependency |
| `web/` | The app: plain HTML, CSS and JavaScript, with marked 18.2.1 for markdown (vendored, MIT; its license is in `web/vendor/LICENSE-marked.txt`) |

How the QR encoder was checked: macOS's own decoder (CoreImage) read back all 52 test codes (versions 1–27, all four error-correction levels, UTF-8 text).

## Open items

- **A real phone.** Pairing and the app have run only in emulated WebKit. To do: the iOS profile install, Add to Home Screen, and a long session.
- **Web Push** for notifications while the app is closed. This would replace ntfy.
- **The question flow.** Show the question in the terminal at the same time, if Claude Code ever runs the `AskUserQuestion` dialog alongside the hook as it does for permission prompts.
- **Optional end-to-end-encrypted relay**, for people without a VPN.

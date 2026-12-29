# slash-rc: agent guide

A Claude Code plugin (the `/slash-rc` skill and hooks), adapters for other AI tools, a per-user daemon and a phone web app; and
slash-rc Cloud, a relay that connects the two over the internet. `README.md` covers what it does, how it works and the file
layout; read it first. Then, for what you touch: `DESIGN.md` (the look and the words, for anything a person sees),
`docs/sync.md` (how a phone stays in step), `docs/harness.md` (what an adapter for another tool has to do),
`docs/cloud/protocol.md` and `threat-model.md`, `docs/releasing.md` (every command and switch).

## Working on it

- `npm test` runs the plugin's tests with Node alone. `npm run setup:tests` once, then `npm run test:relay` and `npm run e2e` (both
  browsers, at home and through a relay). `npm run test:accounts` runs the account service's tests, on Node 22.19 or later. `site/` and `deploy/` have tests of their own: `npm test --prefix …`.
- The plugin has nothing to install and no build step: Node's standard library, plus pinned files in the `vendor/` folders
  (made by `tools/vendor/`; don't edit them). It has to run on Node 20.
- Who may do what is decided in `lib/core.mjs` only. Transports (`lib/lan.mjs`, `lib/cloud/`) say who is asking; a
  tool's driver (`lib/harness/`) reports and carries out; the app only shows.
- Try it end to end with throwaway state: `SLASH_RC_HOME=/tmp/rc-home` for the daemon, a separate
  `CLAUDE_CONFIG_DIR` for Claude Code, and `examples/openrouter.sh` (or your own provider) to start a session.
- The transcript format isn't documented. When Claude Code changes it, fix `lib/transcript.mjs` and add the new
  shape to `test/transcript.test.mjs`.

## Rules

- **A hook never breaks the session.** Every role exits 0 quietly when the daemon can't be reached, and every hook in
  `hooks/hooks.json` stays gated on `$SLASH_RC_HOME/on`, and on `rcd.pid` if it only talks to the daemon, so that it costs nothing
  while `/slash-rc` is off or the daemon is stopped.
- **Never reachable from the internet.** Requests from public addresses are refused at the socket, and pairing
  only works from the machine's own LAN subnets. Don't widen either without an explicit setting. Cloud doesn't change that: the
  daemon connects out, and only while a session is shared with `/slash-rc cloud`, or at home while an iPhone has "Use it away from home" on,
  or a pairing code waits. Anything else that it sends out, a notification or to a chat app, somebody turned on first.
- **Local and Cloud stay apart**: separate keys, stores and scopes. `/slash-rc` shares through Cloud only once a person has turned on "Use it
  away from home" in the iPhone app, and then only with that iPhone.
- **A person shares a session.** `slash-rc skill` changes nothing without the ticket that the hook for typed commands leaves
  (`lib/paths.mjs`): Claude may run it without being asked in the turn that `/slash-rc` begins.
- **A person lets a phone in.** Nothing that Claude can run or read may confirm a Cloud pairing, show its number or the code of a tap in the
  iPhone app, or turn that on.
- **Reconnecting only reads.** No timeout, error, retry or reconnect may send a message or allow anything.
- **The relay can't read, and keeps nothing.** Don't add content, names or addresses to what it is sent, logs or counts. The same goes for
  the iPhone app's push service (`push/`), which refuses content.
- **No secrets in logs.** The daemon logs events, never keys, pairing links or message text. Device keys live only
  in `devices.json` and `cloud.json` (0600, in the 0700 state folder) and on the phone; the pairing key only in the QR code, the
  0600 pairing page and the daemon's memory.
- **Keys never cross the network in the clear.** The pairing key travels in the QR link's fragment; a device key is
  sent only sealed under it. Every API call and event stays sealed (`lib/seal.mjs`, `web/seal.js`); don't add an
  endpoint that answers in the clear beyond the app's own files and pre-authentication refusals. Cloud's channel is Noise
  (`web/noise.js`), checked against published test vectors: don't change it without them.
- **The app loads nothing from the internet.** Its content security policy allows only its own files, with no
  inline script or style; the hosted one may also open a WebSocket to its relay.
- **This repository is public.** No real hosts, addresses, names or keys, in tests and examples either: use `example.org`,
  `*.invalid` and 192.0.2.x.
- Publishing, deploying and DNS are the owner's decision every time. Every switch starts closed.
- Keep the README's "What works" table honest: mark something tested only after it has been.

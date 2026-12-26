# slash-rc: agent guide

A Claude Code plugin (the `/slash-rc` skill and hooks), a per-user daemon, and a phone web app. `README.md` covers what
it does, how it works and the file layout; read it first.

## Working on it

- `npm test` runs the unit tests (`node --test test/`). No build step and no runtime dependencies: Node's standard
  library, plus `marked` vendored in `web/vendor/`.
- Try it end to end with throwaway state: `SLASH_RC_HOME=/tmp/rc-home` for the daemon, a separate
  `CLAUDE_CONFIG_DIR` for Claude Code, and `examples/openrouter.sh` (or your own provider) to start a session.
- The transcript format isn't documented. When Claude Code changes it, fix `lib/transcript.mjs` and add the new
  shape to `test/transcript.test.mjs`.

## Rules

- **A hook never breaks the session.** Every role exits 0 quietly when the daemon can't be reached, and every hook in
  `hooks/hooks.json` stays gated on `$SLASH_RC_HOME/on` so it costs nothing while `/slash-rc` is off.
- **Never reachable from the internet.** Requests from public addresses are refused at the socket, and pairing
  only works from the machine's own LAN subnets. Don't widen either without an explicit setting.
- **No secrets in logs.** The daemon logs events, never keys, pairing links or message text. Device keys live only
  in `devices.json` (0600, in the 0700 state folder) and on the phone; the pairing key only in the QR code, the
  0600 pairing page and the daemon's memory.
- **Keys never cross the network in the clear.** The pairing key travels in the QR link's fragment; a device key is
  sent only sealed under it. Every API call and event stays sealed (`lib/seal.mjs`, `web/seal.js`); don't add an
  endpoint that answers in the clear beyond the app's own files and pre-authentication refusals.
- **The app loads nothing from the internet.** Its content security policy allows only its own files, with no
  inline script or style.
- Keep the README's "What works" table honest: mark something tested only after it has been.

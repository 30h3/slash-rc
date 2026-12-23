# slash-rc: agent guide

A Claude Code plugin (the `/rc` skill and hooks), a per-user daemon, and a phone web app. `README.md` covers what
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
  `hooks/hooks.json` stays gated on `$SLASH_RC_HOME/on` so it costs nothing while `/rc` is off.
- **Never reachable from the internet.** Requests from public addresses are refused at the socket, and pairing
  only works from the machine's own LAN subnets. Don't widen either without an explicit setting.
- **No secrets in logs.** The daemon logs events, never tokens, pairing codes or message text. Device tokens are
  stored only as SHA-256 hashes.
- **The app loads nothing from the internet.** Its content security policy allows only its own files, with no
  inline script or style.
- Keep the README's "What works" table honest: mark something tested only after it has been.

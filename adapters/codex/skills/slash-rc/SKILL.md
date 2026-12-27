---
name: slash-rc
description: Control this Codex session from your phone. For people to type - $slash-rc turns it on at home, $slash-rc cloud over the internet; also off, pair, status and confirm.
---
`$slash-rc` is a command for slash-rc, a program on the user's computer. Its hook takes the line before it gets to you. You are reading this, so the hook didn't run, and nothing was shared.

Tell the user, in two or three short lines:

- Codex runs a new hook only after they have trusted it: type `/hooks`, open `UserPromptSubmit`, and trust the one called slash-rc. Then type `$slash-rc` again.
- If it isn't in that list: run `~/.slash-rc/slash-rc install codex` in a terminal, and start Codex again.

Don't run slash-rc yourself, and don't change Codex's settings for it: only the user can share a session.

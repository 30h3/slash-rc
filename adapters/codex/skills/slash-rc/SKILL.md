---
name: slash-rc
description: Control this Codex session from your phone. For people to type - $slash-rc turns it on at home, $slash-rc cloud over the internet; also off, pair, status, confirm, mine and guest.
---
`$slash-rc` is a command for slash-rc, a program on the user's computer. Its hook takes the line before it gets to you.

If you were also told that the line was for slash-rc, and what has come of it, then the hook did run: go by that, and leave out the rest of this page.

If not, the hook didn't run, and nothing was shared. Tell the user, in two or three short lines:

- Codex runs new hooks only after they have trusted them: with `/hooks` in a terminal, or in Settings > Hooks in the ChatGPT app. Trust the ones of slash-rc there, then type `$slash-rc` again.
- If they aren't in that list: run `~/.slash-rc/slash-rc install codex` in a terminal, then start Codex or the ChatGPT app again.

Don't run slash-rc yourself, and don't change Codex's settings for it: only the user can share a session.

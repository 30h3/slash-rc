---
name: slash-rc
description: Control this Claude Code session from your phone with slash-rc. /slash-rc turns it on, /slash-rc off, /slash-rc pair, /slash-rc status.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill *)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill "${CLAUDE_SESSION_ID}" "$ARGUMENTS"`

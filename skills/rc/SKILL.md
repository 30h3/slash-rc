---
name: rc
description: Control this Claude Code session from your phone with slash-rc. /rc turns it on, /rc off, /rc pair, /rc status.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill *)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill "${CLAUDE_SESSION_ID}" "$ARGUMENTS"`

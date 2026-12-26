---
name: slash-rc
description: Control this Claude Code session from your phone with slash-rc. /slash-rc turns it on at home, /slash-rc cloud over the internet; also off, pair, status and confirm.
argument-hint: "[off | pair | status | cloud | confirm <number>]"
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill *)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill "${CLAUDE_SESSION_ID}" "$ARGUMENTS"`

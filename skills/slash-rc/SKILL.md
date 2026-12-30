---
name: slash-rc
description: Control this Claude Code session from your phone or a chat app with slash-rc. /slash-rc shares it at home, /slash-rc cloud over the internet, /slash-rc slack (or teams, gchat, discord, telegram) in a chat; also off, pair, status, confirm, mine and guest.
argument-hint: "[off | pair | status | cloud | slack | teams | gchat | discord | telegram | confirm <number> | mine <phone> | guest <phone>]"
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill *)
---
!`node "${CLAUDE_PLUGIN_ROOT}/bin/slash-rc.mjs" skill "${CLAUDE_SESSION_ID}" "$ARGUMENTS"`

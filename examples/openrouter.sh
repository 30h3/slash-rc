#!/bin/sh
# Claude Code on DeepSeek through OpenRouter, ready for slash-rc.
#
#   OPENROUTER_API_KEY=sk-or-... examples/openrouter.sh [claude args...]
#
# - ANTHROPIC_AUTH_TOKEN is set explicitly, so a saved claude.ai login is never sent to OpenRouter.
# - Every model slot points at the same model, so no background call asks OpenRouter for a Claude model id.
# - The session gets a minimal environment: the model can read its shell's environment, and it has no business
#   seeing your other keys.
# - --plugin-dir loads slash-rc from this checkout without installing it; drop it once the plugin is installed.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
key=${OPENROUTER_API_KEY:-${OPEN_ROUTER_API_KEY:-}}
[ -n "$key" ] || { echo "Set OPENROUTER_API_KEY first." >&2; exit 1; }
M=${SLASH_RC_MODEL:-deepseek/deepseek-v4.1-flash-1214}
exec env -i HOME="$HOME" USER="${USER:-}" LOGNAME="${LOGNAME:-}" SHELL="${SHELL:-/bin/sh}" PATH="$PATH" \
  TERM="${TERM:-xterm-256color}" COLORTERM="${COLORTERM:-}" LANG="${LANG:-en_US.UTF-8}" TMPDIR="${TMPDIR:-/tmp}" \
  TMUX="${TMUX:-}" TMUX_PANE="${TMUX_PANE:-}" ${SLASH_RC_HOME:+SLASH_RC_HOME="$SLASH_RC_HOME"} ${CLAUDE_CONFIG_DIR:+CLAUDE_CONFIG_DIR="$CLAUDE_CONFIG_DIR"} \
  ANTHROPIC_BASE_URL=https://openrouter.ai/api ANTHROPIC_API_KEY= ANTHROPIC_AUTH_TOKEN="$key" \
  ANTHROPIC_MODEL="$M" ANTHROPIC_DEFAULT_OPUS_MODEL="$M" ANTHROPIC_DEFAULT_SONNET_MODEL="$M" \
  ANTHROPIC_DEFAULT_HAIKU_MODEL="$M" ANTHROPIC_SMALL_FAST_MODEL="$M" CLAUDE_CODE_SUBAGENT_MODEL="$M" \
  DISABLE_TELEMETRY=1 DISABLE_ERROR_REPORTING=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
  claude --plugin-dir "$here" "$@"

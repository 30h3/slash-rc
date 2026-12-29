#!/bin/sh
# Codex runs this on every prompt. Unless the line begins with $slash-rc it ends right here, after a few milliseconds.
# While a session is shared from the ChatGPT app, Codex runs it before each step as well, and before it asks for a yes. Then only what is about
# such a session goes on from here: slash-rc keeps a file with the session's name for as long as it is shared.
in=$(cat)
event=${in#*'"hook_event_name":"'}
event=${event%%'"'*}
root=${0%/adapters/codex/hook.sh}
state=${root%/*}
run=$state/slash-rc
if [ ! -f "$run" ] || [ ! -x "$run" ]; then run=; state=${SLASH_RC_HOME:-$HOME/.slash-rc}; fi

typed=
if [ "$event" = UserPromptSubmit ]; then
  case ${in#*'"prompt":"'} in '$slash-rc'* | '/slash-rc'* | '[$slash-rc'*) typed=1 ;; esac
fi
if [ -z "$typed" ]; then
  [ -d "$state/codex-app" ] || exit 0
  sid=${in#*'"session_id":"'}
  sid=${sid%%'"'*}
  case $sid in '' | *[!0-9A-Za-z_-]*) exit 0 ;; esac
  [ -f "$state/codex-app/$sid" ] || exit 0
fi

# The launcher in the state folder knows where Node is. A plugin straight from GitHub has none, and takes the one on the PATH.
if [ "$run" ]; then set -- "$run"; else set -- node "$root/bin/slash-rc.mjs"; fi
if out=$(printf '%s\n' "$in" | "$@" adapter codex hook 2>/dev/null); then
  [ -z "$out" ] || printf '%s\n' "$out"
elif [ "$typed" ]; then
  printf '%s\n' '{"decision":"block","reason":"slash-rc could not start. It needs Node 20 or later: https://nodejs.org"}'
fi

#!/bin/sh
# Codex runs this on every prompt. Unless the line begins with $slash-rc it ends right here, after a few milliseconds.
in=$(cat)
case ${in#*'"prompt":"'} in
  '$slash-rc'* | '/slash-rc'*) ;;
  *) exit 0 ;;
esac

# The launcher in the state folder knows where Node is. A plugin straight from GitHub has none, and takes the one on the PATH.
root=${0%/adapters/codex/hook.sh}
run=${root%/*}/slash-rc
if [ -f "$run" ] && [ -x "$run" ]; then set -- "$run"; else set -- node "$root/bin/slash-rc.mjs"; fi
if out=$(printf '%s\n' "$in" | "$@" adapter codex hook 2>/dev/null); then
  printf '%s\n' "$out"
else
  printf '%s\n' '{"decision":"block","reason":"slash-rc could not start. It needs Node 20 or later: https://nodejs.org"}'
fi

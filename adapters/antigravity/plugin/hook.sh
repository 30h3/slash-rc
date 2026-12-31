# agy runs this at every step of every session (hooks.json says at which), so most of the time it only has to get out of the way. While
# nothing is shared it starts no program but cat, before and after a request to the model, to see what was typed. slash-rc itself only
# runs for a session that is shared, or was and still has its bell (bell.sh), or when somebody has typed /slash-rc. Printing nothing tells
# agy to go on as if this weren't here.
yes='' d="${SLASH_RC_HOME:-$HOME/.slash-rc}"
set -- "$d"/on/*.json "$d"/bells/*
case $event in
  *Invocation) ;;
  *) [ -e "$1" ] || exit 0 ;;
esac
in=$(cat)
case $event$in in *Invocation'{'*'"lastUserInput":"/slash-rc'*) yes=1 ;; esac
for f; do
  sid=${f##*/}
  case $in in *"\"${sid%.json}\""*) yes=1 ;; esac
done
[ "$yes" ] || exit 0
printf '%s\n' "$in" | "$d/slash-rc" adapter antigravity hook "$PPID"
# Somebody has killed it, maybe while the phone was asked: that is no yes.
[ $? -gt 128 ] && [ $event = PreToolUse ] && echo '{"decision":"deny","reason":"slash-rc was ended before anybody had allowed this. Tell the user, and do not try it again."}'
exit 0

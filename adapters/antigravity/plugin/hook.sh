# agy runs this at every step of every session (hooks.json says at which), so most of the time it only has to get out of the way. While
# nothing is shared it starts no program but cat, before and after a request to the model, to see what was typed. slash-rc itself only
# runs for a session that is shared, or was and still has its bell (bell.sh) or a refusal (main.mjs), or when somebody has typed /slash-rc.
# Printing nothing tells agy to go on as if this weren't here.
yes='' d="${SLASH_RC_HOME:-$HOME/.slash-rc}"
# A refusal (main.mjs) is only about the agy that it was in, and goes with it.
ours=''
for f in "$d"/refused/*.json; do
  [ -e "$f" ] && read -r agy typed <"$f" || continue
  if [ "$agy" = "$PPID" ]; then ours=1; else kill -0 "$agy" 2>/dev/null || rm -f "$f"; fi
done
set -- "$d"/on/*.json "$d"/bells/* ${ours:+"$d"/refused/*.json}
case $event in
  *Invocation) ;;
  *) [ -e "$1" ] || [ -e "$2" ] || [ "$ours" ] || exit 0 ;;
esac
in=$(cat)
case $event$in in *Invocation'{'*'"lastUserInput":"/slash-rc'*) yes=1 ;; esac
for f; do
  sid=${f##*/}
  case $in in *"\"${sid%.json}\""*) yes=${sid%.json} ;; esac
done
[ "$yes" ] || exit 0
printf '%s\n' "$in" | "$d/slash-rc" adapter antigravity hook "$PPID"
s=$?
[ $s -ne 0 ] && [ $event = PreToolUse ] || exit 0
# Somebody has killed it, maybe while the phone was asked: that is no yes, and it holds until a person writes the next prompt (main.mjs). Or it
# isn't there any more, as after an uninstall. Then a refusal holds until something is typed, and nothing else changes.
mark="$d/refused/$yes.json" t=${in##*'"transcriptPath":"'}
t=${t%%'"'*}
was=''
[ -e "$mark" ] && read -r agy was <"$mark"
typed=$(grep -F "\"conversationId\":\"$yes\"" "${t%%/brain/*}/history.jsonl" 2>/dev/null | grep -cv '"type":"')
if [ $s -gt 128 ]; then
  mkdir -p "$d/refused" && echo "$PPID ${typed:-0}" >"$mark"
elif [ ! "$was" ] || [ "${typed:-0}" -gt "$was" ]; then
  rm -f "$mark"
  exit 0
elif [ "${typed:-0}" -lt "$was" ]; then
  echo "$PPID ${typed:-0}" >"$mark" # an agy that ended has shortened the file: from here on, the next prompt counts
fi
echo '{"decision":"deny","reason":"Nobody has allowed this, and slash-rc has ended. Nothing is done until the user writes the next prompt. Tell them."}'

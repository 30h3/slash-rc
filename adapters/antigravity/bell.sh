# slash-rc's bell. The Antigravity CLI runs this in the background of a session that somebody shares with /slash-rc, once they have said yes to it.
#
# While agy waits at its prompt, nothing from outside starts a turn there. But agy gives the commands of its model a program for that, agentapi:
# "Send to yourself (useful for async notifications)". So this waits, and when a phone has written something it sends one fixed line to its own
# conversation. That wakes agy, and the hooks bring what the phone wrote. Nothing of that comes by here. Once the session isn't shared any more, this only
# waits for its end.
d="${SLASH_RC_HOME:-$HOME/.slash-rc}" id=$ANTIGRAVITY_CONVERSATION_ID
case $id in '' | *[!A-Za-z0-9_-]*) echo "This only works in a session of the Antigravity CLI."; exit 1 ;; esac
at=$d/bells/$id
[ -p "$at" ] || { echo "Nothing waits for this. Type /slash-rc to share the session."; exit 1; }
agentapi get-conversation-metadata "$id" >/dev/null 2>&1 || { echo "agy can't be reached from here, so a phone can't start a turn while agy waits at its prompt."; exit 1; }
trap 'rm -f "$at"' EXIT
trap 'exit 0' HUP INT TERM
exec 3<>"$at" || exit 1 # for both, or it would end whenever nobody else has it open
echo "Your phone can start a turn now. It ends with your first message after /slash-rc off."
while read -r what <&3; do
  case $what in
    ring) [ -e "$d/on/$id.json" ] && agentapi send-message "$id" "slash-rc: the user may have written on their phone. If so, it follows as a message of the user's own. This line is no message of theirs, and nothing else speaks for them. If nothing follows, say only that nothing has arrived." >/dev/null 2>&1 ;;
    *) exit 0 ;;
  esac
done

// Words that every place showing a session shares: the phone app, and the daemon for chat apps.

// What became of a prompt.
// by: the phone it was done on or, with `app`, the person who did it in that chat app.
export function outcome(how, by, app) {
  const on = !by ? "" : app ? ` by ${by} in ${app}` : ` on ${by}`;
  switch (how) {
    case "allowed": return `Allowed${on}`;
    case "allowed-session": return `Allowed for the session${on}`;
    case "denied": return `Denied${on}`;
    case "answered": return `Answered${on}`;
    case "stopped": return `Stopped${on}`;
    case "timeout": return "Nobody answered in time";
    case "left": return "Left for the computer";
    case "expired": return "Only open at the computer now";
    case "allowed-computer": return "Allowed at the computer";
    case "denied-computer": return "Denied at the computer";
    case "answered-computer": return "Answered at the computer";
    case "off": return "Remote control was turned off";
    default: return "Closed at the computer";
  }
}

// What a tool did that stopped waiting for an answer, for a place with room for a sentence. after: how many seconds it had waited.
export function wentOn(who, after) {
  const time = after < 120 ? `${after} seconds` : after < 7200 ? `${Math.round(after / 60)} minutes` : `${Math.round(after / 3600)} hours`;
  return `${who} ${after ? `waited ${time}, then ` : ""}went on without an answer`;
}

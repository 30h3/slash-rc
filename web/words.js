// Words that every place showing a session shares: the phone app, the iPhone app, and the daemon for chat apps.

// What a session is doing.
export const STATES = { working: "Working", waiting: "Needs you", computer: "Asking at the computer", idle: "Ready", offline: "Not reachable" };

// An answer in one word, written where words go. Words never allow anything. While a request is open they say what to do instead, and
// nobody means that by "yes": so these go nowhere, and whoever wrote them is told about the buttons.
export const VERDICT = /^(y|yes|yep|yeah|ok|okay|sure|go( ahead)?|allow( it| once)?|approved?|n|no|nope|deny|denied|reject(ed)?|don'?t|stop)[.!]*$/i;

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
    case "left": return "Left for the computer";
    case "expired": return "Only open at the computer now";
    case "allowed-computer": return "Allowed at the computer";
    case "denied-computer": return "Denied at the computer";
    case "answered-computer": return "Answered at the computer";
    case "off": return "Remote control was turned off";
    default: return "Closed at the computer";
  }
}

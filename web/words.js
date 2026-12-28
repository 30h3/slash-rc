// Words that every place showing a session shares: the phone app, the iPhone app, and the daemon for chat apps.

// What a session is doing.
export const STATES = { working: "Working", waiting: "Needs you", computer: "Asking at the computer", idle: "Ready", offline: "Not reachable" };

// A yes or no and nothing else, written where words go. Words never allow anything. While a request is open they say what to do instead, and
// nobody means that by "yes, go ahead": so these go nowhere, and whoever wrote them is told about the buttons.
const YES_OR_NO = "y|yes|yep|yeah|yup|n|no|nope|ok|okay|k|sure|fine|good|great|perfect|lgtm|go|allow|allowed|approve|approved|accept|proceed|continue|run|do|don['’]?t|deny|denied|reject|rejected|stop|once|always|never|not|please|thanks|si|sí|oui|non|ja|nein|sim|da|да|нет|👍|👎|👌|✅|❌";
const BESIDE = "sounds|looks|on|ahead|for|to|me|and|it|this|that|now"; // says neither by itself
const any = (words) => `(?:${words})\\p{Emoji_Modifier}?\\ufe0f?(?:[\\s,.!?]+|$|(?=\\p{Extended_Pictographic}))`;
export const VERDICT = new RegExp(`^(?:${any(BESIDE)})*${any(YES_OR_NO)}(?:${any(`${YES_OR_NO}|${BESIDE}`)})*$`, "iu");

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

// Pictures on their way to the computer. n: how many of them are there.
export const onTheWay = (n, many) => (many === 1 ? "Sending the picture…" : `Sending ${n + 1} of ${many}…`);

// What a tool did that stopped waiting for an answer, for a place with room for a sentence. after: how many seconds it had waited.
export function wentOn(who, after) {
  const time = after < 120 ? `${after} seconds` : after < 7200 ? `${Math.round(after / 60)} minutes` : `${Math.round(after / 3600)} hours`;
  return `${who} ${after ? `waited ${time}, then ` : ""}went on without an answer`;
}

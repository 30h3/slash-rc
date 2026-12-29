// slash-rc's own service for Cloud: its relay, the app for phones, and the account service where people sign in. null while it isn't open. On
// the day it opens this becomes
//   { relay: "wss://relay.slash-rc.ai/v1", app: "https://app.slash-rc.ai/", account: "https://account.slash-rc.ai" }
// and nothing else in lib/ changes. It is a constant in the code on purpose: no variable, file or project can point a computer elsewhere while
// the person thinks that it uses this one. Tests pass another one to the functions below.
export const PUBLIC = { relay: "wss://relay.slash-rc.ai/v1", app: "https://app.slash-rc.ai/", account: "https://account.slash-rc.ai" };

// What Cloud goes by. Addresses of one's own in config.json count whole, so never somebody's own relay with this account service. A pass of one's
// own (`invite`) needs no account: then nobody is asked to sign in, also when that relay refuses it.
export function places(own = {}, open = PUBLIC) {
  const text = (value) => (typeof value === "string" ? value : "");
  const mine = ["relay", "app", "account"].some((name) => text(own[name])), from = mine || !open ? own : open, invite = text(own.invite);
  const all = { ...own, relay: text(from.relay), app: text(from.app), account: invite ? "" : text(from.account) };
  // The pass is there to be used, not shown: printed, or turned into JSON, the config has none.
  return Object.defineProperty(all, "invite", { value: invite, enumerable: false, writable: true, configurable: true });
}

// Where Cloud isn't set up. With slash-rc's own service that can only be because config.json has addresses of its own, and not all of them.
export function notSetUp(open = PUBLIC) {
  return open
    ? "slash-rc Cloud isn't set up on this computer: the \"cloud\" section of config.json has addresses of its own, and not all that it takes. Without any, it uses slash-rc's own service; docs/cloud/self-hosting.md in the slash-rc repository says what a relay of your own needs."
    : "slash-rc Cloud isn't set up on this computer, and there is no public service yet. To use a relay of your own, put its addresses in the \"cloud\" section of config.json; docs/cloud/self-hosting.md in the slash-rc repository says how.";
}

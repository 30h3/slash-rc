// The pages, as text. They have no script and their Content-Security-Policy allows none. Whatever is put into `html` is
// escaped, unless `html` made it: GitHub's name for somebody is a stranger's text here.
import { reportTo } from "../../web/guest.js";

class Html { constructor(text) { this.text = text; } }
const SIGNS = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const put = (value) => value instanceof Html ? value.text
  : Array.isArray(value) ? value.map(put).join("")
  : value == null || value === false ? "" : String(value).replace(/[&<>"']/g, (sign) => SIGNS[sign]);
const html = (parts, ...values) => new Html(parts.reduce((all, part, i) => all + put(values[i - 1]) + part));

const DAY = 86400e3;
const written = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const dayInWords = (day) => written.format(day * DAY);
const ago = (day, today) => day >= today ? "today" : day === today - 1 ? "yesterday" : dayInWords(day);

const CLOUD = html`<code>/slash-rc cloud</code>`;
const NAMES = { github: "GitHub", apple: "Apple" };
const SIGNED = { web: "Browser", ios: "iPhone", app: "The web app" };

// `two`: a page that asks for one thing has two sides, like the page with the pairing code: the computer's in graphite, on
// which stands what this is about, and paper for what somebody does. `body`: a page to read is one sheet.
function page({ site }, { title, how, act, body }) {
  const mark = html`<a class="mark" href="${site}/"><img src="/mark.png" width="192" height="97" alt="slash-rc"></a>`;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${title} · slash-rc Cloud</title>
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/look.css">
<link rel="stylesheet" href="/pages.css">
</head>
${body ? html`<body class="sheet">
<header>${mark}</header>
<main>
${body}
</main>
<footer><a href="${site}/terms">Terms</a> <a href="${site}/privacy">Privacy</a> <a href="${site}/">slash-rc</a></footer>` : html`<body class="two">
<header>${mark}</header>
<main>
<div class="how">
${how}
</div>
<div class="act">
${act}
</div>
</main>`}
</body>
</html>
`.text;
}

const form = (action, inside) => html`<form method="post" action="${action}">${inside}</form>`;
// Where somebody's account is, or the page to sign in. Not "/": there Cloudflare itself sends people on to here (_redirects), so that everything the Worker
// has to answer has an address of its own, and one rule in front of it can count all of that.
export const HOME = "/account";
export const NAME = "/name";
const home = html`<a class="btn lg" href="${HOME}">Your account</a>`;

// ---------- signing in ----------

// Apple says how its button has to look: as prominent as any other, and with its logo, unchanged (build.mjs, pages.css).
const LOGO = { apple: html`<picture><source srcset="/apple-black.svg" media="(prefers-color-scheme: dark)"><img src="/apple-white.svg" alt=""></picture>` };
const signIn = ({ site, providers }, to) => html`<div class="keys">
${providers.map((by) => html`<a class="btn lg ${LOGO[by] ? by : "primary"}" href="/in/${by}?to=${to}">${LOGO[by]}Continue with ${NAMES[by]}</a>
`)}</div>
<p class="small">By signing in you agree to the <a href="${site}/terms">terms</a>. What we keep is on the <a href="${site}/privacy">privacy page</a>.</p>
<p><b>This account can’t open your sessions.</b> Only your phone can. At home, <span class="nb">slash-rc</span> works without one.</p>`;

// Whoever signs in another way than the first time has a second account, and it's empty.
const another = ({ providers }, { by, computers }, to) => !computers && providers.filter((one) => one !== by).map((one) => html`
<p>Signed up with ${NAMES[one]}? <a href="/in/${one}?to=${to}">Sign in with that</a>.</p>`);
// We don't ask Apple for a name. So the one that stands there is ours (keys.mjs), and nobody can know that who sees it for the first time.
const madeUp = (by) => by === "apple" && html` We made that name up, because we don’t ask Apple for yours.`;

export const signedOut = (set) => page(set, {
  title: "Sign in",
  how: html`<h1>Reach your computer from anywhere.</h1>
<p>Sign in once, and slash-rc Cloud connects your phone and your computer over any network. <span class="whole">Free during the beta.</span></p>`,
  act: signIn(set, HOME),
});

export const addSignedOut = (set, { ask }) => page(set, {
  title: "Add your computer",
  how: html`<h1>Add your computer</h1>
<p>Sign in, and the computer that showed you this link can use <span class="nb">slash-rc</span> Cloud. <span class="whole">Free during the beta.</span></p>`,
  act: signIn(set, `/add/${ask}`),
});

// ---------- a computer that asks ----------

export const add = (set, { ask, words, by, name, handle, computers }) => page(set, {
  title: "Add this computer?",
  how: html`<h1>Add this computer?</h1>
<p>Its screen should say</p>
<p class="words">${words}</p>`,
  act: html`<p>If it says something else, or you didn’t just type ${CLOUD}, don’t add it.</p>
<div class="keys">
${form(`/add/${ask}`, html`<button class="btn lg primary">Add this computer</button>`)}
${form(`/add/${ask}/no`, html`<button class="btn lg">Don’t add it</button>`)}
</div>
<p class="small">Signed in ${handle ? html`as <b>@${handle}</b>, with ${NAMES[by]} (${name})` : html`with ${NAMES[by]} as ${name}`}.${!handle && madeUp(by)}</p>${another(set, { by, computers }, `/add/${ask}`)}`,
});

export const added = (set, { words }) => page(set, {
  title: "Your computer is in",
  how: html`<h1>Your computer is in</h1>
<p>Go back to it. It goes on by itself.</p>`,
  act: html`<p>In your account it’s called <b class="nb">${words}</b>. You can remove it there at any time.</p>
<div class="keys">${home}</div>`,
});

export const notAdded = (set) => page(set, {
  title: "Nothing was added",
  how: html`<h1>Nothing was added</h1>
<p>That computer stays out, and its link is used up.</p>`,
  act: html`<p>Was it yours after all? Type ${CLOUD} on it again, and compare the two words.</p>
<div class="keys">${home}</div>`,
});

export const stillIn = (set, { words }) => page(set, {
  title: "It’s in your account",
  how: html`<h1>It’s in your account</h1>
<p>This computer was added before you said no.</p>`,
  act: html`<p>There it’s called <b class="nb">${words}</b>. If you didn’t mean to add it, remove it there. It stops using Cloud within minutes, or within three days if it can’t reach us.</p>
<div class="keys">${home}</div>`,
});

export const taken = (set) => page(set, {
  title: "In somebody’s account already",
  how: html`<h1>In somebody’s account already</h1>
<p>Somebody has added this computer to their account.</p>`,
  act: html`<p>If that wasn’t you, type <code class="command"><span class="nb">/slash-rc</span> <span class="nb">cloud</span> <span class="nb">leave</span></code> on it. Then you can add it again.</p>
<div class="keys">${home}</div>`,
});

export const runOut = (set) => page(set, {
  title: "This link has run out",
  how: html`<h1>This link has run out</h1>
<p>Type ${CLOUD} again for a new one.</p>`,
  act: html`<p>A link is good for 10 minutes, and for one computer once.</p>
<div class="keys">${home}</div>`,
});

export const full = (set, { most }) => page(set, {
  title: "Your account is full",
  how: html`<h1>Your account is full</h1>
<p>It takes ${most} computers.</p>`,
  act: html`<p>Remove one that you don’t use any more. Then open the link again, within its 10 minutes.</p>
<div class="keys">${home}</div>`,
});

// ---------- the account ----------

const computer = ({ key, words, since, last }, today) => html`<li><details name="computer">
<summary><b>${words}</b> <span>added ${dayInWords(since)}, last used ${ago(last, today)}</span> <span class="turn"><span class="shut">Remove</span><span class="open">Keep it</span></span></summary>
<p>It stops using Cloud within minutes, or within three days if it can’t reach us. At home it goes on as before. To add it again, type ${CLOUD} on it.</p>
${form("/computers/remove", html`<input type="hidden" name="key" value="${key}"><button class="btn danger">Remove ${words}</button>`)}
</details></li>
`;

// Somebody who is connected. What ends that asks first, like a computer: the row opens, and the button is inside.
const close = ({ name, since }) => html`<li><details name="person">
<summary><b>@${name}</b> <span>connected since ${dayInWords(since)}</span> <span class="turn"><span class="shut">End</span><span class="open">Keep</span></span></summary>
<p>You two can’t share sessions any more then. Their phones lose what your computers share with them as soon as a computer hears of it, and the other way round. To connect again, one of you asks and the other accepts.</p>
<div class="side">
${person("end", name, html`<button class="btn danger" aria-label="End connection with @${name}">End connection</button>`)}
${person("block", name, html`<button class="btn danger" aria-label="Block @${name}">Block</button>`)}
</div>
<p class="small">Blocked, they can’t ask you again. They aren’t told.</p>
</details></li>
`;
const person = (what, name, button) => form(`/people/${what}`, html`<input type="hidden" name="name" value="${name}">${button}`);
const small = (what, name, words, about) => person(what, name, html`<button class="btn" aria-label="${about}">${words}</button>`);

// The field for a user name, with what is wrong beside it. wrong: in words, or nothing.
const field = ({ label, name, value = "", hint, wrong }) => html`<label for="${name}">${label}</label>
<div class="at"><span aria-hidden="true">@</span><input id="${name}" name="${name}" value="${value}" type="text" required maxlength="40" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="${[hint && `${name}-hint`, wrong && `${name}-wrong`].filter(Boolean).join(" ")}"${wrong && html` aria-invalid="true" autofocus`}></div>
${wrong && html`<p class="wrong" id="${name}-wrong"><b>Not done.</b> ${wrong}</p>
`}${hint && html`<p class="small" id="${name}-hint">${hint}</p>`}`;
const ask = (more) => form("/people/ask", html`${field({ label: "Their user name", name: "name", hint: "Type all of it. Nobody can be searched for here, and neither can you.", ...more })}
<button class="btn">Ask to connect</button>`);

// contact: where a mail goes that reports somebody. Without one there is no such link.
const people = ({ contact }, { handle, people: all, asks, more, asked, blocked }) => html`<section id="people">
<h2>People</h2>
<div>
${!handle ? html`<p>To share a session with somebody, both of you need a user name. <a href="${NAME}">Pick yours</a>.</p>` : html`${asks.length > 0 && html`<h3>They ask to connect</h3>
<ul class="rows">
${asks.map((one) => html`<li class="ask"><div><b>@${one.name}</b> <span>since ${dayInWords(one.since)}</span></div>
<div class="side">${small("accept", one.name, "Accept", `Accept @${one.name}`)}${small("decline", one.name, "Decline", `Decline @${one.name}`)}${small("block", one.name, "Block", `Block @${one.name}`)}${contact && html`<a class="btn" href="${reportTo(contact, one.name, handle)}" aria-label="Report @${one.name}">Report</a>`}</div></li>
`)}</ul>
${more > 0 && html`<p><b>And ${more} more.</b> Whoever asked first is at the top, and the next ones come as you answer these. If you’re waiting for somebody who isn’t here, type their user name below: if they have asked, you’re connected at once.</p>
`}<p class="small">Decline, and you hear nothing more from them for 30 days. They aren’t told. Accept only whom you know: ask them yourself whether that is their name. Accepting shares nothing yet.</p>
${contact && html`<p class="small">Report opens a mail to <b class="nb">${contact}</b> with the user names filled in. Nothing is sent until you send it.</p>
`}`}${all.length > 0 && html`<h3>Connected</h3>
<ul class="rows">
${all.map(close)}</ul>
`}${asked.length > 0 && html`<h3>You asked</h3>
<ul class="rows">
${asked.map((one) => html`<li class="ask"><div><b>@${one.name}</b> <span>since ${dayInWords(one.since)}</span></div>
<div class="side">${small("cancel", one.name, "Take back", `Take back what you asked @${one.name}`)}</div></li>
`)}</ul>
<p class="small">We don’t tell you if nobody has that name, or if they said no. After 30 days a request goes by itself, and if they delete their account.</p>
`}${blocked.length > 0 && html`<h3>Blocked</h3>
<ul class="rows">
${blocked.map((one) => html`<li class="ask"><div><b>${one.name ? `@${one.name}` : "Deleted account"}</b> <span>since ${dayInWords(one.since)}${one.name && ", by the name they had then"}</span></div>
<div class="side">${form("/people/unblock", html`<input type="hidden" name="id" value="${one.id}"><button class="btn" aria-label="Unblock ${one.name ? `@${one.name}` : `the deleted account that you blocked on ${dayInWords(one.since)}`}">Unblock</button>`)}</div></li>
`)}</ul>
<p class="small">A block also holds if they delete their account and sign up again.</p>
`}${!all.length && !asks.length && !asked.length && html`<p>Nobody yet. Connect with somebody, and the two of you can share sessions. That alone shares nothing.</p>
`}${ask()}`}
</div>
</section>`;

const NOT_ASKED = {
  bad: () => html`A user name has 3 to 20 letters, digits and hyphens.`,
  self: () => html`That’s you.`,
  handle: () => html`Pick a user name of your own first. <a href="${NAME}">Pick one</a>.`,
  many: (of) => ({ asked: html`20 of your requests are open. Take one back first.`, people: html`You’re connected with 50 people, and there is no room for more. End one first.`, theirs: html`They’re connected with 50 people, and there is no room for more.` })[of],
};
export const notAsked = (set, { typed, no, of }) => page(set, {
  title: "Connect with somebody",
  how: html`<h1>Connect with somebody</h1>
<p>Then the two of you can share sessions. They have to accept first.</p>`,
  act: html`${ask({ value: typed, wrong: NOT_ASKED[no](of) })}
<p><a href="${HOME}#people">Back to your account</a></p>`,
});

const TAKEN_AWAY = "The user name that you had can’t be used here, so we gave you this one. You can pick another one now.";
const NOT_TAKEN = {
  bad: () => html`It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another.`,
  taken: () => html`You can’t have that one. Try another.`,
  unfit: () => html`That name can’t be used. Pick another one.`,
  soon: (next, handle) => html`You can ${handle ? "change it again" : "pick one"} on ${dayInWords(next)}.${!handle && " You picked one not long ago, before you deleted your account."}`,
};
// to: where it goes on. next: the day from which it can be changed, if that is still to come.
export const name = (set, { handle, named, to, typed, no, next }) => page(set, {
  title: handle ? "Your user name" : "Pick a user name",
  how: html`<h1>${handle ? "Your user name" : "Pick a user name"}</h1>${handle && html`
<p class="words">@${handle}</p>`}${handle && named === 0 && html`
<p>${TAKEN_AWAY}</p>`}
<p>${handle ? "People who know it can ask to connect with you, and share sessions." : "It’s what you’re called here, and what somebody types to share a session with you."}</p>`,
  act: next != null ? html`<p>${NOT_TAKEN.soon(next, handle)}</p>
<div class="keys"><a class="btn lg" href="${to}">Back</a></div>`
    : html`${form(NAME, html`<input type="hidden" name="to" value="${to}">${field({ label: handle ? "New user name" : "User name", name: "handle", value: typed, wrong: no && NOT_TAKEN[no](next), hint: no !== "bad" && "3 to 20 letters, digits and hyphens. Capital letters count as small ones." })}
<div class="keys"><button class="btn lg primary">${handle ? "Change it" : "Take this name"}</button>
<a class="btn lg" href="${to}">${handle ? "Keep it" : "Later"}</a></div>`)}
<p class="small">${handle ? "Nobody else can have your old one for 90 days. You can change it once in 7 days, and have 5 names in 90 days. The people you’re connected with stay." : "You can change it, once in 7 days, and have 5 names in 90 days."} Nobody can search for it. Whoever types all of it can ask you to connect.</p>`,
});

export function account(set, { by, who, name, handle, named, ticket, since, last, until, computers, signins, today, ...whom }) {
  const others = signins.some((one) => !one.here);
  return page(set, {
    title: "Your account",
    body: html`<h1>Your account</h1>
<div class="who"><p>${handle ? html`<b class="handle">@${handle}</b> <a href="${NAME}">Change</a><br><span class="small">Signed in with ${NAMES[by]} as ${name}.</span>${named === 0 && html`<br>${TAKEN_AWAY}`}` : html`Signed in with ${NAMES[by]} as <b>${name}</b>.${madeUp(by)} <a href="${NAME}">Pick a user name</a>`}${until != null && html`<br>${until === 0 ? "This account can’t use Cloud any more." : until >= today ? `Free until ${dayInWords(until)}.` : `Your time in Cloud ended on ${dayInWords(until)}.`}`}</p>
${form("/signout", html`<button class="btn">Sign out</button>`)}</div>
${set.news && html`<p class="note">${set.news}</p>
`}<section>
<h2>Computers</h2>
<div>
${computers.length ? html`<ul class="rows">
${computers.map((one) => computer(one, today))}</ul>
<p class="small">We don’t know their names. Each computer shows its two words when you type ${CLOUD}.</p>`
    : html`<p>None yet. Type ${CLOUD} on a computer, or tap <b>Use it away from home</b> in the iPhone app.</p>${another(set, { by, computers: 0 }, HOME)}`}
</div>
</section>
${people(set, { handle, ...whom })}
<section>
<h2>Signed in</h2>
<div>
<ul class="rows">
${signins.map((one) => html`<li><b>${one.here ? "This browser" : SIGNED[one.what]}</b> <span>since ${dayInWords(one.since)}${!one.here && `, last used ${ago(one.last, today)}`}</span></li>
`)}</ul>
${others && form("/signout/others", html`<button class="btn">Sign out everywhere else</button>`)}
</div>
</section>
<section>
<h2>What we keep about you</h2>
<div>
<dl>
<div><dt>From ${NAMES[by]}</dt><dd>Your number there, ${who}, and ${by === "apple" ? html`nothing else. Your name here, ${name}, is made from it` : html`your name, ${name}`}</dd></div>
${handle && html`<div><dt>Your user name</dt><dd>@${handle}, ${named === 0 ? "from us, in place of one that can’t be used" : `picked on ${dayInWords(named)}`}. Names that you had before, for 90 days, as fingerprints: nobody else can have them so long. The days on which you picked them, for as long, with a fingerprint of you</dd></div>
`}<div><dt>Since</dt><dd>${dayInWords(since)}</dd></div>
<div><dt>Last used</dt><dd>${ago(last, today)[0].toUpperCase()}${ago(last, today).slice(1)}. An account that nobody uses for a year goes by itself.</dd></div>
<div><dt>For the relay</dt><dd>A number that stands for you there; only we can tell whose it is: <span class="number">${ticket}</span></dd></div>
<div><dt>For each computer</dt><dd>A key that it made for this account, the day it was added, and the day it was last used</dd></div>
<div><dt>For each person</dt><dd>That you’re connected, have asked or been asked, or blocked them; by which name, and since which day. If you said no, that, for 30 days. If you block somebody or say no, a fingerprint of them, which holds also after they sign up again. For a connection also a random number, by which your computers know it</dd></div>
<div><dt>For each sign-in</dt><dd>Browser, iPhone or web app, its first and its last day, and a fingerprint of its secret</dd></div>
<div><dt>For 20 minutes at most</dt><dd>Links and codes, while you sign in or add a computer. While one of your devices lets in another, what the two say to each other, which we can’t read, and at whose computers a guest’s phone waits</dd></div>
</dl>
<p>That is all: no email address, no internet addresses, no names of computers, nothing about your sessions. Cloudflare runs this service and keeps logs of its own, with internet addresses, for up to 31 days.</p>
</div>
</section>
<section>
<h2>Leaving</h2>
<div>
<p>Your computers stop using Cloud within minutes, or within three days if they can’t reach us. At home everything goes on.</p>
<p><a class="btn danger" href="/delete">Delete your account</a></p>
</div>
</section>`,
  });
}

export const remove = (set) => page(set, {
  title: "Delete your account?",
  how: html`<h1>Delete your account?</h1>
<p>Your computers stop using Cloud within minutes, or within three days if they can’t reach us. At home everything goes on.</p>`,
  act: html`<div class="keys">
${form("/delete", html`<button class="btn lg danger">Delete it</button>`)}
<a class="btn lg" href="${HOME}">Keep it</a>
</div>
<p class="small">All that your account’s page shows goes at once, and you’re signed out everywhere. Fingerprints that only we can make stay. For 90 days: of your user names, so that nobody passes for you, and you can’t have them back in that time either; and of you, with the days on which you picked them. With whoever has blocked you or said no to you: of you, so that this holds if you sign up again. For up to 30 days Cloudflare can still bring back earlier states of our database.</p>`,
});

// We have given back GitHub's token, and kept none of Apple's. So only the person can take us off there.
const LISTS = {
  github: html`<p>GitHub still lists slash-rc Cloud among the apps that you let in. You can <a href="https://github.com/settings/applications">take it off there</a>.</p>`,
  apple: html`<p>Apple still lists slash-rc among the apps that you use with your Apple Account. You can take it off there: <a href="https://support.apple.com/en-us/102571">Apple says how</a>.</p>`,
};
export const removed = (set, { by = "github" } = {}) => page(set, {
  title: "Your account is deleted",
  how: html`<h1>Your account is deleted</h1>
<p>At home, <span class="nb">slash-rc</span> goes on as before.</p>`,
  act: html`<p>Your computers stop using Cloud within minutes, or within three days if they can’t reach us.</p>
${LISTS[by]}`,
});

// ---------- when it doesn't work ----------

const TROUBLE = {
  declined: [(by) => html`You’re not signed in`, (by) => html`${by} says that you stopped there.`],
  away: [(by) => html`${by} doesn’t answer`, () => html`So we can’t sign you in right now. Nothing was kept.`],
  late: [() => html`That took too long`, () => html`Signing in has to be done within 10 minutes, in one browser that takes cookies.`],
  often: [() => html`Too many at once`, () => html`Wait a minute, then try again.`],
  ours: [() => html`That didn’t work`, () => html`It’s us, not you. Try again in a moment.`],
  foreign: [() => html`That didn’t come from here`, () => html`Another website sent you, so nothing was done.`],
  nothing: [() => html`There’s nothing here`, () => html`The address may have been cut off somewhere.`],
};
export function trouble(set, kind, { by = "github", again = HOME } = {}) {
  const [title, why] = TROUBLE[kind].map((words) => words(NAMES[by]));
  return page(set, {
    title,
    how: html`<h1>${title}</h1>
<p>${why}</p>`,
    act: html`<div class="keys">${kind === "nothing" || kind === "foreign" ? home : html`<a class="btn lg primary" href="${again}">Try again</a>`}</div>`,
  });
}

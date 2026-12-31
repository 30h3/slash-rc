// Signing in on a phone, and what that is good for. A phone that is signed in shows a number, and whoever types it on a device that is in already lets the phone in
// (door.js). A phone that is in lets in another one the same way. And a computer that is in no account comes into one with a tap here (pair-code.js).
//
// All of its screens are in this file and in people.js, which only this one knows, so an app without an account service has nothing of them: link.js gives null in its place, at home and in a hosted app that was
// built without one. Being signed in opens nothing by itself, and nothing goes to the account service before somebody has tapped something that needs it.
import { Account } from "./account.js";
import { ACCOUNT, BY } from "./config.js";
import { LinkError } from "./link-base.js";
import { NAME, b, button, inCodex, names, p, part, pause, plain, put, quiet, renew, status, typed } from "./leaf.js";
import { wordsOf } from "./names.js";
import { readCode, writeCode } from "./pair-code.js";
import { People } from "./people.js";
import { $, announce, brief, dayAndTime, el, icon, listed, reason, set, toast } from "./ui.js";
import { atDoor, canDo, nameOf, userOf } from "./words.js";

const WAYS = { github: "GitHub", apple: "Apple" };
const SCANNED = "slash-rc.scanned"; // the code of a computer that is in no account, while somebody signs in to add it
const CODE_MS = 10 * 60e3; // how long such a code lives
const COMES_MS = 15e3; // how long a computer may take from its account to the relay
const THERE_MS = 20e3, ALMOST_MS = 5e3, LOOK_MS = 300; // how long a phone that has a code may take to a computer, and once it has come to one of them, to the rest
const COMMAND = "~/.slash-rc/slash-rc";

const KEPT_MS = 3 * 864e5, came = (x) => `${x.at} ${x.kind} ${x.name}`; // what tells one of those who were let in from another
const addButton = () => [b("Connections"), " and the button at the end of the page"];

// A phone that sleeps doesn't answer, and whoever has typed its number hears that only after 25 seconds. So it stays awake while it shows one, where the browser can
// do that. When the app goes off the screen the browser ends it, so it is asked for again when that comes back.
const awake = {
  wanted: false, lock: null, asking: false,
  keep(wanted) {
    this.wanted = wanted;
    if (wanted) return void this.ask();
    this.lock?.release().catch(() => {});
    this.lock = null;
  },
  async ask() {
    if (!this.wanted || this.lock || this.asking || document.visibilityState !== "visible" || !navigator.wakeLock) return;
    this.asking = true;
    try {
      const lock = this.lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => { if (this.lock === lock) this.lock = null; });
      if (!this.wanted) this.keep(false);
    } catch { /* a phone that saves its battery says no */ }
    this.asking = false;
  },
};

export class SignIn {
  // What only the app knows. storage: this browser's. computers(): those that it is paired with. called(c), a computer's name between other words. phone(), what this
  // phone is called. safari(): whether this is an iPhone's browser, whose storage isn't that of the app on its Home Screen. show(id) puts a page on the screen, route()
  // goes where the address says, go(address) to another one, clean() takes a code out of the address. whose(code): the computer that a code is from, if this browser is
  // paired with it. bring(code) pairs with a computer that asks for no number, and gives it. pair(code, how) does it on the screen. known(c): what a computer says is
  // connected to it. look(c, id) opens the sheet of a phone there.
  constructor(app) {
    // run: what is on the screen, and why: what signing in there is good for. door: where this phone waits. stays: an iPhone's browser is to be used, and not the app on
    // the Home Screen. came: what is to be said about how this phone got in. met: phones that nobody has seen here yet. form: the page for another phone's number,
    // and added: "busy" while that phone is let in, "done" when the page says what came of it.
    Object.assign(this, { app, account: new Account({ url: ACCOUNT, storage: app.storage }), run: null, why: "", door: null, draws: null, stays: false, came: null, met: [], form: null, added: "" });
    this.page = this.leaf("v-signin", "signin-h");
    this.add = this.leaf("v-add", "add-h");
    this.people = new People({
      account: this.account, page: this.leaf("v-people", "people-h"), ways: (why) => [this.ways(why), this.promise()], waits: (of, as) => this.number(true, { of, as }),
      app: { ...app, calls: (all) => this.called(all), met: (all, name) => this.saw(all, name) },
    });
    this.kept(); // a code that is too old goes
    this.start = el("div", { class: "start" });
    $("unpaired-why").after(this.start);
    $("unpaired-h").textContent = "All your computers on this phone";
    $("unpaired-code").replaceChildren(b("Is there a code on your computer's screen?"), " Scan it with this phone's camera instead. To get one, type ", typed("/slash-rc cloud"), " in a session there.");
    // Whoever has a link opens the part with the field for it. One button on this page is the one to tap, and that is above.
    const paste = $("pair-paste"), field = el("details", { class: "help" }, el("summary", {}, "I have a pairing link ", icon("chevron", "chev")));
    paste.before(field);
    field.append(field.previousElementSibling, paste);
    $("pair-paste-go").classList.remove("primary");
    this.home = el("section", { class: "account", "aria-labelledby": "mine-h" });
    $("more").parentNode.after(this.home);
    this.news = el("div", { class: "news", hidden: true });
    $("main").prepend(this.news);
    this.sheet();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") this.wake(); });
    for (const comes of ["online", "offline", "pageshow"]) addEventListener(comes, () => this.wake());
  }

  leaf(id, title) {
    const leaf = el("div", { class: "leaf" });
    $("main").append(el("section", { class: "view", id, hidden: true, "aria-labelledby": title }, leaf));
    return leaf;
  }

  // Whether an iPhone's browser is the one to go on in: somebody has said so, or signed in there.
  get here() {
    return this.stays || !!this.account.who;
  }

  // Whose account it is, between other words.
  get name() {
    return brief(this.account.who?.name || "", NAME);
  }
  get person() {
    const { by } = this.account.who;
    return `${this.name} (${WAYS[by] || by})`;
  }

  // What these computers are called, between other words.
  called(all) {
    return names(all.map((c) => this.app.called(c)).sort((a, b) => a.localeCompare(b)));
  }

  // ---------- one thing after the other on the screen

  // Something new begins, and what was there is over. why: a word for what signing in is good for now. Gives whether this is still what the screen is about.
  begins(why = "") {
    this.leave();
    const run = this.run = {};
    this.why = why;
    return () => this.run === run;
  }

  // Somebody has gone elsewhere, so this phone doesn't wait at the door any more.
  leave() {
    this.door?.leave();
    this.run = this.door = this.draws = null;
    awake.keep(false);
  }

  // The app is back on the screen, or on the network, and what the door waited for may be long dead.
  wake() {
    this.door?.wake();
    awake.ask();
    this.draws?.();
  }

  // Puts this on the screen. What the person tapped is gone with that, so whoever goes by the keyboard or hears the page begins at its title.
  put(title, ...what) {
    const head = el("h2", { id: "signin-h", tabindex: "-1" }, title);
    put(this.page, head, what);
    this.app.show("v-signin");
    head.focus();
  }

  // The app shows another page. This is called for each of them.
  shows(id) {
    if (id !== "v-signin") this.leave();
    if (id !== "v-add") {
      this.form = null;
      if (this.added === "done") this.added = "";
    }
    this.people.shows(id === "v-people");
    this.draw();
  }

  // What stands on other pages of the app, as it is now.
  draw() {
    if (!$("v-unpaired").hidden) this.offers();
    if (!$("v-add").hidden) this.addPhone();
    if (!$("v-people").hidden) this.people.draw();
    if (!$("v-connections").hidden) this.mine();
    this.tell();
  }

  // Back to where the app was.
  back() {
    return button("Back", () => this.app.route());
  }

  // Something didn't work: why, and one thing to do about it. Whoever is signed out can sign in again right there.
  sorry(title, e, next) {
    this.put(title, el("p", { class: "error", role: "alert" }, reason(e)), e.code === "signin" ? this.ways(this.why) : next, this.back());
  }

  // ---------- signing in, and out

  // One button for each way to sign in. why: a word for what it is good for here, which comes back with the person. first(): what has to be kept before they go.
  ways(why, { by = BY, kind = "primary", first = () => {} } = {}) {
    const go = (way) => {
      try {
        first();
        location.assign(this.account.begin(way, why));
      } catch (e) { toast("Couldn't sign in", reason(e), { error: true }); }
    };
    const logo = (colour) => new URL(`./apple-${colour}.svg`, import.meta.url).pathname;
    const apple = () => el("picture", {}, el("source", { srcset: logo("black"), media: "(prefers-color-scheme: dark)" }), el("img", { src: logo("white"), alt: "" }));
    return el("div", { class: "keys" }, by.map((way) => el("button", { class: `btn lg ${way === "apple" ? "apple" : kind}`.trim(), type: "button", onclick: () => go(way) }, way === "apple" && apple(), `Continue with ${WAYS[way]}`)));
  }

  // What stands below them.
  promise() {
    const link = (text, path) => el("a", { href: `${this.account.url}/${path}`, target: "_blank", rel: "noopener noreferrer" }, text);
    return [
      quiet("Free during the beta. ", b("The account can't open your sessions."), " Only your own devices can."),
      quiet("By signing in you agree to the ", link("terms", "terms"), ". What we keep is on the ", link("privacy page", "privacy"), "."),
    ];
  }

  // Whose account it is, and the way out of it.
  whose() {
    const link = (text, go) => el("button", { class: "link", type: "button", onclick: go }, text);
    return el("div", {}, quiet("Does somebody share a session with you? For that you need no computer: ", link("People", () => { this.leave(); this.people.go(""); this.app.route(); })), quiet(`You're signed in as ${this.person}. `, link("Sign out", () => this.signOut())));
  }

  // The account's own page, where somebody can sign out everywhere else, and take a computer out of it.
  itsPage(text, kind) {
    return el("a", { class: kind, href: this.account.url, target: "_blank", rel: "noopener noreferrer" }, text);
  }

  async signOut() {
    this.leave();
    this.stays = true;
    this.people.forget();
    try { await this.account.signOut(); } catch {
      toast("Signed out here only", "You're signed out on this phone. The account service couldn't be reached, so your account's page still lists it. “Sign out everywhere else” there changes that.", { error: true });
    }
    announce("Signed out.");
    this.app.route();
  }

  // Somebody comes back from signing in: the address says so. Gives whether it does.
  comes(hash) {
    if (!/^#in=/.test(hash)) return false;
    this.stays = true;
    this.app.clean();
    this.finish(hash);
    return true;
  }

  async finish(hash) {
    const still = this.begins();
    this.put("Signing in…", status("Asking the account service."));
    try {
      const said = await this.account.finish(hash);
      if (!still()) return;
      if (!said) return this.app.route(); // that sign-in is done already
      announce(`You're signed in as ${this.person}.`);
      this.next(said);
    } catch (e) {
      if (!still()) return;
      this.why = e.data?.why || "";
      this.sorry("You're not signed in", e, e.unsure ? button("Try again", () => this.finish(hash), "primary") : this.ways(this.why));
    }
  }

  // What somebody has signed in for.
  next({ why, computers }) {
    if (why === "scanned" || why === "home") {
      const code = this.kept();
      return code ? this.asks(code, why) : this.sorry("That code has expired", new LinkError("Codes last 10 minutes. Get a new one on that computer, and scan it."));
    }
    const page = { phone: "#/phone", account: "#/connections", people: "#/people" }[why];
    if (page) return this.app.go(page);
    return computers ? this.number() : this.none();
  }

  // ---------- nothing is paired yet

  // On the page that says so: signing in comes first, and the way by a computer's code below it.
  offers() {
    const { who } = this.account, once = "let this phone in once. From then on it finds your computers by itself, on any network.";
    renew(this.start, JSON.stringify(who), () => (who ? [p(`L${once.slice(1)}`), button("Show a number", () => this.wants(), "primary"), this.whose()] : [p(`Sign in, then ${once}`), this.ways(""), this.promise()]));
  }

  // The steps to an iPhone's Home Screen. With the code of a computer that is in an account they are as at home. Without one, or if that computer has to be added
  // first, somebody signs in there.
  steps(code) {
    this.asAtHome ??= { says: $("home-says").textContent, last: [...$("home-last").childNodes], other: [...$("home-other").childNodes] };
    const { says, last, other } = this.asAtHome;
    $("home-says").textContent = !code ? "It opens like an app. You sign in there, and then let it in once." : code.computer ? "It opens like an app. You sign in there, and it adds this computer to your account." : says;
    $("home-last").replaceChildren(...(code ? last : ["Open ", typed("slash-rc"), " from your Home Screen, and sign in there."]));
    for (const id of ["home-lost", "home-has"]) $(id).hidden = !code;
    $("home-other").replaceChildren(...(!code?.computer ? other : [
      quiet("Say here that this computer is yours. The app on your Home Screen can then show a number for it, so there is nothing to copy."), button("Add this computer", () => this.asks(code, "home")),
    ]));
  }

  // Whoever is signed in wants this phone let in. Without a computer in the account nobody could do that.
  async wants() {
    const still = this.begins(this.app.computers().length ? "number" : "");
    this.put("One moment…", status("Asking the account service."));
    try {
      const { computers } = await this.account.me();
      if (still()) computers ? this.number(true) : this.none();
    } catch (e) {
      if (still()) this.sorry(e.code === "signin" ? "You're signed out" : "This phone isn't in yet", e, button("Try again", () => this.wants(), "primary"));
    }
  }

  none() {
    const others = BY.filter((way) => way !== this.account.who.by);
    this.begins();
    this.put(`No computer is in ${this.name}'s account yet`,
      p("On your computer, type ", typed("/slash-rc cloud"), " in a session. Then scan the QR code that it shows with this phone's camera."),
      quiet(inCodex()),
      quiet("No slash-rc yet? It's free, for Claude Code, Codex, OpenCode and other AI tools. ", el("a", { href: "https://github.com/30h3/slash-rc", rel: "noopener noreferrer" }, "Get it on GitHub")),
      button("Look again", () => this.wants(), "primary"),
      others.length > 0 && el("div", { class: "part" }, p(`Signed up with ${listed(others.map((way) => WAYS[way]), "or")}? Sign in with that: these are two accounts.`), this.ways("", { by: others, kind: "" })),
      this.app.computers().length > 0 && this.back(), this.whose());
  }

  // ---------- the number that lets this phone in

  // Shows a number until somebody has typed it, or goes elsewhere. tapped: a person has asked for it just now. Without that, others who tried many numbers here keep it
  // off the screen for ten minutes, also if the app starts anew.
  // guest: { of, as } to wait at somebody else's door, theirs and one's own user name.
  async number(tapped = false, guest = null) {
    const { app, account } = this, more = app.computers().length > 0, still = this.begins(guest ? "people" : more ? "number" : ""), now = { number: "", tried: false, before: false, woke: false, slept: false, lost: false };
    const got = { from: "", rooms: new Set(), here: [], had: [], lost: 0 }, coming = [], draw = this.draws = guest ? this.guestPage(now, guest) : this.numberPage(now, more);
    let end = null, bad = null, over = false; // over: what this phone still says to the door, as it leaves, changes nothing on the screen
    const says = () => { if (!over && still()) got.from ? this.comesIn(got) : draw(); };
    const door = this.door = account.door({
      name: app.phone(), ...(guest && { guest }),
      // The door asks again by itself, for as long as the number is good. Whether anybody answers is said on the screen, and so that it is said soon that somebody does
      // again, that request doesn't ask to wait there for as long as others do.
      ask: async (path, said, how) => {
        try {
          const answer = await account.ask(path, now.lost && said.wait ? { ...said, wait: 1 } : said, how);
          now.lost = false;
          return answer;
        } catch (e) {
          if (!how?.signal?.aborted) now.lost = e.code === "away";
          throw e;
        } finally { says(); }
      },
      onNumber: (number) => {
        if (number) Object.assign(now, { tried: false, before: now.before || now.tried, woke: false, slept: now.woke });
        now.number = number || "";
        awake.keep(!!number && still());
        if (number && still()) announce(`${guest ? `Tell ${guest.of} this number` : "Type this number on a device that is in already"}: ${[...number].join(" ")}`);
        says();
      },
      onTried: (_, { asleep }) => { now[asleep ? "woke" : "tried"] = true; says(); },
      onIn: ({ from, codes }) => {
        got.from = guest?.of || brief(from, NAME);
        coming.push(...codes.map((code) => this.takes(code, got, guest).then(says)));
        says();
      },
    });
    try { end = await door.stand({ tapped }); } catch (e) { bad = e; }
    await Promise.all(coming);
    over = true;
    if (this.door === door) this.door = null;
    if (got.here.length || got.had.length) return this.isIn(got, end, bad, still(), guest);
    if (!still() || !(end || bad)) return;
    this.draws = null;
    this.sorry("This phone isn't in yet", bad || new LinkError(`${guest ? `${guest.of} has typed the number` : `The number was typed on ${got.from}`}, but no computer has answered this phone. One has to be awake and online. Then start again with a new number.`),
      button(bad?.code === "away" ? "Try again" : "Show a new number", () => this.number(true, guest), "primary"));
  }

  // The screen with the number. Gives what brings it up to date. now: the number; whether somebody has come with another one since it is there (tried), or while an
  // earlier one was (before); whether one was typed while this phone was asleep, so that there will be a new one (woke), or this is it (slept); and whether the
  // account service can't be reached (lost).
  numberPage(now, more) {
    const digits = el("p", { class: "number" }), says = el("p", { class: "muted", role: "status" }), here = [el("span"), el("span")];
    const again = button("New number", () => { now.tried = now.before = now.woke = now.slept = false; this.door?.again(); });
    const draw = () => {
      const { number, tried, before, slept } = now, lost = now.lost || navigator.onLine === false, others = (tried || before) && !lost;
      renew(digits, number, () => [el("span", { "aria-hidden": "true" }, number ? `${number.slice(0, 3)} ${number.slice(3)}` : "…"), number && el("span", { class: "sr" }, [...number].join(" "))]);
      for (const n of here) set(n, number || "…");
      const text = lost ? (number ? "No connection right now. This number works again as soon as there is one." : "No connection right now. There is a number as soon as there is one.")
        : !others ? (!number ? "Getting a number…" : slept ? atDoor("phone", "asleep") : "Good for 10 minutes.")
          : !number ? "Somebody has typed other numbers, so this phone takes a new one. That takes a few seconds."
            : `${tried ? "Somebody has typed another number. If that was you, look again." : "This is a new number, because somebody has typed others."} If it wasn't you, somebody else is signed in to ${this.name}'s account: sign out everywhere else on `;
      renew(says, text, () => [text, others && number && [this.itsPage("its page"), "."]]);
      again.disabled = !number;
    };
    draw();
    this.put("Let this phone in",
      p(more ? "Type this number once: on the computer that you want here too, or on a phone that has it." : "Type this number once, on a computer or phone that's in already."),
      digits, says,
      part("type-there", "On your computer", quiet("In any session:"), el("pre", { class: "computer" }, "/slash-rc confirm ", here[0]), quiet(inCodex(), " Or in a terminal: ", el("code", {}, `${COMMAND} confirm `, here[1]))),
      part("type-phone", "On another phone", quiet("In slash-rc there, tap ", addButton(), ", then ", b("Add a phone"), ".")),
      el("div", { class: "part" }, again, more && this.back(), this.whose()));
    return draw;
  }

  // The same at somebody else's door. Whose it is stands above the number, and the number is for nobody else.
  guestPage(now, { of, as }) {
    const digits = el("p", { class: "number" }), says = el("p", { class: "muted", role: "status" }), again = button("New number", () => { now.tried = now.before = now.woke = now.slept = false; this.door?.again(); });
    const draw = () => {
      const { number, tried, before, slept } = now, lost = now.lost || navigator.onLine === false;
      renew(digits, number, () => [el("span", { "aria-hidden": "true" }, number ? `${number.slice(0, 3)} ${number.slice(3)}` : "…"), number && el("span", { class: "sr" }, [...number].join(" "))]);
      set(says, lost ? "No connection right now. There is a number as soon as there is one." : !number ? (tried || before ? "Another number was typed, so this phone takes a new one. That takes a few seconds." : "Getting a number…")
        : tried ? `Another number was typed. If that was ${of}, read this one out again.` : slept || before ? "This is a new number. The one before isn't good any more." : `Waiting for ${of}… Good for 10 minutes.`);
      again.disabled = !number;
    };
    draw();
    this.put(`Your number for ${brief(of, NAME)}`, p("Tell it only to ", b(of), ", by phone or in person."), digits, says,
      quiet(b(of), ` opens you, @${as}, under People, taps “Let ${brief(as, NAME)} in”, and types it there. You then see what ${of} shares with you, and nothing else.`),
      el("div", { class: "part" }, again, button("Cancel", () => { this.leave(); this.app.go("#/people"); this.app.route(); })));
    return draw;
  }

  // One of the codes that let this phone in. It is good for three minutes, so the phone goes to that computer at once. One that fails doesn't stop the others.
  async takes(text, got, guest) {
    const code = readCode(text), had = code && this.app.whose(code);
    if (had) got.had.push(had);
    if (had || !code || got.rooms.has(code.room)) return;
    got.rooms.add(code.room);
    try { got.here.push(await this.app.bring(code, guest ? { guest: guest.of } : {})); } catch { got.lost++; }
  }

  // The number was right, and codes come from there.
  comesIn({ from, rooms, here, lost }) {
    const n = rooms.size - here.length - lost, all = this.called(here);
    const says = [all && `Connected to ${all}.`, (n > 0 || !all) && `Connecting to ${!rooms.size ? "your computers" : n === 1 ? "one computer" : `${n} computers`}…`].filter(Boolean).join(" ");
    if ($("signin-in")) return set($("signin-in"), says);
    this.put(`Let in by ${from}`, el("p", { class: "muted", id: "signin-in", role: "status" }, says));
  }

  // It is in. Above its sessions stands once who let it in, and which computers are missing and what to do about that. on: somebody still waits for that.
  isIn({ from, here, had, lost }, end, bad, on, guest) {
    if (guest) {
      this.came = [b("You're in."), ` When ${guest.of} shares a session, it's here.`];
      announce(plain(this.came));
      return on ? this.app.go("#/") : this.draw();
    }
    const missing = end?.missing || [], n = missing.length + lost, at = this.called(here);
    const says = here.length ? [b("This phone is in,"), ` on ${at}.${at === from ? "" : ` ${from} let it in.`}`] : [b("This phone was in already,"), ` on ${this.called(had)}.`];
    const add = (first) => [` ${first}ap `, addButton(), ", then ", b("Show a number"), "."];
    const others = missing.length ? names([...missing, ...(lost ? [`${lost} more`] : [])]) : lost === 1 ? "One of your computers" : `${lost} of your computers`;
    if (n) says.push(` ${others} couldn't be reached.`, add(`Once ${n > 1 ? "they're" : "it's"} on, t`));
    else if (bad || end?.whole === false) says.push(` ${from} broke off before it was done, so some of your computers may be missing.`, add("To add them, t"));
    this.came = says.flat(Infinity);
    announce(plain(this.came));
    on ? this.app.go("#/") : this.draw();
  }

  // ---------- a computer that is in no account

  // Its code was scanned or pasted here. Whoever says yes puts the computer into their account, and then the code goes on like any other. why: "home" if somebody
  // says so in an iPhone's browser for the app on their Home Screen.
  asks(code, why = "scanned") {
    this.begins(why);
    const { who } = this.account, no = button("No", () => { this.forget(); this.app.clean(); this.app.route(); });
    this.put(who ? `Add this computer to ${this.name}'s account?` : "Add this computer to your account?",
      el("p", { class: "two-words" }, wordsOf(code.computer)), p("Add it only if you have just typed ", typed("/slash-rc cloud"), " on a computer of yours, and it shows the same two words under the code."),
      who ? button("Add it", () => this.adds(code), "primary") : this.ways(why, { first: () => this.keep(code) }), no,
      quiet(who && `You're signed in as ${this.person}. `, `Next, ${why === "home" ? "the app on your Home Screen" : "this phone"} shows a number, and you type it on the computer. You don't need the computer's browser for any of it.`),
      !who && this.promise());
  }

  async adds(code) {
    const { app, why } = this, still = this.begins(why);
    this.put("Adding it…", status("Asking the account service."));
    try { await this.account.addComputer(code); } catch (e) {
      if (!still()) return;
      if (e.code === "signin") this.keep(code);
      return this.sorry("Couldn't add this computer", e, [e.code === "many" && this.itsPage("Your account's page", "btn lg"), e.code !== "taken" && button("Try again", () => this.adds(code), "primary")]);
    }
    this.forget();
    app.clean();
    if (!still()) return;
    if (why !== "home") return app.pair(code, { patience: COMES_MS });
    this.put(`It's in ${this.name}'s account`,
      p("Now open ", typed("slash-rc"), " from your Home Screen. Tap ", addButton(), ", then ", b("Show a number"), ". Type that number on this computer."),
      quiet("Isn't it signed in there yet, or connected to anything? Then it shows a number as soon as you've signed in."), button("Done", () => app.route()));
  }

  // The code while somebody signs in, as the page is loaded anew on the way back. For no longer than codes live, and not once it is used.
  keep({ room, secret, computer }) {
    try { this.app.storage.setItem(SCANNED, JSON.stringify({ at: Date.now(), code: writeCode("", room, secret, computer) })); } catch { /* signing in says that this browser keeps nothing */ }
  }
  kept() {
    try {
      const { at, code } = JSON.parse(this.app.storage.getItem(SCANNED));
      if (at <= Date.now() && Date.now() - at < CODE_MS) return readCode(code);
    } catch { /* none, or not ours */ }
    this.forget();
    return null;
  }
  forget() {
    try { this.app.storage?.removeItem(SCANNED); } catch { /* private mode */ }
  }

  // ---------- letting in another phone

  // Which computers this phone could let another one in on. asked: whether all that are connected have said by now if it may.
  able() {
    const all = this.app.computers().filter((c) => !c.guest), live = all.filter((c) => c.link.live), known = (c) => this.app.known(c);
    return { yes: live.filter((c) => known(c)?.all), no: live.filter((c) => known(c) && !known(c).all), away: all.filter((c) => !c.link.live), asked: live.every(known) };
  }

  // "Add a phone": the number that the new one shows is typed here. error: what went wrong with the last one.
  addPhone(error = "") {
    const { who } = this.account, says = JSON.stringify(who);
    if (this.added) return; // it goes on, or says what came of it
    if (this.form?.who === says && !error) return this.form.draw();
    const head = el("h2", { class: "sr", id: "add-h", tabindex: "-1" }, "Add a phone"), why = el("p", { class: "error", id: "add-why", role: "alert", hidden: !error }, error);
    if (!who) {
      this.form = { who: says, draw() {} };
      return put(this.add, head, why, p("Sign in here first, and on the new phone as well. It then waits in your account, and shows a number."), this.ways("phone"), this.promise());
    }
    const go = el("button", { class: "btn primary lg", type: "submit" }, "Let it in"), can = el("p", { class: "muted" }), not = quiet();
    const field = el("input", { class: "field digits", id: "add-number", name: "number", inputmode: "numeric", autocomplete: "off", maxlength: "9", "aria-describedby": "add-says add-why" });
    const form = el("form", { novalidate: true, "aria-labelledby": "add-h" }, el("label", { class: "field-label", for: "add-number" }, "Number on the new phone"), field, why, go);
    form.addEventListener("submit", (e) => { e.preventDefault(); this.lets(field, why, go); });
    const draw = () => {
      const { yes, no, away, asked } = this.able();
      const text = yes.length ? ` It can then ${canDo(this.called(yes))}.` : asked ? "None of your computers that this phone may let another one in on is connected right now." : "Asking your computers…";
      go.disabled = !yes.length;
      renew(can, text, () => [yes.length > 0 && b("Only a phone of your own."), text]);
      set(not, [
        away.length && `${this.called(away)} ${away.length > 1 ? "aren't" : "isn't"} connected right now, so the new phone doesn't get in there.`,
        no.length && `This phone may let nobody in on ${this.called(no)}.`,
      ].filter(Boolean).join(" "));
      not.hidden = !not.textContent;
    };
    this.form = { who: says, draw };
    draw();
    put(this.add, head, el("p", { id: "add-says" }, "Open slash-rc on the new phone and sign in as ", b(this.name), `, with ${WAYS[who.by] || who.by}. Then type the number that it shows.`), form, can, not);
    field.focus();
  }

  // The number is typed. Each computer that this phone manages makes a code for the new one, which goes to it sealed.
  async lets(field, why, go) {
    if (this.added) return;
    const { app, account } = this, given = new Map(), refused = [];
    let phone = "", away = [], end = null, bad = null;
    this.added = "busy";
    why.hidden = true;
    go.setAttribute("aria-busy", "true");
    set(go, "Looking for that phone…");
    const give = async ({ name, signal }, more) => {
      const able = this.able();
      ({ away } = able);
      phone = brief(name, NAME);
      set(go, `Letting ${phone} in…`);
      more({ missing: away.map((c) => app.called(c)) });
      await Promise.all(able.yes.map(async (c) => {
        const there = app.known(c).phones.map((x) => x.id);
        try {
          const { code } = await c.decisive("POST", "/api/devices", { name });
          if (signal.aborted) return;
          given.set(c, there);
          more({ codes: [code] });
        } catch (e) {
          refused.push([c, reason(e)]);
          more({ missing: [app.called(c)] });
        }
      }));
    };
    try { end = await account.opener({ from: app.phone() }).letIn(field.value, give); } catch (e) { bad = e; }
    // It has the codes. Whether it came with them, only the computers know.
    const inside = await this.hasCome(given, bad ? ALMOST_MS : THERE_MS), not = [...given.keys()].filter((c) => !inside.includes(c)), here = !$("v-add").hidden;
    this.added = "";
    go.removeAttribute("aria-busy");
    set(go, "Let it in");
    if (!inside.length && (bad || !end)) {
      if (!here) return toast("That phone isn't in", reason(bad), { error: true });
      if (bad.code === "signin") return this.addPhone(reason(bad));
      why.textContent = reason(bad);
      why.hidden = false;
      return field.select();
    }
    const title = inside.length ? `${phone} is in` : `${phone} isn't in yet`;
    const says = [
      inside.length ? `It's on ${this.called(inside)} now. To undo that, tap it under Connections, and remove it.` : "It showed the right number, but it hasn't come to any of your computers.",
      not.length > 0 && inside.length > 0 && `It hasn't come to ${this.called(not)}. If it was in there before, that's why. Otherwise get a new number there, and type that.`,
      away.length > 0 && `${this.called(away)} ${away.length > 1 ? "weren't" : "wasn't"} connected. Once ${away.length > 1 ? "they are" : "it is"}, let the phone in there with a new number.`,
      ...refused.map(([c, e]) => `Not on ${this.called([c])}: ${e}`),
    ].filter(Boolean);
    if (!here) return toast(title, says.join(" "), { error: !inside.length });
    Object.assign(this, { form: null, added: "done" });
    const head = el("h2", { id: "add-h", tabindex: "-1" }, title);
    put(this.add, head, says.map((x, n) => (n ? quiet(x) : p(x))), button("Done", () => app.go("#/connections"), "primary"), button("Add another phone", () => { this.added = ""; this.addPhone(); }));
    head.focus();
    announce(says.join(" "));
  }

  // Which of these computers the phone that this one lets in has come to. given: who was there before, for each. Once it is somewhere, the rest is a matter of seconds,
  // or it was there already and has no use for another code.
  async hasCome(given, ms) {
    const inside = () => [...given].filter(([c, there]) => {
      const all = this.app.known(c)?.phones || [], me = all.find((x) => x.me)?.id;
      return me && all.some((x) => x.by?.id === me && !there.includes(x.id));
    }).map(([c]) => c);
    let all = inside();
    for (let ends = Date.now() + ms; all.length < given.size && Date.now() < ends; all = inside()) {
      if (all.length) ends = Math.min(ends, Date.now() + ALMOST_MS);
      await pause(LOOK_MS);
    }
    return all;
  }

  // ---------- where all of that is found in the app

  // What the sheet "Add a connection" says of phones and computers, beside what it says anyway.
  sheet() {
    const close = (go) => () => { $("another").close(); go(); };
    const folds = (n, title, ...what) => { const fold = el("details", { class: "help" }, el("summary", {}, title, " ", icon("chevron", "chev"))); n.before(fold); fold.append(...what); return fold; };
    const code = $("another-code"), paste = $("pair-more");
    folds(code, "Without signing in on it", code, $("another-warns")).before(p("Sign in on it, then type here the number that it shows."), button("Add a phone", close(() => this.app.go("#/phone"))));
    $("another-link").replaceWith(p("Is it in your account? Show a number here, and type it there."), button("Show a number", close(() => (this.account.who ? this.wants() : this.first()))),
      p("A new one: type ", typed("/slash-rc cloud"), " in a session there, and scan the code with this phone."));
    folds(paste, "I have a pairing link", paste);
  }

  // Nobody is signed in who wants to see a number.
  first() {
    this.begins("number");
    this.put("Sign in first", p("This phone shows a number then. Type it on the computer, and it's here too."), this.ways("number"), this.promise(), this.back());
  }

  // The account, below everything that is connected.
  mine() {
    const { who } = this.account;
    renew(this.home, JSON.stringify([who, this.account.handle]), () => [el("h3", { id: "mine-h", tabindex: "-1" }, "Your account"), who
      ? [el("div", { class: "group" }, el("ul", { role: "list" }, el("li", {}, el("button", { type: "button", onclick: () => this.people.go("") }, el("span", { class: "one" }, b("People"), " ", el("span", {}, this.account.handle ? `You're @${this.account.handle}. Share sessions with somebody, or watch theirs` : "Share sessions with somebody, or watch theirs")), icon("chevron", "chev"))))),
        p(`Signed in as ${this.person}.`), quiet("Signing out here unpairs nothing, and your computers stay in the account."),
        el("div", { class: "row" }, this.itsPage("Your account's page", "btn"), el("button", { class: "btn", type: "button", onclick: () => this.signOut() }, "Sign out"))]
      : [p("Signed in, this phone can let in another one by a number, and add a computer by its code."), this.ways("account"), this.promise()]]);
  }

  // ---------- what somebody has to see once

  // A computer has said which phones are paired with it. One that another phone has let in is said above the lists until somebody has looked, so that none comes in
  // unnoticed. What was there when this phone first asked is nothing new.
  heard(c) {
    const known = this.app.known(c);
    if (known?.all && c.link.live) {
      const met = c.link.saved?.met, me = known.phones.find((x) => x.me)?.id, others = known.phones.filter((x) => x.by && x.by.id !== me && !x.me);
      if (!met) c.link.note({ met: known.phones.map((x) => x.id) });
      else this.met = [...this.met.filter((x) => x.c !== c), ...others.filter((x) => !met.includes(x.id)).map((x) => ({ c, id: x.id, name: brief(x.name, NAME), by: brief(x.by.name || "", NAME), at: x.created }))];
    }
    this.draw();
  }

  // A computer has said who was let in there, or may do more there now: { kind, name, at }. Each is said once on this phone, also if it was done at the computer, and the
  // computer can say it again for a day. all: all of the last day, as a new connection begins. What was before this phone was there is nothing new.
  letIn(c, some, all = false) {
    const heard = Date.now(), before = c.letIns;
    if (all) c.letIns = [];
    const said = some.filter((x) => x?.at).map((x) => ({ ...x, name: x.kind === "guest" ? userOf(x.name, "somebody") : nameOf(x.name, 60) || "A phone" }));
    c.letIns.push(...said.filter((x) => !c.letIns.some((y) => came(y) === came(x))).map((x) => before.find((y) => came(y) === came(x)) || { ...x, heard }));
    if (all && !Array.isArray(c.link.saved?.lets)) this.looked(c, c.letIns);
    this.tell();
  }
  // This phone has just let that person in itself.
  saw(all, name) {
    for (const c of all) this.looked(c, c.letIns.filter((x) => x.kind === "guest" && x.name === name));
    this.tell();
  }
  // This browser keeps which ones were seen, for as long as they can come again.
  looked(c, some) {
    const had = Array.isArray(c.link.saved?.lets) ? c.link.saved.lets : [];
    c.link.note({ lets: [...new Set([...had, ...some.map(came)])].filter((x) => Date.now() - x.split(" ")[0] < KEPT_MS) });
  }
  // Those that nobody has seen here yet, and that are still let in. A phone that another one has let in is in `met`, with that one's name.
  unseen() {
    return this.app.computers().flatMap((c) => {
      const known = this.app.known(c), there = (x) => (x.kind === "guest" ? known?.guests?.some((y) => y.user === x.name) : known?.all && known.phones.some((y) => y.name === x.name && !y.by && !y.me));
      return c.letIns.filter((x) => !c.link.saved?.lets?.includes(came(x)) && there(x)).map((x) => ({ ...x, c, one: x }));
    });
  }

  // They have looked at it, or say that they know.
  sees(which) {
    for (const { c, id } of which) c.link.note({ met: [...(c.link.saved?.met || []), id] });
    this.met = this.met.filter((x) => !which.includes(x));
    this.tell();
  }

  // Says it. The same phone at several computers is said once.
  tell() {
    this.met = this.met.filter((x) => this.app.computers().includes(x.c));
    const same = new Map();
    for (const x of this.met) same.set(`${x.name}\0${x.by}`, [...(same.get(`${x.name}\0${x.by}`) || []), x]);
    const all = [...same.values()], line = (text, known, look) => el("div", { class: "why" }, el("p", {}, text), look && el("button", { class: "btn", type: "button", onclick: look }, "Look"), el("button", { class: "icon-btn", type: "button", "aria-label": "OK", onclick: known }, icon("cross")));
    const others = this.unseen(), known = ({ c, one }) => { this.looked(c, [one]); this.tell(); };
    const says = { guest: () => " was let in as a guest", own: () => " was let in as a phone of your own", phone: () => " was let in at the computer" };
    this.news.hidden = $("tabs").hidden || !(this.came || all.length || others.length);
    renew(this.news, JSON.stringify([this.came && plain(this.came), all.map((which) => which.map((x) => [x.id, x.c.place])), others.map((x) => [x.kind, x.name, x.at, x.c.place])]), () => [others.map((x) => line([b(brief(x.name, NAME)), `${(says[x.kind] || says.phone)()} ${dayAndTime(x.at)}, on ${this.called([x.c])}.`], () => known(x), () => { known(x); this.app.look(x.c, x.kind === "guest" ? { guest: x.name } : { phone: x.name }); })), this.came && line(this.came, () => { this.came = null; this.tell(); }), all.map((which) => {
      const [{ c, id, name, by, at }] = which;
      return line([b(name), ` was let in${by && ` by ${by}`} ${dayAndTime(at)}, on ${this.called(which.map((x) => x.c))}.`], () => this.sees(which), () => { this.sees(which); this.app.look(c, id); });
    })]);
  }
}

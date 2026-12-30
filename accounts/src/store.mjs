// Everything that is kept, and every way in which it changes.
//
// Each change is one batch, which D1 runs as one transaction: it happens as a whole or not at all. What it depends on, it looks up itself, in
// the same batch. So of two requests with the same claim, code or link only one finds it, whatever either has read before.
//
// D1 shows its queries to whoever runs it, without the values in them. So every value is bound, and none is ever part of a query's text.
import { randomId } from "../../web/encode.js";

export const MOST = { computers: 20, signins: 10, claims: 10 }; // for each person
export const DAYS = { web: 30, app: 180, unused: 365 }; // a browser's sign-in lasts that long, an app's as long as it is used within that; a computer and an account go after a year without use
export const DAY = 86400;
const SOON = 600; // seconds that a claim is good for

const WEB = "SELECT person FROM signins WHERE hash = :token AND what = 'web' AND since > :webs";
const IOS = "SELECT person FROM signins WHERE hash = :token AND what = 'ios' AND last > :apps";
const APP = "SELECT person FROM signins WHERE hash = :token AND what IN ('ios', 'app') AND last > :apps"; // the iPhone's or the web app
const PERSON = "SELECT id FROM people WHERE by = :by AND who = :who";

// A computer gets in with a claim: unless there are too many already, and it isn't one of them. One that is in somebody else's account stays there:
// only the computer itself, or that account's owner, takes it out.
const COMES_IN = (key, person, from) => `INSERT INTO computers (key, person, since, last) SELECT ${key}, ${person}, :day, :day FROM ${from}
  AND (SELECT count(*) FROM computers AS c WHERE c.person = ${person} AND c.key <> ${key}) < ${MOST.computers}
  ON CONFLICT (key) DO UPDATE SET last = excluded.last WHERE person = excluded.person
  RETURNING person`;

const ITS = "(SELECT count(*) FROM computers WHERE person = people.id) AS computers";

// The newest stay, first of all the one that has just been made.
const OLDEST_GO = (table, which, order, most) => `DELETE FROM ${table} WHERE ${which} AND hash NOT IN (SELECT hash FROM ${table} WHERE ${which} ORDER BY hash = :fresh DESC, ${order} LIMIT ${most})`;

export class Store {
  constructor(db, sec) {
    const day = Math.floor(sec / DAY);
    Object.assign(this, { db, sec, day, always: { sec, day, webs: day - DAYS.web, apps: day - DAYS.app } });
  }

  q(sql, values = {}) {
    const all = { ...this.always, ...values }, bound = [];
    const text = sql.replace(/:([a-z]+)/g, (_, name) => {
      if (all[name] === undefined) throw new Error(`no value for ${name}`);
      bound.push(all[name]);
      return "?";
    });
    return this.db.prepare(text).bind(...bound);
  }

  // Each statement with its values, all together or none. Gives the rows of each.
  async all(values, ...statements) {
    return (await this.db.batch(statements.filter(Boolean).map((sql) => this.q(sql, values)))).map((r) => r.results ?? []);
  }

  // ---------- signing in ----------

  // Somebody came back from GitHub. They get a sign-in for this browser, or a code that an app turns into one. The state they came with is noted
  // as used: a second time that is refused, and with it everything else here. ticket: see ticketFor in keys.mjs. what: ios or app, for a code.
  async signIn({ state, until, by, who, name, ticket, token = null, old = null, code = null, what = "", challenge = "" }) {
    const values = { state, until, by, who, name, id: randomId(), ticket, old, token, fresh: token, code, data: `${what} ${challenge}`, soon: this.sec + 60 };
    await this.all(values,
      "INSERT INTO once (hash, what, until) VALUES (:state, 'state', :until)",
      "INSERT INTO people (id, by, who, name, ticket, since, last) VALUES (:id, :by, :who, :name, :ticket, :day, :day) ON CONFLICT (by, who) DO UPDATE SET name = excluded.name, last = excluded.last",
      token && old && "DELETE FROM signins WHERE hash = :old AND what = 'web'",
      token && `INSERT INTO signins (hash, person, what, since, last) VALUES (:token, (${PERSON}), 'web', :day, :day)`,
      token && OLDEST_GO("signins", `person = (${PERSON})`, "last DESC, since DESC", MOST.signins),
      code && `INSERT INTO once (hash, what, person, data, until) VALUES (:code, 'code', (${PERSON}), :data, :soon)`);
  }

  // An app's code becomes its sign-in, if the app is the one that it was made for. It's used up either way.
  async appSignIn({ code, challenge, token }) {
    const mine = "person = (SELECT person FROM signins WHERE hash = :token)";
    const [, , , who] = await this.all({ code, challenge, token, fresh: token },
      "INSERT INTO signins (hash, person, what, since, last) SELECT :token, person, substr(data, 1, 3), :day, :day FROM once WHERE hash = :code AND what = 'code' AND substr(data, 5) = :challenge AND until > :sec",
      OLDEST_GO("signins", mine, "last DESC, since DESC", MOST.signins),
      "UPDATE people SET last = :day WHERE id = (SELECT person FROM signins WHERE hash = :token)",
      `SELECT name, by, ${ITS} FROM people WHERE id = (SELECT person FROM signins WHERE hash = :token)`,
      "DELETE FROM once WHERE hash = :code AND what = 'code'");
    return who[0] || null;
  }

  // Who this is, by a sign-in that is still good, and how many computers they have.
  async who(token, what) {
    const [[me]] = await this.all({ token }, `SELECT people.*, signins.last AS seen, ${ITS} FROM people, signins WHERE signins.hash = :token AND people.id = signins.person AND people.id = (${what === "web" ? WEB : APP})`);
    return me || null;
  }

  // They are here today. Only once a day is there anything to write down.
  seen(token) {
    return this.all({ token }, "UPDATE signins SET last = :day WHERE hash = :token AND last < :day",
      "UPDATE people SET last = :day WHERE id = (SELECT person FROM signins WHERE hash = :token) AND last < :day");
  }

  async account(token) {
    const [[me], computers, signins] = await this.all({ token }, `SELECT * FROM people WHERE id = (${WEB})`,
      `SELECT key, since, last FROM computers WHERE person = (${WEB}) ORDER BY since DESC, key`,
      `SELECT what, since, last, hash = :token AS here FROM signins WHERE person = (${WEB}) AND ((what = 'web' AND since > :webs) OR (what <> 'web' AND last > :apps)) ORDER BY here DESC, last DESC, since DESC, hash`);
    return me ? { ...me, computers, signins } : null;
  }

  // Signing out also ends what was begun with that sign-in: a claim that somebody else holds would be good for ten more minutes.
  async signOut(token, what) {
    if (what === "web") return this.all({ token }, "DELETE FROM signins WHERE hash = :token AND what = 'web'");
    const [, gone] = await this.all({ token }, `DELETE FROM once WHERE what IN ('claim', 'code') AND person = (${APP})`,
      "DELETE FROM signins WHERE hash = :token AND what <> 'web' AND last > :apps RETURNING what");
    return gone.length > 0;
  }

  signOutOthers(token) {
    return this.all({ token }, `DELETE FROM once WHERE what IN ('claim', 'code') AND person = (${WEB})`, `DELETE FROM signins WHERE hash <> :token AND person = (${WEB})`);
  }

  // Everything that belongs to somebody hangs on this one row, and goes with it (ON DELETE CASCADE). The web app can't ask for this, so its sign-in is no
  // good for it.
  async forget(token, what) {
    const [gone] = await this.all({ token }, `DELETE FROM people WHERE id = (${what === "web" ? WEB : IOS}) RETURNING by`);
    return gone[0] || null;
  }

  // ---------- computers ----------

  async claim(token, claim) {
    const mine = `what = 'claim' AND person = (${APP})`;
    const [made] = await this.all({ token, claim, fresh: claim, until: this.sec + SOON },
      `INSERT INTO once (hash, what, person, until) SELECT :claim, 'claim', s.person, :until FROM (${APP}) AS s WHERE true RETURNING person`,
      OLDEST_GO("once", mine, "until DESC", MOST.claims));
    return made.length ? this.sec + SOON : null;
  }

  // With a claim, from the app: "in", "full", "taken" if the computer is in somebody else's account, or "none" if there is no such claim (any
  // more). It's used up only if the computer got in.
  async addByClaim(claim, key) {
    const good = "hash = :claim AND what = 'claim' AND until > :sec", got = `person = (SELECT person FROM computers WHERE key = :key)`;
    const [there, added, , [person]] = await this.all({ claim, key }, `SELECT person FROM once WHERE ${good}`,
      COMES_IN(":key", "once.person", `once WHERE ${good}`),
      `DELETE FROM once WHERE ${good} AND ${got}`,
      "SELECT ticket, until, name, by FROM people WHERE id = (SELECT person FROM computers WHERE key = :key)");
    return added.length ? { person } : { no: !there.length ? "none" : person ? "taken" : "full" };
  }

  // A computer's link is sealed (linkFor in keys.mjs), and nothing is written for it until somebody who is signed in says yes or no to it. Then it is
  // noted as used until its time is over, with whose the computer became. A link adds only a computer that is in no account: one that is in
  // somebody's stays there, whoever else saw the link.

  // Whether the link has been used, whose the computer is, and who is looking, if they are signed in.
  async link(ask, key, token) {
    const [used, [whose], [me]] = await this.all({ ask, key, token: token || "" }, "SELECT 1 FROM once WHERE hash = :ask AND what = 'ask'",
      "SELECT person FROM computers WHERE key = :key",
      "SELECT people.id, people.by, people.name FROM signins, people WHERE hash = :token AND what = 'web' AND signins.since > :webs AND people.id = person");
    return { used: used.length > 0, whose: whose?.person ?? null, me: me || null };
  }

  // A yes: "in", "taken" if it is in somebody else's account, "used" if the link was used before, "full", or "signin" if this browser's sign-in has
  // ended meanwhile.
  async addByAsk({ ask, key, until }, token) {
    const [[me], used, , , [whose]] = await this.all({ ask, key, until, token }, WEB, "SELECT 1 FROM once WHERE hash = :ask",
      `INSERT INTO computers (key, person, since, last) SELECT :key, s.person, :day, :day FROM (${WEB}) AS s
        WHERE NOT EXISTS (SELECT 1 FROM once WHERE hash = :ask) AND (SELECT count(*) FROM computers AS c WHERE c.person = s.person) < ${MOST.computers}
        ON CONFLICT (key) DO NOTHING`,
      `INSERT INTO once (hash, what, person, until) SELECT :ask, 'ask', person, :until FROM computers WHERE key = :key AND person = (${WEB}) ON CONFLICT (hash) DO NOTHING`,
      "SELECT person FROM computers WHERE key = :key");
    if (!me) return "signin";
    return whose?.person === me.person ? "in" : whose ? "taken" : used.length ? "used" : "full";
  }

  // A no: "out" if that link can't add the computer any more, "in" if it's in this person's account, "taken" if it's in somebody else's, or "signin".
  async dontAdd({ ask, key, until }, token) {
    const [[me], , [whose]] = await this.all({ ask, key, until, token }, WEB,
      `INSERT INTO once (hash, what, until) SELECT :ask, 'ask', :until FROM (${WEB}) AS s WHERE true ON CONFLICT (hash) DO NOTHING`,
      "SELECT person FROM computers WHERE key = :key");
    if (!me) return "signin";
    return !whose ? "out" : whose.person === me.person ? "in" : "taken";
  }

  // Whether somebody has said yes or no to this link.
  async asked(ask) {
    const [used] = await this.all({ ask }, "SELECT 1 FROM once WHERE hash = :ask AND what = 'ask'");
    return used.length > 0;
  }

  // The computer itself, which leaves its account. Whether it was in one.
  async leave(key) {
    const [gone] = await this.all({ key }, "DELETE FROM computers WHERE key = :key RETURNING key");
    return gone.length > 0;
  }

  removeComputer(key, token) {
    return this.all({ key, token }, `DELETE FROM computers WHERE key = :key AND person = (${WEB})`);
  }

  // Whose computer this is, as far as a pass needs it, and the name of the account, which the computer shows.
  async computer(key) {
    const [[row]] = await this.all({ key }, "SELECT ticket, until, name, by, min(computers.last, people.last) AS last FROM computers, people WHERE key = :key AND people.id = person");
    return row || null;
  }

  usedComputer(key) {
    return this.all({ key }, "UPDATE computers SET last = :day WHERE key = :key AND last < :day", "UPDATE people SET last = :day WHERE id = (SELECT person FROM computers WHERE key = :key) AND last < :day");
  }

  // ---------- every ten minutes ----------

  // What was good once and has run out goes. The first time in a day also what nobody has used for long: that goes through every row.
  tidy() {
    const once = "DELETE FROM once WHERE until <= :sec";
    if (this.sec % DAY >= 600) return this.all({}, once);
    return this.all({ year: this.day - DAYS.unused }, once,
      "DELETE FROM signins WHERE (what = 'web' AND since <= :webs) OR last <= :apps",
      "DELETE FROM computers WHERE last <= :year",
      "DELETE FROM people WHERE last <= :year AND (until IS NULL OR until < :day)");
  }
}

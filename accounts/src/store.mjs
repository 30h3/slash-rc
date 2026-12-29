// Everything that is kept, and every way in which it changes.
//
// Each change is one batch, which D1 runs as one transaction: it happens as a whole or not at all. What it depends on, it looks up itself, in
// the same batch. So of two requests with the same claim, code or link only one finds it, whatever either has read before.
//
// D1 shows its queries to whoever runs it, without the values in them. So every value is bound, and none is ever part of a query's text.
import { randomId } from "../../web/encode.js";

export const MOST = { computers: 20, signins: 10, claims: 10 }; // for each person
export const DAYS = { web: 30, ios: 180, unused: 365 }; // a browser's sign-in lasts that long, the app's as long as it is used within that; a computer and an account go after a year without use
export const DAY = 86400;

const WEB = "SELECT person FROM signins WHERE hash = :token AND what = 'web' AND since > :webs";
const IOS = "SELECT person FROM signins WHERE hash = :token AND what = 'ios' AND last > :apps";
const PERSON = "SELECT id FROM people WHERE by = :by AND who = :who";

// A computer gets in: unless there are too many already, and it isn't one of them. One that was in somebody else's account leaves that.
const COMES_IN = (key, person, from) => `INSERT INTO computers (key, person, since, last) SELECT ${key}, ${person}, :day, :day FROM ${from}
  AND (SELECT count(*) FROM computers AS c WHERE c.person = ${person} AND c.key <> ${key}) < ${MOST.computers}
  ON CONFLICT (key) DO UPDATE SET since = iif(person = excluded.person, since, excluded.since), person = excluded.person, last = excluded.last
  RETURNING person`;

// The newest stay, first of all the one that has just been made.
const OLDEST_GO = (table, which, order, most) => `DELETE FROM ${table} WHERE ${which} AND hash NOT IN (SELECT hash FROM ${table} WHERE ${which} ORDER BY hash = :fresh DESC, ${order} LIMIT ${most})`;

const ticket = () => {
  const n = crypto.getRandomValues(new Uint8Array(16)).reduce((all, byte) => all * 256n + BigInt(byte), 0n) % 10n ** 20n;
  return String(n).padStart(20, "0").match(/.{4}/g).join("-");
};

export class Store {
  constructor(db, sec) {
    const day = Math.floor(sec / DAY);
    Object.assign(this, { db, sec, day, always: { sec, day, webs: day - DAYS.web, apps: day - DAYS.ios } });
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

  // Somebody came back from GitHub. They get a sign-in for this browser, or a code that the app turns into one. The state they came with is noted
  // as used: a second time that is refused, and with it everything else here.
  async signIn({ state, until, by, who, name, token = null, old = null, code = null, challenge = null }) {
    const values = { state, until, by, who, name, id: randomId(), ticket: ticket(), old, token, fresh: token, code, challenge, soon: this.sec + 60 };
    await this.all(values,
      "INSERT INTO once (hash, what, until) VALUES (:state, 'state', :until)",
      "INSERT INTO people (id, by, who, name, ticket, since, last) VALUES (:id, :by, :who, :name, :ticket, :day, :day) ON CONFLICT (by, who) DO UPDATE SET name = excluded.name, last = excluded.last",
      token && old && "DELETE FROM signins WHERE hash = :old AND what = 'web'",
      token && `INSERT INTO signins (hash, person, what, since, last) VALUES (:token, (${PERSON}), 'web', :day, :day)`,
      token && OLDEST_GO("signins", `person = (${PERSON})`, "last DESC, since DESC", MOST.signins),
      code && `INSERT INTO once (hash, what, person, data, until) VALUES (:code, 'code', (${PERSON}), :challenge, :soon)`);
  }

  // The app's code becomes its sign-in, if the app is the one that it was made for. It's used up either way.
  async appSignIn({ code, challenge, token }) {
    const mine = "person = (SELECT person FROM signins WHERE hash = :token)";
    const [, , , who] = await this.all({ code, challenge, token, fresh: token },
      "INSERT INTO signins (hash, person, what, since, last) SELECT :token, person, 'ios', :day, :day FROM once WHERE hash = :code AND what = 'code' AND data = :challenge AND until > :sec",
      OLDEST_GO("signins", mine, "last DESC, since DESC", MOST.signins),
      "UPDATE people SET last = :day WHERE id = (SELECT person FROM signins WHERE hash = :token)",
      "SELECT name, by FROM people WHERE id = (SELECT person FROM signins WHERE hash = :token)",
      "DELETE FROM once WHERE hash = :code AND what = 'code'");
    return who[0] || null;
  }

  // Who this is, by a sign-in that is still good.
  async who(token, what) {
    const [[me]] = await this.all({ token }, `SELECT people.*, signins.last AS seen FROM people, signins WHERE signins.hash = :token AND people.id = signins.person AND people.id = (${what === "web" ? WEB : IOS})`);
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
      `SELECT what, since, last, hash = :token AS here FROM signins WHERE person = (${WEB}) AND ((what = 'web' AND since > :webs) OR (what = 'ios' AND last > :apps)) ORDER BY here DESC, last DESC, since DESC, hash`);
    return me ? { ...me, computers, signins } : null;
  }

  // Signing out also ends what was begun with that sign-in: a claim that somebody else holds would be good for ten more minutes.
  async signOut(token, what) {
    if (what === "web") return this.all({ token }, "DELETE FROM signins WHERE hash = :token AND what = 'web'");
    const [, gone] = await this.all({ token }, `DELETE FROM once WHERE what IN ('claim', 'code') AND person = (${IOS})`,
      "DELETE FROM signins WHERE hash = :token AND what = 'ios' AND last > :apps RETURNING what");
    return gone.length > 0;
  }

  signOutOthers(token) {
    return this.all({ token }, `DELETE FROM once WHERE what IN ('claim', 'code') AND person = (${WEB})`, `DELETE FROM signins WHERE hash <> :token AND person = (${WEB})`);
  }

  // Everything that belongs to somebody hangs on this one row, and goes with it (ON DELETE CASCADE).
  async forget(token, what) {
    const [gone] = await this.all({ token }, `DELETE FROM people WHERE id = (${what === "web" ? WEB : IOS}) RETURNING by`);
    return gone[0] || null;
  }

  // ---------- computers ----------

  async claim(token, claim) {
    const mine = `what = 'claim' AND person = (${IOS})`;
    const [made] = await this.all({ token, claim, fresh: claim, until: this.sec + 600 },
      "INSERT INTO once (hash, what, person, until) SELECT :claim, 'claim', person, :until FROM signins WHERE hash = :token AND what = 'ios' AND last > :apps RETURNING person",
      OLDEST_GO("once", mine, "until DESC", MOST.claims));
    return made.length ? this.sec + 600 : null;
  }

  async ask(ask, key) {
    await this.all({ ask, key, until: this.sec + 600 }, "INSERT INTO once (hash, what, data, until) VALUES (:ask, 'ask', :key, :until)");
    return this.sec + 600;
  }

  async asked(ask) {
    const [[row]] = await this.all({ ask }, "SELECT data AS key, person FROM once WHERE hash = :ask AND what = 'ask' AND until > :sec");
    return row || null;
  }

  dontAdd(ask) {
    return this.all({ ask }, "DELETE FROM once WHERE hash = :ask AND what = 'ask' AND person IS NULL");
  }

  // With a claim, from the app: "in", "full", or "none" if there is no such claim (any more). It's used up only if the computer got in.
  async addByClaim(claim, key) {
    const good = "hash = :claim AND what = 'claim' AND until > :sec", got = `person = (SELECT person FROM computers WHERE key = :key)`;
    const [there, added, , , [person]] = await this.all({ claim, key }, `SELECT person FROM once WHERE ${good}`,
      COMES_IN(":key", "once.person", `once WHERE ${good}`),
      `DELETE FROM once WHERE what = 'ask' AND data = :key AND person IS NULL AND EXISTS (SELECT 1 FROM once WHERE ${good} AND ${got})`,
      `DELETE FROM once WHERE ${good} AND ${got}`,
      "SELECT ticket, until FROM people WHERE id = (SELECT person FROM computers WHERE key = :key)");
    return added.length ? { person } : { no: there.length ? "full" : "none" };
  }

  // With a link that the computer asked for, and a yes in a browser. The link stays noted until its time is over, with whose it became: so its
  // page can say that it worked when somebody opens it again. Others that this computer asked for end now.
  async addByAsk(ask, token) {
    const good = "hash = :ask AND what = 'ask' AND until > :sec AND person IS NULL";
    const [there, added] = await this.all({ ask, token }, `SELECT data FROM once WHERE ${good}`,
      COMES_IN("a.data", "s.person", `(SELECT data FROM once WHERE ${good}) AS a, (${WEB}) AS s WHERE true`),
      `UPDATE once SET person = (${WEB}) WHERE ${good} AND (SELECT person FROM computers WHERE key = once.data) = (${WEB})`,
      "DELETE FROM once WHERE what = 'ask' AND person IS NULL AND data = (SELECT data FROM once WHERE hash = :ask AND person IS NOT NULL)");
    return added.length ? "in" : there.length ? "full" : "none";
  }

  removeComputer(key, token) {
    return this.all({ key, token }, `DELETE FROM computers WHERE key = :key AND person = (${WEB})`);
  }

  // Whose computer this is, as far as a pass needs it.
  async computer(key) {
    const [[row]] = await this.all({ key }, "SELECT ticket, until, min(computers.last, people.last) AS last FROM computers, people WHERE key = :key AND people.id = person");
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

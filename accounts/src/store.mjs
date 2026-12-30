// Everything that is kept, and every way in which it changes.
//
// Each change is one batch, which D1 runs as one transaction: it happens as a whole or not at all. What it depends on, it looks up itself, in
// the same batch. So of two requests with the same claim, code or link only one finds it, whatever either has read before.
//
// D1 shows its queries to whoever runs it, without the values in them. So every value is bound, and none is ever part of a query's text.
import { randomId } from "../../web/encode.js";

export const MOST = { computers: 20, signins: 10, claims: 10, doors: 3, visits: 3, says: 8 }; // for each person; and for a door, and for each side of a visit. The two ends allow no more either: web/door.js
export const DAYS = { web: 30, app: 180, unused: 365 }; // a browser's sign-in lasts that long, an app's as long as it is used within that; a computer and an account go after a year without use
export const DAY = 86400;
const SOON = 600; // seconds that a claim and a door are good for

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
const THEIRS = "SELECT id, ticket, until, name, by, min(computers.last, people.last) AS last FROM computers, people WHERE key = :key AND people.id = person";

// The newest stay, first of all the one that has just been made.
const OLDEST_GO = (table, which, order, most) => `DELETE FROM ${table} WHERE ${which} AND hash NOT IN (SELECT hash FROM ${table} WHERE ${which} ORDER BY hash = :fresh DESC, ${order} LIMIT ${most})`;

// At the door. Who asks: a phone by its sign-in, or a computer by its key. Its own row, and whose account that is.
const WHOSE = ({ token }) => (token ? APP : "SELECT person FROM computers WHERE key = :key");
const ME = ({ token }) => (token ? `${APP.replace("person", "person, last")}` : "SELECT person, last FROM computers WHERE key = :key");
const OPEN = "id = :door AND until > :sec AND gone = 0", MINE = `${OPEN} AND signin = :token`;
// A door of the same account. Nobody comes to their own.
const THEIRS_TOO = (who) => `(SELECT person FROM signins WHERE hash = doors.signin) = (${WHOSE(who)})${who.token ? " AND signin <> :token" : ""}`;
// Where a visit stands in a door's row. What one side says there counts once and in its order, whatever is sent twice or too early.
const at = (visit) => `$."${visit}"`;
const SAYS = (side, where) => `UPDATE doors SET news = news + 1, visits = json_insert(visits, :at || '.${side}[#]', :text) WHERE ${where} AND json_array_length(visits, :at || '.${side}') = :n`;

export class Store {
  constructor(db, sec) {
    this.db = db;
    this.at(sec);
  }

  // What time it is.
  at(sec) {
    const day = Math.floor(sec / DAY);
    Object.assign(this, { sec, day, always: { sec, day, webs: day - DAYS.web, apps: day - DAYS.app } });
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

  // Each statement with its values, all together or none. Gives the rows of each. One that has values of its own comes with them: [sql, values].
  async all(values, ...statements) {
    const each = statements.filter(Boolean).map((one) => (Array.isArray(one) ? this.q(one[0], { ...values, ...one[1] }) : this.q(one, values)));
    return (await this.db.batch(each)).map((r) => r.results ?? []);
  }

  // ---------- signing in ----------

  // Somebody came back from GitHub or Apple. They get a sign-in for this browser, or a code that an app turns into one. The state they came with is noted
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

  // An app's code becomes its sign-in, if the app is the one that it was made for. It's used up either way. old: a sign-in that the app had before, whoever's
  // it was. The new one takes its place.
  async appSignIn({ code, challenge, token, old = null }) {
    const mine = "person = (SELECT person FROM signins WHERE hash = :token)";
    const [who] = (await this.all({ code, challenge, token, old, fresh: token },
      "INSERT INTO signins (hash, person, what, since, last) SELECT :token, person, substr(data, 1, 3), :day, :day FROM once WHERE hash = :code AND what = 'code' AND substr(data, 5) = :challenge AND until > :sec",
      old && "DELETE FROM signins WHERE hash = :old AND what <> 'web' AND EXISTS (SELECT 1 FROM signins WHERE hash = :token)",
      OLDEST_GO("signins", mine, "last DESC, since DESC", MOST.signins),
      "UPDATE people SET last = :day WHERE id = (SELECT person FROM signins WHERE hash = :token)",
      `SELECT name, by, ${ITS} FROM people WHERE id = (SELECT person FROM signins WHERE hash = :token)`,
      "DELETE FROM once WHERE hash = :code AND what = 'code'")).slice(-2);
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

  // claim: the fingerprint of one. Either this service made it, for the iPhone app to bring to a computer, or a computer did, and a phone read it in that one's
  // code: then `begins` is how that computer's key does, and no other computer can use it. Whoever says a claim first has it, and may say it again. Gives
  // { until }, or { no }: "signin", "taken", or "full" if there is no room for that computer. The claim is there all the same then, for when there is.
  async claim(token, claim, begins = null) {
    const [[me], , , , [it]] = await this.all({ token, claim, begins, fresh: claim, until: this.sec + SOON },
      `SELECT id, (SELECT count(*) FROM computers WHERE person = people.id AND substr(key, 1, 8) <> :begins) AS others FROM people WHERE id = (${APP})`,
      "DELETE FROM once WHERE hash = :claim AND until <= :sec",
      `INSERT INTO once (hash, what, person, data, until) SELECT :claim, 'claim', s.person, :begins, :until FROM (${APP}) AS s WHERE true ON CONFLICT (hash) DO NOTHING`,
      OLDEST_GO("once", `what = 'claim' AND person = (${APP})`, "until DESC", MOST.claims),
      "SELECT person, until FROM once WHERE hash = :claim");
    if (!me) return { no: "signin" };
    if (it?.person !== me.id) return { no: "taken" };
    return me.others >= MOST.computers ? { no: "full" } : { until: it.until };
  }

  // A computer comes with a claim: { person }, as computer() gives it, if it is in an account now. That may also be because somebody said yes to its link (ask)
  // meanwhile. Otherwise { no }: "none" if there is no such claim (any more), "used" if there is none and somebody said no to the link, "full", or "taken" if an
  // app brought the claim and the computer is in somebody else's account. Only a computer that got in uses a claim up. It stays noted as used until its time
  // is over, so that a second phone hears that, and a computer that is removed doesn't come back with it.
  async addByClaim({ claim, key, ask = "" }) {
    const good = "hash = :claim AND what = 'claim' AND until > :sec AND (data IS NULL OR data = substr(:key, 1, 8))";
    const [[there], said, , , [person]] = await this.all({ claim, key, ask }, `SELECT person, data FROM once WHERE ${good}`,
      "SELECT 1 FROM once WHERE hash = :ask AND what = 'ask'",
      COMES_IN(":key", "once.person", `once WHERE ${good}`),
      `UPDATE once SET what = 'used' WHERE ${good} AND person = (SELECT person FROM computers WHERE key = :key)`,
      THEIRS);
    if (!person) return { no: there ? "full" : said.length ? "used" : "none" };
    return there && !there.data && there.person !== person.id ? { no: "taken" } : { person };
  }

  // A computer's link is sealed (linkFor in keys.mjs), and nothing is written for it until somebody who is signed in says yes or no to it. Then it is
  // noted as used until its time is over, with whose the computer became. A link adds only a computer that is in no account: one that is in
  // somebody's stays there, whoever else saw the link.

  // Whether the link has been used, whose the computer is, and who is looking, if they are signed in.
  async link(ask, key, token) {
    const [used, [whose], [me]] = await this.all({ ask, key, token: token || "" }, "SELECT 1 FROM once WHERE hash = :ask AND what = 'ask'",
      "SELECT person FROM computers WHERE key = :key",
      `SELECT people.id, people.by, people.name, ${ITS} FROM signins, people WHERE hash = :token AND what = 'web' AND signins.since > :webs AND people.id = signins.person`);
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
    const [[row]] = await this.all({ key }, THEIRS);
    return row || null;
  }

  usedComputer(key) {
    return this.all({ key }, "UPDATE computers SET last = :day WHERE key = :key AND last < :day", "UPDATE people SET last = :day WHERE id = (SELECT person FROM computers WHERE key = :key) AND last < :day");
  }

  // ---------- at the door ----------

  // A phone waits at its account's door, and a device that is in already comes to it: `who` is { token }, another phone, or { key }, a computer. What each of
  // these says and gets, it looks up by itself whether it may.

  // Whoever asks, if they are still signed in, or in an account: { person, last }.
  async member(who) {
    const [[me]] = await this.all(who, ME(who));
    return me || null;
  }

  // Of an account's doors the newest stay. A phone that says the same twice stands at the same one. Whether it stands there now.
  async stand(token, door) {
    const [, , , mine] = await this.all({ token, door, fresh: door, until: this.sec + SOON },
      "DELETE FROM doors WHERE signin = :token AND id <> :door",
      `INSERT INTO doors (id, signin, until) SELECT :door, :token, :until FROM (${APP}) AS s WHERE true ON CONFLICT (id) DO NOTHING`,
      `DELETE FROM doors WHERE id IN (SELECT doors.id FROM signins CROSS JOIN doors ON signin = hash WHERE person = (${APP}) AND gone = 0 ORDER BY doors.id = :fresh DESC, until DESC LIMIT -1 OFFSET ${MOST.doors})`,
      `SELECT 1 FROM doors WHERE ${MINE}`);
    return mine.length > 0;
  }

  // Whether anything has changed at these doors: { door: news }, as they were. This is what somebody who waits asks again and again, so it reads one row for
  // each door and nothing else. Of a phone's sign-in it needs no more either, because its door goes with that.
  async changed(doors) {
    const all = Object.entries(doors), rows = await this.all({}, ...all.map(([door]) => ["SELECT news FROM doors WHERE id = :door AND until > :sec", { door }]));
    return all.some(([, news], i) => rows[i][0]?.news !== news);
  }

  // What the phone says at its door, and what is new for it. say: [visit, n, text]. have: [visit, n], how much it has of each visit that it knows. door: where
  // it stands now. at: see changed().
  async atDoor({ token, door, say, have }) {
    const [[me], [row]] = (await this.all({ token, door }, ...say.map(([visit, n, text]) => [SAYS("door", MINE), { at: at(visit), n, text }]),
      ME({ token }), "SELECT id, news, visits FROM doors WHERE signin = :token AND until > :sec AND gone = 0")).slice(-2);
    const known = new Map(have), said = Object.entries(JSON.parse(row?.visits ?? "{}")).flatMap(([visit, one]) => one.visit.slice(known.get(visit) ?? 0).map((text) => [visit, text]));
    return { me, door: row?.id, at: row && { [row.id]: row.news }, said };
  }

  // What the phone says last stays for one more minute, for the device that it is for. Nobody else comes to that door any more.
  leaveDoor(token, door, say) {
    const mine = "id = :door AND signin = :token";
    if (!say.length) return this.all({ token, door }, `DELETE FROM doors WHERE ${mine}`);
    return this.all({ token, door, soon: this.sec + 60 }, ...say.map(([visit, n, text]) => [SAYS("door", MINE), { at: at(visit), n, text }]), `UPDATE doors SET gone = 1, news = news + 1, until = min(until, :soon) WHERE ${mine}`);
  }

  // The doors of the account, but not one's own, the newest first.
  async doors(who) {
    const [doors] = await this.all(who, `SELECT doors.id FROM signins CROSS JOIN doors ON signin = hash WHERE person = (${WHOSE(who)}) AND until > :sec AND gone = 0${who.token ? " AND hash <> :token" : ""} ORDER BY until DESC, doors.id LIMIT ${MOST.doors}`);
    return doors.map((one) => one.id);
  }

  // What a device says on its visits, and what is new for it there. say: [door, visit, n, text]. What it says first makes the visit, if there is such a door
  // in its account and not too many have been there. have: [door, visit, n]. full: the visits that aren't there, though their door is. gone: those whose door
  // isn't, or whose phone has left and has nothing more to say.
  async onVisits({ who, say, have }) {
    const by = who.token ?? who.key, ids = [...new Set(have.map(([door]) => door))], theirs = THEIRS_TOO(who);
    const [[me], ...rows] = (await this.all({ ...who, by },
      ...say.map(([door, visit, n, text]) => [n === 0
        ? `UPDATE doors SET news = news + 1, visits = json_insert(visits, :at, json_object('by', :by, 'visit', json_array(:text), 'door', json_array())) WHERE ${OPEN} AND json_type(visits, :at) IS NULL AND (SELECT count(*) FROM json_each(visits)) < ${MOST.visits} AND ${theirs}`
        : SAYS("visit", `${OPEN} AND json_extract(visits, :at || '.by') = :by AND ${theirs}`), { door, at: at(visit), n, text }]),
      ME(who),
      ...ids.map((door) => [`SELECT id, news, gone, visits FROM doors WHERE id = :door AND until > :sec AND ${theirs}`, { door }]))).slice(say.length);
    const all = new Map(rows.flat().map((row) => [row.id, { ...row, visits: JSON.parse(row.visits) }])), got = { said: [], gone: [], full: [] };
    for (const [door, visit, n] of have) {
      const there = all.get(door), mine = there?.visits[visit], news = mine?.by === by ? mine.door.slice(n) : [];
      got.said.push(...news.map((text) => [visit, text]));
      if (!there || (there.gone && !news.length)) got.gone.push(visit); else if (mine?.by !== by) got.full.push(visit);
    }
    return { me, at: Object.fromEntries(rows.flat().map((row) => [row.id, row.news])), ...got };
  }

  // ---------- every ten minutes ----------

  // What was good once and has run out goes. The first time in a day also what nobody has used for long: that goes through every row.
  tidy() {
    const once = "DELETE FROM once WHERE until <= :sec", doors = "DELETE FROM doors WHERE until <= :sec";
    if (this.sec % DAY >= 600) return this.all({}, once, doors);
    return this.all({ year: this.day - DAYS.unused }, once, doors,
      "DELETE FROM signins WHERE (what = 'web' AND since <= :webs) OR last <= :apps",
      "DELETE FROM computers WHERE last <= :year",
      "DELETE FROM people WHERE last <= :year AND (until IS NULL OR until < :day)");
  }
}

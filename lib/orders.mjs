// Orders from a phone to a session: to use another model, or to run one of its commands.
//
// Nothing that a phone writes becomes a command. It names one: a model from the list here, or a command that the session itself has reported, without anything
// behind the name. Which of Claude Code's own commands are among them is on a list here as well: most of the others open a dialog at the computer and wait there
// for somebody. An order is carried out once, however often it arrives, by whatever part of slash-rc is inside the tool (hooks/mod.mjs for Claude Code), and it
// runs out if that doesn't take it soon. The phones that manage hear what became of it.
import { Cleared } from "./cleared.mjs";
import { clearly } from "./guests.mjs";

export const MODELS = ["default", "fable", "opus", "sonnet", "haiku", "best", "opusplan", "fable[1m]", "opus[1m]", "sonnet[1m]"];
const BUILT_IN = new Map([ // tried with Claude Code 2.1.358. With words: it ends or empties something, so an app asks first
  ["compact", ""], ["context", ""], ["init", ""], ["code-review", ""], ["security-review", ""], ["simplify", ""],
  ["clear", "This empties the conversation, and you go on in a new one. Guests don't see that until you share it with them."],
  ["exit", "This ends Claude Code on your computer. You can't start it again from here."],
]);
const NAME = /^[^\s\p{C}]{1,100}$/u, OURS = /slash-rc/i, THEIRS = /^cc-plugin-/; // plugins that Claude Code brings along: a radio, a panel at the computer
const MOST = 300; // commands in the list
const TAKEN_MS = 15e3; // how long an order waits for the session to take it
const KEEP_MS = 10 * 60e3; // … and stays there after it has come to its end, for a phone that was away
const MOST_TEXT = 20000; // characters of what a command showed

const WHY = {
  tool: "slash-rc can switch the model and run commands in Claude Code only, not in this tool. Do it at your computer.",
  old: "This needs Claude Code 2.1.287 or later. Update it on your computer, or do it there.",
  mods: "slash-rc can't do that in this session: Claude Code hasn't loaded slash-rc's mod. Mods may be switched off there, or slash-rc was updated a moment ago: then type /reload-plugins at your computer.",
  soon: "This session isn't ready for that yet. Try again in a moment.",
};
const LATER = "Nothing was changed.";

const reply = (status, body) => ({ status, body });
const no = (status, code, error, more) => reply(status, { error, code, ...more });
const words = (text, most) => clearly(String(text ?? "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")).text.slice(0, most);

// What the mod says there is, as a list that a phone may choose from: { model, models, commands: [{ name, what, from, warn }], note }.
export function menuOf({ model, models, commands } = {}) {
  // Claude Code lists two of one name if a project, say, has a command of its own that is called like a built-in one, and runs the first. Nobody can tell from
  // here which one that will be, so a name that comes from two places isn't on the list.
  const all = (Array.isArray(commands) ? commands : []).filter((c) => typeof c?.name === "string" && NAME.test(c.name)), from = new Map(), had = new Set();
  for (const { name, source, plugin = "" } of all) from.set(name, (from.get(name) || new Set()).add(`${source} ${plugin}`));
  const may = (c) => from.get(c.name).size === 1 && !OURS.test(c.name) && !OURS.test(c.plugin || "") && !THEIRS.test(c.plugin || "") && (c.source !== "builtin" || BUILT_IN.has(c.name)) && !had.has(c.name) && had.add(c.name);
  return {
    model: words(model, 100), models: MODELS.filter((m) => Array.isArray(models) && models.includes(m)),
    ...(commands === null ? { note: "Running commands from here needs a newer Claude Code on your computer." } : {}),
    commands: all.filter(may).slice(0, MOST).map(({ name, description, source }) => ({ name, what: words(description, 200).replace(/\s+/g, " "), from: source === "builtin" ? "claude" : ["user", "plugin", "mcp"].includes(source) ? source : "other", ...(source === "builtin" && BUILT_IN.get(name) ? { warn: BUILT_IN.get(name) } : {}) })),
  };
}

export class Orders {
  constructor(core) {
    this.core = core;
    this.all = new Map(); // id -> order
    this.ids = new Map(); // sid -> the ids of all that a phone has ever given there, so that none of them counts twice
    this.cleared = new Cleared(core);
  }

  // Whether a session takes them: "ok", or why it doesn't, by a key of WHY.
  of(s) {
    return s.driver.takesOrders?.() || "tool";
  }

  // For a phone that manages: what it can choose from.
  menu(dev, s) {
    if (!this.core.manages(dev)) return this.core.outOfTurn(dev, true);
    const how = this.of(s);
    return how === "ok" ? reply(200, { ok: true, ...s.driver.menu }) : reply(200, { ok: false, code: how, error: WHY[how] });
  }

  // From a phone, on its open connection. from: the guest whose suggestion it was.
  give(dev, s, { id, epoch, do: what, name } = {}, own) {
    const { core } = this, refused = core.outOfTurn(dev, own);
    if (refused) return refused;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{12,40}$/.test(id) || !["model", "command"].includes(what) || typeof name !== "string") return no(400, "order", `Something is wrong with that request. ${LATER}`);
    const had = this.all.get(id);
    if (had) return (had.to || had.sid) === s.sid && had.do === what && had.name === name ? reply(200, { ok: true, order: this.shown(had), again: true }) : no(400, "order", `Something is wrong with that request. ${LATER}`);
    if (epoch !== s.log.epoch) return no(409, "epoch", `This session was reloaded. ${LATER} Look at it again first.`);
    const ids = this.ids.get(s.sid) || new Set();
    if (ids.has(id)) return no(410, "gone", "That one was given a while ago, and it counts once. Look at the session, and choose again if you still want it.");
    if (s.over) return no(409, "over", s.over.words);
    const how = this.of(s);
    if (how !== "ok") return no(409, how, WHY[how]);
    const { models, commands, note } = s.driver.menu;
    if (what === "command" && note) return no(409, "old", note);
    if (what === "model" ? !models.includes(name) : !commands.some((c) => c.name === name)) return no(404, "unknown", what === "model" ? `This session has no such model. ${LATER}` : `This session has no such command that a phone can run. ${LATER}`);
    if (what === "command" && core.summary(s).state !== "idle") return no(409, "busy", `Claude is busy. ${LATER} Commands run when it has finished.`);
    if ([...this.all.values()].some((o) => o.sid === s.sid && o.do === what && !o.done)) return no(409, "order", `Another one is still on its way. ${LATER}`);
    const at = Date.now(), o = { id, sid: s.sid, do: what, name, state: "waits", at, until: at + TAKEN_MS, done: 0, dev };
    this.all.set(id, o);
    this.ids.set(s.sid, ids.add(id));
    if (ids.size > 1000) ids.delete(ids.values().next().value);
    o.timer = setTimeout(() => this.become(o, "late", { error: `Your computer didn't take that in time, so it wasn't done. ${LATER}` }), TAKEN_MS);
    core.log(`a phone gives an order (${what})`); // and not which: names of commands are the person's own
    this.tell(o);
    s.driver.order();
    return reply(200, { ok: true, order: this.shown(o) });
  }

  // The next one that the tool is to carry out. Whoever gets it here has it: it isn't given out again.
  next(sid, mid) {
    const o = [...this.all.values()].find((x) => x.sid === sid && x.state === "waits" && Date.now() < x.until);
    if (!o) return null;
    if (o.do === "command" && o.name === "clear" && this.core.sessions.get(sid).driver.menu.commands.some((c) => c.name === "clear" && c.from === "claude")) this.cleared.begin(this.core.sessions.get(sid), o, o.dev, mid);
    this.become(o, "runs");
    return { id: o.id, do: o.do, name: o.name, until: o.until };
  }

  // The tool says how it went. became: what the model is now called. ran: with what the command ran, if somebody else's plugin put something behind it.
  went(sid, { id, ok, text, error, code, value, model } = {}) {
    const o = this.all.get(id);
    if (o?.sid !== sid || o.state !== "runs") return;
    if (this.cleared.now?.order === o) this.cleared.drop(); // the session is still the same one
    if (code === "busy") return this.become(o, "failed", { code, error: `Claude was busy again, or a dialog is open at your computer. ${LATER}` });
    if (ok !== true) return this.become(o, "failed", { error: words(error, 500) || "That didn't work." });
    const is = o.do === "model" ? { became: words(value, 100), model: words(model, 100), ...(value === o.name ? {} : { other: true }) } : { ...(words(text, 1) ? { text: words(text, MOST_TEXT) } : {}) };
    this.become(o, "done", is);
  }

  // The conversation shows a command that ran. If it is the one that was ordered, and not as it was ordered, the phone hears that. by: what ran it, if the
  // conversation says so. The one that was ordered is a plugin's, and a person can type the same one a moment later.
  ran(sid, name, args, by) {
    if (by && by !== "plugin") return;
    const o = [...this.all.values()].reverse().find((x) => x.sid === sid && x.do === "command" && x.name === name && (x.state === "runs" || Date.now() - x.done < 10e3));
    if (!o || !args.trim() || o.ran) return;
    Object.assign(o, { ran: words(`/${name} ${args}`, 2000), other: true });
    this.tell(o);
  }

  // Whatever had taken them isn't there any more, so nobody can say how it went.
  lost(sid) {
    for (const o of this.all.values()) if (o.sid === sid && o.state === "runs") this.become(o, "unknown", { error: "Your computer didn't say how that went. Look at the session before you try again." });
  }

  // The session is over, or isn't shared any more. The phones have heard that.
  end(sid) {
    this.ids.delete(sid);
    for (const o of this.all.values()) if (o.sid === sid && !(this.cleared.now?.order === o && this.cleared.now.was)) this.forget(o);
  }
  forget(o) {
    clearTimeout(o.timer);
    this.all.delete(o.id);
  }

  // A session was cleared by such an order. to: the one that goes on in its place, or null if that isn't shared.
  moved(o, to) {
    if (to) this.become(Object.assign(o, { to }), "done");
    else if (!this.core.sessions.has(o.sid)) this.forget(o);
  }

  become(o, state, more = {}) {
    if (o.done) return;
    clearTimeout(o.timer);
    Object.assign(o, { state, ...more });
    if (state !== "runs") {
      o.done = Date.now();
      o.timer = setTimeout(() => this.all.delete(o.id), KEEP_MS);
      o.timer.unref?.();
    }
    this.tell(o);
    if (state === "failed" || state === "late") this.core.guests.again(o.id);
  }

  shown({ sid, timer, done, dev, ...o }) {
    return o;
  }

  tell(o) {
    const s = this.core.sessions.get(o.to || o.sid);
    if (s) this.core.tellManagers(s, "order", { sid: o.sid, order: this.shown(o) });
  }

  // For a phone that manages, with its `hello`: those that are under way, or have been a moment ago.
  forPhone(dev) {
    return [...this.all.values()].filter((o) => this.core.sees(dev, this.core.sessions.get(o.to || o.sid))).map((o) => ({ sid: o.sid, order: this.shown(o) }));
  }
}

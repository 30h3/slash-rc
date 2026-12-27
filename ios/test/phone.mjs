// The iPhone app as a person has it in front of them: what is on the screen, and what they do there.
import { until } from "../../test/support/daemon.mjs";
import { Player } from "./program.mjs";

export class Phone extends Player {
  constructor(name = "iPhone") {
    const news = [];
    super((m) => { news.push(m); if (m.e === "number") this.number = m.number; });
    Object.assign(this, { name, news, number: null });
  }

  // `net`: the relay, for a code of slash-rc Cloud whose address nobody can ask in a test.
  async pair(code, net = {}) {
    const { on, known } = await this.do("pair", { code, name: this.name, relay: net.relay || null });
    this.on ??= on;
    if (!known) await this.do("connect", { on });
    return { on, known };
  }

  computers() { return this.do("computers"); }
  async computer(on = this.on) { return (await this.computers()).find((c) => c.on === on); }
  live(on = this.on) { return until(async () => (await this.computer(on))?.state === "live", "the phone to be connected", 15e3); }

  // Puts a session on screen, once it is in the list, and waits until it can be read.
  async open(session, on = this.on) {
    await until(async () => (await this.computer(on)).sessions.some((s) => s.id === session), `${session} to be in the list`);
    await this.do("open", { on, session });
    return this.sees((s) => s.ready, "the session");
  }

  screen() { return this.do("screen").catch((e) => { if (e.code === "screen") return null; throw e; }); }
  // Waits until the screen looks a certain way, and returns what the check did.
  sees(check, what = "the screen", ms) { return until(async () => { const s = await this.screen(); return s && check(s) && (check(s) === true ? s : check(s)); }, what, ms); }
  card(check = () => true) { return this.sees((s) => s.cards.find(check), "the card"); }
  message(text) { return this.sees((s) => s.items.find((i) => i.kind === "message" && i.text === text), `"${text}"`); }

  choose(card, choice, more) { return this.do("choose", { card: card.id, choice, ...more }); }
  toasts() { return this.do("toasts"); }
}

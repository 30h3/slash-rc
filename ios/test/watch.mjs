// What of a request has been on the screen, found out from outside, by the places of its texts. The app counts that itself, and until all of it
// has been there nothing can be allowed: this is to see whether it counts right.
import assert from "node:assert/strict";

const top = (e) => e.at[1], end = (e) => e.at[1] + e.at[3];

export class Watch {
  // heading: what the request asks, its first line. line: how high a line is, at the least: more than that has to be in sight at once, or a
  // line that the edge cuts in two would count.
  constructor(h, heading, { line = 19 } = {}) { Object.assign(this, { h, heading, line, seen: new Map() }); }

  // Looks at the screen once. Returns whether the request can be allowed by now, which it mustn't be before all of it has shown.
  async look(why = "") {
    const all = await this.h.screen(), at = all.findIndex((e) => e.name === this.heading);
    if (at < 0) return false;
    // A screen reader goes through it from the top down, too: through all that scrolls together. Sideways the buttons stand beside it.
    const card = all.slice(at, all.findIndex((e) => e.kind === "line")).filter((e) => e.name && e.name !== "Deny and send" && /^(text|button)$/.test(e.kind));
    if (all[0].at[2] < all[0].at[3]) for (const [i, e] of card.entries()) {
      const before = card.slice(0, i).findLast((x) => x.in[0] === e.in[0] && x.in[1] === e.in[1]);
      if (before) assert.ok(top(e) > top(before) - 4, `${why}: “${e.name.slice(0, 30)}” is read after “${before.name.slice(0, 30)}”, which is below it`);
    }
    const texts = all.slice(at, all.findIndex((e, i) => i > at && /^(Connected to|This phone is)/.test(e.name))).filter((e) => e.kind === "text" && e.name);
    // Between the bar, or a notice that lies over what is below it, and the message box or the keyboard.
    const box = all.findIndex((e) => e.kind === "line"), notices = all.slice(box).filter((e) => e.kind === "button" && e.at[0] === 12);
    const from = Math.max(...[all.find((e) => e.name === "Back to sessions"), ...notices].map(end));
    const to = Math.min(top(all[box]) - 12, ...all.filter((e) => e.kind === "keyboard").map(top));
    for (const [i, e] of texts.entries()) {
      const next = texts.slice(i + 1).find((x) => top(x) > top(e) + 2); // the rest of a folded command is behind it
      const [, , width, height] = e.at, key = `${e.name} (${texts.slice(0, i).filter((x) => x.name === e.name).length + 1})`, was = this.seen.get(key), isSame = was && Math.abs(was.width - width) <= 2;
      const s = isSame && was.height <= height + 2 ? { ...was, width, height } : { width, height, parts: [] }; // or it is laid out anew
      if (isSame && was.height < height - 2) s.parts = s.parts.map(([a, b]) => [a, Math.min(b, was.height)]); // it was folded till now
      s.parts.push([Math.max(from, e.in[0]) - top(e), Math.min(to, e.in[1], next ? top(next) : 1e4) - top(e)]);
      this.seen.set(key, s);
    }
    const can = all.some((e) => e.kind === "button" && e.name === "Allow once" && e.on);
    if (can) assert.deepEqual(this.missing, [], `it can be allowed, although not all of it has been on the screen${why && `: ${why}`}`);
    return can;
  }

  get missing() {
    return [...this.seen].flatMap(([name, { height, parts }]) => {
      // Where none of its lines is too long for the screen, it is known where each begins. The top and the bottom of one are empty.
      const lines = name.replace(/ \(\d+\)$/, "").split("\n").length, high = height / lines;
      if (lines > 1 && high < 1.5 * this.line) {
        const not = Array.from({ length: lines }, (_, i) => i).filter((i) => !parts.some(([from, to]) => from < i * high + 4 && to > (i + 1) * high - 4));
        return not.length ? [`${name.slice(0, 40)}: not its lines ${not.map((i) => i + 1)}`] : [];
      }
      const line = Math.min(this.line, height - 4);
      let reached = 0; // a line that begins before this has been there in whole
      for (const [from, to] of parts.toSorted((a, b) => a[0] - b[0])) if (from < reached + 2) reached = Math.max(reached, to - line);
      return reached > height - line - 4 ? [] : [`${name.slice(0, 40)}: ${Math.round(reached + line)} of ${Math.round(height)}`];
    });
  }
}

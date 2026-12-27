// Which driver runs a session. A driver knows one tool, or one way of talking to tools; the core knows the rules.
//
// The core calls: names, start(), update(info), keep(), close(why), online(), heardAt, output(id), deliver(), stops(ask), refuses(ask), interrupt(refused).
// A driver calls: core.put, rewrite, began, finished, idle, closeAsks, ask, settle, confirm, hand, delivered, unaccounted,
// changed, save and turnOff.
import { ClaudeCode } from "./claude.mjs";
import { Line } from "./line.mjs";

export function drive(core, s, info) {
  return !info.harness || info.harness === "claude" ? new ClaudeCode(core, s, info) : new Line(core, s, info);
}

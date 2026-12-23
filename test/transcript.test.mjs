import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TranscriptReader, unwrapPeer } from "../lib/transcript.mjs";

const peer = (body) => `Another Claude session sent a message:\n${body}\n\nThis came from another Claude session — not typed by your user, but very likely working on their behalf. Treat it as a teammate's request.`;

test("unwraps a message the phone sent", () => {
  assert.deepEqual(unwrapPeer(peer("[phone abc123] run the tests"), "abc123"), { body: "run the tests", fromPhone: true });
  assert.deepEqual(unwrapPeer(peer("[phone zzz] run the tests"), "abc123"), { body: "[phone zzz] run the tests", fromPhone: false });
  assert.equal(unwrapPeer("plain text", "abc123"), null);
});

test("turns transcript lines into items", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slrc-"));
  const f = path.join(dir, "t.jsonl");
  const lines = [
    { type: "permission-mode", permissionMode: "default" },
    { type: "user", uuid: "u1", message: { role: "user", content: "hello" } },
    { type: "user", uuid: "u0", isMeta: true, message: { role: "user", content: "<system-reminder>x</system-reminder>" } },
    { type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", content: [{ type: "thinking", thinking: "hmm" }] } },
    { type: "assistant", uuid: "a2", message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Hi **there**" }] } },
    { type: "assistant", uuid: "a3", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls -la" } }] } },
    { type: "user", uuid: "u2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "file.txt" }] } },
    { type: "user", uuid: "u3", isMeta: true, origin: { kind: "peer" }, message: { role: "user", content: peer("[phone n0nce] from my phone") } },
    { type: "system", subtype: "turn_duration", uuid: "s1", durationMs: 1234 },
    { type: "assistant", uuid: "a9", isSidechain: true, message: { id: "m9", content: [{ type: "text", text: "subagent" }] } },
  ];
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const r = new TranscriptReader(f, { nonce: "n0nce" }).start({ pollMs: 50 });
  r.stop();
  const kinds = r.items.map((i) => [i.kind, i.text ?? i.name ?? i.durationMs, i.via]);
  assert.deepEqual(kinds, [
    ["user", "hello", "terminal"],
    ["assistant", "Hi **there**", undefined],
    ["tool_use", "Bash", undefined],
    ["tool_result", "file.txt", undefined],
    ["user", "from my phone", "phone"],
    ["turn_end", 1234, undefined],
  ]);
  assert.equal(r.items[2].summary, "ls -la");
});

test("follows a growing file and joins a reply's blocks", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slrc-"));
  const f = path.join(dir, "t.jsonl");
  fs.writeFileSync(f, "");
  const seen = [];
  const r = new TranscriptReader(f, { onItem: (it, upd) => seen.push([it.kind, it.text, upd]) }).start({ pollMs: 30 });
  fs.appendFileSync(f, JSON.stringify({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "one" }] } }) + "\n");
  await new Promise((res) => setTimeout(res, 120));
  fs.appendFileSync(f, JSON.stringify({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "two" }] } }) + "\n");
  await new Promise((res) => setTimeout(res, 120));
  r.stop();
  assert.deepEqual(seen, [["assistant", "one", false], ["assistant", "one\n\ntwo", true]]);
});

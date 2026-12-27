// What it costs a phone to come back to a session: requests and bytes, over the home-network link.
//
//   node tools/measure-sync.mjs [items]
//
// A real daemon follows a synthetic transcript (300 items unless you say otherwise), and the phone's own link code connects,
// drops and reconnects. Counted: the bodies of requests and answers, not HTTP headers. docs/sync.md has the numbers from
// before cursors existed, measured the same way on the same transcript.
import { Daemon, Phone, sleep, until } from "../test/support/daemon.mjs";
import { conversation, result, say, use } from "../test/support/transcripts.mjs";

const items = Number(process.argv[2]) || 300;
const count = { requests: 0, up: 0, down: 0 };
const counting = (ask) => async (path, env, ...rest) => {
  count.requests++;
  count.up += Buffer.byteLength(env.text);
  const res = await ask(path, env, ...rest);
  if (!res.body) return res;
  const counted = res.body.pipeThrough(new TransformStream({ transform(chunk, out) { count.down += chunk.length; out.enqueue(chunk); } }));
  return new Response(counted, { status: res.status, headers: res.headers });
};

const daemon = await Daemon.start();
const rows = [];
try {
  const lines = conversation(items);
  const s = await daemon.session("fixture", { lines: [...lines, use(9000, "m9000", "t9000", "Bash", { command: "npm test" })] });
  const { pairUrl } = await daemon.call("POST", "/local/pair", {});
  const p = new Phone(`http://127.0.0.1:${daemon.port}`);
  p.link.fetch = counting(p.link.fetch.bind(p.link));
  await p.link.pair(p.link.readCode(pairUrl), { name: "Fixture" });

  const step = async (what, run) => {
    Object.assign(count, { requests: 0, up: 0, down: 0 });
    p.changes.length = 0;
    await run();
    await sleep(120);
    const got = p.changes.reduce((n, c) => n + c.put.length + c.del.length, 0);
    rows.push({ what, "items sent": got, requests: count.requests, "bytes up": count.up, "bytes down": count.down });
  };
  const back = async () => { await p.connect(); await until(() => p.changes.length || p.events.at(-1)?.e === "sync", "the session"); };

  await step("first open", async () => { await p.connect(); await p.open("fixture"); });
  await p.drop();
  await step("reconnect, nothing new", back);
  await p.drop();
  s.write(result(9001, "t9000", "ok\n".repeat(40)));
  await sleep(500);
  await step("reconnect, one tool call finished", back);
  await p.drop();
  for (let i = 0; i < 10; i++) s.write(say(9100 + i, `m${9100 + i}`, `Reply ${i}: ${"words ".repeat(30)}`));
  await sleep(500);
  await step("reconnect, ten new replies", back);
  await step("connected, one new reply", async () => { s.write(say(9200, "m9200", "One more reply.")); await until(() => p.changes.length, "it"); });
  p.close();
} finally {
  await daemon.stop();
}
console.table(rows);
process.exit(0);

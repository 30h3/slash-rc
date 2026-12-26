// What counts as proof. Pure functions, tested in test/harness.test.mjs.
//
// A check asks one sender to reach one listener. "Refused" proves nothing by itself, because a listener that isn't there
// looks the same. So every refusal needs a control: somebody who is allowed, getting an answer from that same listener
// before and after. And a sender that couldn't run its probe proves nothing either: that is unknown, never a pass.

// check: { group, from, to, place, expect: "open" | "refused", want?, got, detail?, control? }
//   got      "open" | "refused" | anything else means the probe didn't work
//   want     the status an allowed request has to come back with, such as "101"
//   control  "answered" | "silent", for a refusal
export function judge(check) {
  const { expect, want, got, detail = "", control } = check;
  if (got !== "open" && got !== "refused") return "unknown";
  if (expect === "open") return got === "open" && (!want || detail.startsWith(want)) ? "pass" : "fail";
  if (got === "open") return "fail";
  return control === "answered" ? "pass" : "unknown";
}

// The run passes only when everything that had to be checked was checked, and nothing failed or stayed unknown.
export function verdict(checks, required) {
  const count = { pass: 0, fail: 0, unknown: 0, skipped: 0 };
  for (const c of checks) count[c.status]++;
  const covered = new Set(checks.filter((c) => c.status !== "skipped").map((c) => c.group));
  const missing = required.filter((g) => !covered.has(g));
  return { ...count, missing, ok: count.fail === 0 && count.unknown === 0 && missing.length === 0 && count.pass > 0 };
}

// One line per group, for people.
export function table(checks, required = []) {
  const groups = new Map();
  for (const c of checks) groups.set(c.group, [...(groups.get(c.group) || []), c]);
  for (const g of required) if (!groups.has(g)) groups.set(g, []);
  return [...groups].map(([group, list]) => {
    const n = (s) => list.filter((c) => c.status === s).length;
    const ran = list.length - n("skipped");
    const status = !list.length ? "UNKNOWN" : n("fail") ? "FAIL" : n("unknown") ? "UNKNOWN" : ran ? "pass" : "n/a";
    const [from, to] = group.split(" → ");
    const result = !list.length ? "not checked" : status === "n/a" ? list[0].detail
      : [n("pass") && `${n("pass")} of ${ran}`, n("fail") && `${n("fail")} failed`, n("unknown") && `${n("unknown")} unknown`].filter(Boolean).join(", ");
    return { from, to: to ?? "", expected: list[0]?.expect ?? "", result, status };
  });
}
export function print(rows, columns = ["from", "to", "expected", "result", "status"]) {
  const width = columns.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
  const line = (cells) => cells.map((v, i) => String(v).padEnd(width[i])).join("  ").trimEnd();
  return [line(columns.map((c) => c.toUpperCase())), ...rows.map((r) => line(columns.map((c) => r[c])))].join("\n");
}

// The value the chart asks for. It names the policies that were checked and the results it came from.
export const evidenceValue = (kind, date, policyHash, resultsHash) => `${kind}-${date.toISOString().slice(0, 10).replaceAll("-", "")}-${policyHash}-${resultsHash.slice(0, 12)}`;

// An IPv6 link-local address made from a hardware address, the way the kernel makes one for the pod bridge.
export function linkLocal(mac) {
  const b = mac.split(":").map((x) => parseInt(x, 16));
  if (b.length !== 6 || b.some(Number.isNaN)) return undefined;
  const h = (i, j) => ((b[i] << 8) | b[j]).toString(16);
  return `fe80::${(((b[0] ^ 2) << 8) | b[1]).toString(16)}:${((b[2] << 8) | 0xff).toString(16)}:${(0xfe00 | b[3]).toString(16)}:${h(4, 5)}`;
}

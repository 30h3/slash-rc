// Renders the chart with Helm and reads the result. Offline: helm template talks to no cluster.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";

export const DEPLOY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DIGEST = "sha256:" + "0123456789abcdef".repeat(4);
export const digests = Object.fromEntries(["site", "app", "relay"].map((w) => [`${w}.image.digest`, DIGEST]));

const args = (values, set) => ["template", "slash-rc", "chart", "--namespace", "release",
  ...values.flatMap((f) => ["-f", f]), ...Object.entries(set).flatMap(([k, v]) => [typeof v === "string" ? "--set-string" : "--set", `${k}=${v}`])];

export function render(values, set = {}) {
  const text = execFileSync("helm", args([values].flat(), set), { cwd: DEPLOY, encoding: "utf8", maxBuffer: 1e8 });
  return parseAllDocuments(text).map((doc) => {
    if (doc.errors.length) throw doc.errors[0];
    return doc.toJS();
  }).filter(Boolean);
}
// Why a render was refused, or "" when it wasn't.
export function refusal(values, set = {}) {
  const r = spawnSync("helm", args([values].flat(), set), { cwd: DEPLOY, encoding: "utf8", maxBuffer: 1e8 });
  return r.status === 0 ? "" : r.stderr;
}
export const kinds = (objects) => objects.reduce((n, o) => ({ ...n, [o.kind]: (n[o.kind] || 0) + 1 }), {});
export const ofKind = (objects, ...k) => objects.filter((o) => k.includes(o.kind));
export const policyHash = (objects) => ofKind(objects, "Namespace")[0].metadata.annotations["slash-rc/policy-hash"];

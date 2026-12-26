// The adapters that come with slash-rc: adapters/<tool>/, each with
//   install.mjs   app, install(), uninstall(), installed(): puts /slash-rc into that tool for this user, and takes it out
//   main.mjs      run(args): what the tool runs, as `slash-rc adapter <tool> …`
// What is put into a tool is small and only points here, so that updating slash-rc updates it everywhere.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "adapters");
const NAME = /^[a-z0-9][a-z0-9-]{1,30}$/;
const has = (id, file) => NAME.test(id) && fs.existsSync(path.join(ROOT, id, file));

export function adapters() {
  try {
    return fs.readdirSync(ROOT).filter((id) => has(id, "install.mjs")).sort();
  } catch {
    return [];
  }
}

export async function adapter(id, file = "install.mjs") {
  if (!has(String(id), file)) throw new Error(`There is no adapter called "${String(id || "").slice(0, 40)}". There is: ${adapters().join(", ") || "none yet"}.`);
  return import(new URL(`../adapters/${id}/${file}`, import.meta.url).href);
}

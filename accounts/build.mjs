#!/usr/bin/env node
// Puts together what Cloudflare hands out by itself, without the Worker: the look, the letters and the pictures. They are the same files as
// everywhere else in this repository, so there is no second copy to keep. Wrangler runs this before `dev` and `deploy`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (file) => fileURLToPath(new URL(file, import.meta.url));
export const FILES = {
  "look.css": "../web/look.css",
  "pages.css": "src/pages.css",
  "mark.png": "../web/mark.png",
  "fonts/panel-reference-regular.woff2": "../web/fonts/panel-reference-regular.woff2",
  "fonts/panel-reference-bold.woff2": "../web/fonts/panel-reference-bold.woff2",
  "fonts/FONT-LICENSES.txt": "../web/fonts/FONT-LICENSES.txt",
  "favicon.ico": "../site/src/images/favicon.ico",
  "favicon.svg": "../site/src/images/favicon.svg",
  "apple-touch-icon.png": "../site/src/images/apple-touch-icon.png",
  "_headers": "src/_headers",
  "_redirects": "src/_redirects",
};

// Apple's logo for its button, by day and by night. Only Apple hands it out, so it isn't in this repository, and git leaves out these two files. Without them
// the button isn't there (providers.mjs). docs/accounts.md says where to get them.
export const LOGO = ["apple-white.svg", "apple-black.svg"];

// The app links to this service's own /terms and /privacy, as it knows no other address. They are on the website, which is SITE in wrangler.jsonc.
const website = () => /^\s*"SITE":\s*"(https:\/\/[^"\s]+?)\/?"/m.exec(fs.readFileSync(at("wrangler.jsonc"), "utf8"))[1];

export function build(to = at("public"), logos = at("src"), site = website()) {
  for (const [file, from] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(to, file)), { recursive: true });
    fs.copyFileSync(at(from), path.join(to, file));
  }
  fs.appendFileSync(path.join(to, "_redirects"), ["terms", "privacy"].map((page) => `/${page} ${site}/${page} 302\n`).join(""));
  const there = LOGO.filter((file) => fs.existsSync(path.join(logos, file)));
  if (there.length === 1) throw new Error(`Apple's logo is there only once, as ${there[0]}. Its button takes both files: ${LOGO.join(" and ")}, in ${logos}`);
  for (const file of LOGO) {
    if (there.length) fs.copyFileSync(path.join(logos, file), path.join(to, file));
    else fs.rmSync(path.join(to, file), { force: true }); // from before
  }
  return to;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const to = build();
  console.log(`${Object.keys(FILES).length} files in ${to}${fs.existsSync(path.join(to, LOGO[0])) ? ", and Apple's logo" : ""}`);
}

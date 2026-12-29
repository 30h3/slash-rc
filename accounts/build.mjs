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

export function build(to = at("public")) {
  for (const [file, from] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(to, file)), { recursive: true });
    fs.copyFileSync(at(from), path.join(to, file));
  }
  return to;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(`${Object.keys(FILES).length} files in ${build()}`);

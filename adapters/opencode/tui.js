// /slash-rc in OpenCode's terminal. OpenCode loads this file as a plugin, from the link that install.mjs puts among its plugins, or
// from a package with all of slash-rc.
//
// It does nothing until a person types the command. Then it hands what they typed to a process of its own (main.mjs) and shows them
// the answer in a dialog: that is theirs alone, and neither the model nor the conversation gets any of it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const real = (p) => { try { return fs.realpathSync(p); } catch { return ""; } };
const HOME = process.env.SLASH_RC_HOME || path.join(os.homedir(), ".slash-rc");
const ROOT = path.resolve(real(path.dirname(fileURLToPath(import.meta.url))), "..", "..");
const LINKED = real(path.join(HOME, "current")) === ROOT;
const WIDTH = { medium: 60, large: 88 }, SIDE = 3; // the columns of OpenCode's dialogs, and what they leave free on each side

// slash-rc's own command follows its updates. A package is another copy, which OpenCode updates: there the rest is beside this file.
async function command() {
  if (LINKED) return [path.join(HOME, "slash-rc")];
  const { findNode } = await import(path.join(ROOT, "lib", "local.mjs"));
  return [findNode(), path.join(ROOT, "bin", "slash-rc.mjs")];
}

// What the command answers: { lines, qr }. What was typed doesn't go into its arguments, which everybody on the computer can see.
async function ask(sid, words) {
  const [program, ...args] = await command();
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args, "adapter", "opencode", sid], { detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdin.on("error", () => {});
    child.on("error", (e) => reject(new Error(`slash-rc doesn't start (${e.message}). Install it again.`)));
    child.on("close", () => reject(new Error(err.trim() || "slash-rc gave no answer."))); // after all of its output, unlike "exit"
    child.stderr.on("data", (c) => { err = (err + c).slice(-2000); });
    child.stdout.on("data", (c) => {
      out += c;
      if (!out.includes("\n")) return;
      try { resolve(JSON.parse(out)); } catch { reject(new Error("slash-rc gave an answer that makes no sense. Update it.")); }
      for (const s of child.stdio) s.destroy(); // it stays as long as the session is shared, and OpenCode needn't wait for it
      child.unref();
    });
    child.stdin.end(`${JSON.stringify(words)}\n`);
  });
}

export default {
  id: "slash-rc",
  setup(context) {
    const { dialog, router, toast } = context.ui;

    const say = (lines) => dialog.alert({ title: "slash-rc", message: lines.join("\n\n") });

    // The code, with some lines under it if they are to go into the same dialog. It is white on black whatever the theme, because a
    // phone has to be able to read it, and an alert has only the theme's palest colour.
    async function draw(code, lines, size, then) {
      const { createElement, insert, setProp } = await import("@opentui/solid");
      const element = (kind, props, inside) => {
        const e = createElement(kind);
        for (const [k, v] of Object.entries(props)) setProp(e, k, v);
        insert(e, inside);
        return e;
      };
      dialog.show(() => {
        context.keymap.layer(() => ({ mode: "modal", commands: [{ bind: "return", title: "Close", group: "slash-rc", run: () => dialog.clear() }] }));
        const text = (words) => element("text", { fg: context.theme.text.base }, words);
        const picture = element("text", { fg: "#ffffff", bg: "#000000", alignSelf: "center" }, code.join("\n"));
        if (!lines.length) return picture;
        return element("box", { gap: 1, paddingLeft: SIDE, paddingRight: SIDE, paddingBottom: 1 }, [text("slash-rc"), picture, ...lines.map(text), text("Enter closes this.")]);
      }, then);
      dialog.set({ size, centered: true });
      return true;
    }

    async function show({ lines, qr }) {
      if (!qr) return say(lines);
      const code = qr.split("\n"), wide = code[0].length, { width, height } = context.renderer;
      const size = wide > WIDTH.medium - 2 * SIDE ? "large" : "medium", room = Math.min(width - 2, WIDTH[size]) - 2 * SIDE;
      const tall = lines.reduce((n, l) => n + Math.ceil(l.length / room) + 1, 0);
      const all = wide <= room && code.length + tall + 6 <= height, alone = wide <= width - 2 && code.length < height;
      try {
        if (all) return await draw(code, lines, size);
        // In a smaller window the code comes first, by itself.
        if (alone) return await draw(code, [], size, () => setTimeout(say, 0, [...lines, "/slash-rc pair shows a code again."]));
      } catch { /* a version of OpenCode that draws in another way: the lines name a page that has the code too */ }
      say([all || alone ? "This version of OpenCode can't show the code here." : "The code doesn't fit into this window. Make it larger and type /slash-rc pair.", ...lines]);
    }

    async function run(input) {
      const at = router.current();
      if (at.type !== "session") return say(["A session begins with your first message. Send one, then type /slash-rc."]);
      // The process in the background can take a moment to start.
      const wait = setTimeout(() => toast.show({ title: "slash-rc", message: "Starting…", variant: "info" }), 700);
      try {
        const { pid } = await context.client.server.info();
        await show(await ask(at.sessionID, { text: input, server: pid }));
      } catch (e) {
        say([e.message]);
      } finally {
        clearTimeout(wait);
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "slash-rc",
        title: "Follow this session from your phone",
        group: "slash-rc",
        slash: { name: "slash-rc", arguments: true },
        // OpenCode passes what was typed after the command. Without that nobody typed anything. It waits for what is returned, so
        // nothing is.
        run: (input) => { if (typeof input === "string") run(input); },
      }],
    }));
  },
};

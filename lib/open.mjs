// Opens a page in the browser of whoever sits at this computer. The daemon does it, since a page can be due minutes after the command that it
// belongs to. Whether somebody sits here, and at which screen, only the session's own process knows: it says so along with what was typed.
import { execFile } from "node:child_process";
import { SCREEN, inWorkspace } from "./local.mjs";

// SCREEN: what a program on Linux needs to find the screen and the browser of the person who is logged in.
export { SCREEN };

// Only these names, and only text: it comes from another process.
export function screenOf(said) {
  if (!said || typeof said !== "object") return null;
  return Object.fromEntries(SCREEN.filter((name) => typeof said[name] === "string" && said[name].length < 4096).map((name) => [name, said[name]]));
}

// null: no page can be opened, or it would open where nobody is. Over SSH that is so even at home.
export function screen(env = process.env, platform = process.platform) {
  if (env.SLASH_RC_NO_OPEN === "1" || env.SSH_CONNECTION || env.SSH_TTY || inWorkspace(env)) return null;
  if (platform === "darwin") return {};
  return platform !== "win32" && (env.DISPLAY || env.WAYLAND_DISPLAY) ? screenOf(env) : null;
}

// Resolves to whether it did, as far as can be told: a browser that stays in the foreground says nothing for as long as it's open.
export function openPage(target, at, { env = process.env, platform = process.platform, ms = 1500 } = {}) {
  if (!at || env.SLASH_RC_NO_OPEN === "1") return Promise.resolve(false);
  return new Promise((resolve) => {
    setTimeout(resolve, ms, true).unref();
    try { execFile(platform === "darwin" ? "open" : "xdg-open", [target], { env: { ...env, ...at } }, (e) => resolve(!e)); } catch { resolve(false); }
  });
}

// node --import ./ios/test/hook.mjs --test test/….test.mjs runs the web app's own tests with the iPhone app's code in place of the
// web app's: the links, the copy of a session, the words on a card, and the two ends at the door. hook.mjs?phone has only the phone's end there from the
// iPhone app, and hook.mjs?device only the device's; the other one is the web app's then.
import { registerHooks } from "node:module";
import { used } from "./program.mjs";

const HERE = new URL("./", import.meta.url).href, WEB = new URL("../../web/", import.meta.url).href, LIB = new URL("../../lib/", import.meta.url).href;
const own = (url = "") => [HERE, WEB, LIB].some((dir) => url.startsWith(dir)); // the computer's side stays as it is
const INSTEAD = { "link-lan.js": "link.mjs?lan", "link-cloud.js": "link.mjs?cloud", "sync.js": "sync.mjs", "plain.js": "words.mjs?plain", "words.js": "words.mjs?words", "door.js": `door.mjs${new URL(import.meta.url).search}` };

// Tests with a clock of their own (test/support/clock.mjs) let time go by once nothing is being worked on. That counts what the browser's cryptography does. Here
// it can be told to wait for something else, which is what the other program does.
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = (name, data) => (name === "hold" ? data : digest(name, data));

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const other = found.url.startsWith(WEB) && !own(context.parentURL) && INSTEAD[found.url.slice(WEB.length)];
    return other ? { ...found, url: HERE + other, format: "module", shortCircuit: true } : found;
  },
});

// So that same.test.mjs can tell that it really was the iPhone app's code.
process.on("exit", () => { if (used()) console.log(`The iPhone app's code was asked ${used()} times.`); });

// node --import ./ios/test/hook.mjs --test test/….test.mjs runs the web app's own tests with the iPhone app's code in place of the
// web app's: the links, the copy of a session, and the words on a card.
import { registerHooks } from "node:module";
import { used } from "./program.mjs";

const HERE = new URL("./", import.meta.url).href, WEB = new URL("../../web/", import.meta.url).href, LIB = new URL("../../lib/", import.meta.url).href;
const own = (url = "") => [HERE, WEB, LIB].some((dir) => url.startsWith(dir)); // the computer's side stays as it is
const INSTEAD = { "link-lan.js": "link.mjs?lan", "link-cloud.js": "link.mjs?cloud", "sync.js": "sync.mjs", "plain.js": "words.mjs?plain", "words.js": "words.mjs?words" };

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const other = found.url.startsWith(WEB) && !own(context.parentURL) && INSTEAD[found.url.slice(WEB.length)];
    return other ? { ...found, url: HERE + other, format: "module", shortCircuit: true } : found;
  },
});

// So that same.test.mjs can tell that it really was the iPhone app's code.
process.on("exit", () => { if (used()) console.log(`The iPhone app's code was asked ${used()} times.`); });

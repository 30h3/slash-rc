// The page works without this file. It adds the demonstration, the copy buttons and the share link, and makes no network
// request of its own.
(() => {
  "use strict";
  const get = (id) => document.getElementById(id);
  const put = (id, text) => { get(id).textContent = text; };

  // ---------- the demonstration: a fixed sample on both devices, nothing runs ----------
  const demo = get("demo"), log = get("log"), thread = get("thread"), at = get("at"), send = get("send"), stop = get("stop"), again = get("again");
  const PROMPT = get("draft").textContent, COMMAND = get("ask-what").textContent, DOES = get("ask-does").textContent, RESULT = "12 tests passed. Pushed to retry-backoff.", INSTEAD = "Show me the change first.";
  const opening = [log, thread].map((list) => [...list.children].filter((entry) => entry !== at).map((entry) => entry.cloneNode(true)));
  let step = "ready", timers = [], call = null, turned = 0; // call: the command, as each of the two shows it. turned: when Send became Stop

  const make = (tag, cls, ...kids) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...kids);
    return node;
  };
  const icon = (name, cls = "") => {
    const glyph = send.firstElementChild.cloneNode(true);
    glyph.firstElementChild.setAttribute("href", name);
    glyph.setAttribute("class", cls);
    return glyph;
  };
  const newest = (behavior = "auto") => { for (const list of [log, thread]) list.scrollTo({ top: list.scrollHeight, behavior }); };
  const typed = (cls, ...kids) => { const line = make("p", `${cls} fresh`, ...kids); log.append(line); newest(); return line; };
  const show = (line) => { line.classList.add("fresh"); at.before(line); newest(); return line; };
  const shown = (cls, ...kids) => show(make("p", cls, ...kids));
  // The phone's last line, while Claude works: for how long, and what it is at.
  const live = (text) => { at.hidden = !text; at.lastElementChild.textContent = text; newest(); };
  const claude = (text) => { typed("it", text); shown("", text); };
  const prompt = (text) => { shown("me", text, make("small", "", "from a phone · 12:52")); typed("me", make("span", "via", "[phone]"), ` ${text}`); };
  // A step on the phone: a sign, and what it does. A tap opens the command itself, and what came out.
  const bash = (sign, how = "") => [sign, make("span", "", how && `${how} · `, DOES), icon("#i-on", "chev")];
  const ran = (out) => make("p", "ran", make("small", "", "Bash"), COMMAND, ...(out ? [make("b", "", out)] : []));

  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const later = (ms, then) => {
    if (still()) then();
    else timers.push(setTimeout(then, ms));
  };
  const settle = () => { timers.forEach(clearTimeout); timers = []; };
  function nudge() { // plays from the start each time
    delete demo.dataset.sent;
    void demo.offsetWidth;
    demo.dataset.sent = "";
  }
  // What can be pressed follows from the step alone.
  function go(next, state, hint, empty = "Message Claude") {
    const kept = document.activeElement?.closest("#demo :is(.dock, .again)"), written = { ready: PROMPT, instead: INSTEAD }[next], works = next === "busy" || next === "goes";
    step = demo.dataset.step = next;
    put("state", state);
    put("hint", hint);
    put("draft", written || empty);
    get("composer").classList.toggle("written", !!written);
    get("prompt").hidden = !(get("ask").hidden = get("dialog").hidden = next !== "ask" && next !== "instead");
    get("instead").hidden = !(get("draft").hidden = next === "ask");
    get("means").hidden = next !== "instead";
    send.disabled = !written;
    if (works && stop.hidden) turned = performance.now();
    stop.hidden = !(send.hidden = works);
    again.hidden = next !== "done";
    newest(); // the lists have more room now, or less
    // The button that was pressed is gone, or something is being asked: keep the keyboard's place.
    if (kept) ({ ready: send, busy: stop, ask: get("deny"), instead: send, goes: stop, done: again })[next].focus({ preventScroll: true });
  }
  send.addEventListener("click", () => {
    if (step === "instead") return decide("Denied", INSTEAD);
    go("busy", "Working", "Your computer has it.");
    nudge();
    prompt(PROMPT);
    live("1s · Thinking…");
    later(600, () => {
      claude("I’ll run the tests, then push.");
      call = [typed("it tool", "Running the tests, then pushing", make("small", "", `$ ${COMMAND}`)), show(make("details", "step", make("summary", "", ...bash(make("i"))), ran()))];
      live("2s · Working…");
    });
    later(1600, () => { live(""); go("ask", "Needs you", "It asks before it runs. You decide."); });
  });
  const OUTCOME = {
    Allowed: "Allowed. The tests are running.",
    Denied: "Nothing ran. Claude waits for your next prompt.",
    Stopped: "Stopped. The session stays open.",
  };
  // What the phone answers, and with `words` what Claude should do instead.
  function decide(how, words) {
    if (step === "goes" ? how !== "Stopped" : !["busy", "ask", "instead"].includes(step)) return; // the first answer stands
    settle();
    const allowed = how === "Allowed", goes = allowed || words;
    const rest = (text, took, hint) => { live(""); claude(text); shown("turn", took); go("done", "Ready", hint); };
    // The command is over, one way or the other.
    const over = (sign, said, out) => {
      call?.[1].firstElementChild.replaceChildren(...bash(sign, said));
      call?.[1].lastElementChild.replaceWith(ran(out));
      call = null;
    };
    go(goes ? "goes" : "done", goes ? "Working" : "Ready", words ? "That’s a no, with your next prompt." : OUTCOME[how], goes ? undefined : "What should Claude do instead?");
    nudge();
    call?.[0].classList.add(allowed ? "done" : "off");
    typed("under", `${how} from your phone`);
    if (allowed) {
      live("5s · Working…");
      later(700, () => { typed("under good", RESULT); over(icon("#i-tick"), "", RESULT); live("8s · Thinking…"); });
      later(1200, () => rest("All 12 tests pass, and the branch is pushed.", "Done · 9s", "Pushed. And you never sat down."));
      return;
    }
    over(icon("#i-halt", "halted"), `${how} on iPhone`);
    live("");
    shown("turn", "Stopped");
    if (!words) return;
    prompt(words);
    live("1s · Thinking…");
    later(900, () => rest("9 lines added, 2 removed. Each new try waits twice as long as the last, up to 30 seconds. Shall I push it now?", "Done · 4s", "It didn’t push. It did what you asked."));
  }
  get("instead").addEventListener("click", () => go("instead", "Needs you", "Say no, and what to do instead."));
  get("allow").addEventListener("click", () => decide("Allowed"));
  get("deny").addEventListener("click", () => decide("Denied"));
  // As in the app: whoever taps Send twice doesn't stop anything.
  stop.addEventListener("click", () => { if (performance.now() - turned >= 700) decide("Stopped"); });
  thread.addEventListener("toggle", () => newest("instant"), true); // a step was opened to be read
  again.addEventListener("click", () => {
    settle();
    call = null;
    [log, thread].forEach((list, i) => list.replaceChildren(...opening[i].map((entry) => entry.cloneNode(true)), ...(list === thread ? [at] : [])));
    live("");
    go("ready", "Ready", "Try it: press send.");
    newest("instant");
  });
  demo.dataset.live = "";
  send.classList.remove("unborn");
  get("hint").hidden = false;
  newest("instant");
  addEventListener("resize", () => newest("instant"));
  document.fonts.ready.then(() => newest("instant"));

  // ---------- the chat: the same prompt, answered in a thread ----------
  // The page comes with the finished exchange. From here on it starts with the open prompt.
  const room = get("room"), ask = get("room-ask"), over = get("room-done"), end = get("room-end"), redo = get("room-again");
  let finish;
  function scene(at, state, hint) {
    const kept = room.contains(document.activeElement);
    ask.hidden = at !== "ask";
    over.hidden = redo.hidden = at === "ask";
    end.hidden = at !== "end";
    put("room-state", state);
    get("room-state").parentNode.classList.toggle("needs", at === "ask");
    put("room-hint", hint);
    if (kept) (at === "ask" ? get("room-deny") : redo).focus({ preventScroll: true });
  }
  function answer(how, says) {
    put("room-how", how);
    put("room-says", says);
    scene("over", "Working", "");
    finish = setTimeout(() => scene("end", "Ready", how === "Allowed" ? "Done, without leaving the chat." : "Nothing ran. Write the next prompt right there."), still() ? 0 : 900);
  }
  get("room-allow").addEventListener("click", () => answer("Allowed", RESULT));
  get("room-deny").addEventListener("click", () => answer("Denied", "Stopped. Write what Claude should do instead."));
  const open = () => { clearTimeout(finish); scene("ask", "Needs you", "Try it: allow it from the thread."); };
  redo.addEventListener("click", open);
  open();

  // ---------- the two choices ----------
  // The style sheet does the work. This tells people who can't see it that the steps below have changed.
  const chosen = (name) => document.querySelector(`[name=${name}]:checked`).nextElementSibling.textContent;
  for (const box of document.querySelectorAll(".board input")) {
    box.addEventListener("change", () => put("picked", `The steps below are for ${chosen("tool")} and ${chosen("place").replace("Your", "your")}.`));
  }

  // ---------- copying ----------
  const settling = new WeakMap(); // the timer that clears a button's message
  // Says what happened next to the button. A success is green, with a check mark, and clears itself; anything else stays.
  function report(button, note, text, copied) {
    const glyph = button.querySelector("use");
    const icon = glyph.dataset.icon || (glyph.dataset.icon = glyph.getAttribute("href"));
    clearTimeout(settling.get(button));
    put(note, text);
    get(note).classList.toggle("well", copied);
    button.classList.toggle("copied", copied);
    glyph.setAttribute("href", copied ? "#i-tick" : icon);
    if (copied) settling.set(button, setTimeout(() => report(button, note, "", false), 2400));
  }
  async function toClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false; // no permission, or a page served without HTTPS
    }
  }
  // The text that can be seen, without what belongs to another choice.
  const shownText = (node) => [...node.childNodes].map((n) => (n.nodeType === 3 ? n.data : n.getClientRects().length ? shownText(n) : "")).join("");
  for (const button of document.querySelectorAll("[data-copy]")) {
    const source = get(button.dataset.copy), note = `${button.dataset.copy}-note`;
    button.hidden = false;
    button.addEventListener("click", async () => {
      if (await toClipboard(shownText(source))) return report(button, note, button.dataset.done, true);
      const range = document.createRange(), selection = getSelection();
      range.selectNodeContents(source);
      selection.removeAllRanges();
      selection.addRange(range);
      report(button, note, "Couldn’t copy. The text is selected: use Copy on your device.", false);
    });
  }

  // ---------- sending the install link to the computer ----------
  // Always the page's own published address, never this visit's: no query string, no fragment from elsewhere.
  const share = get("share"), url = share.dataset.url;
  const native = typeof navigator.share === "function";
  if (!native) put("share-label", "Copy install link");
  share.hidden = false;
  share.addEventListener("click", async () => {
    if (native) {
      try {
        await navigator.share({ title: "Install slash-rc", url });
        return;
      } catch (e) {
        if (e.name === "AbortError") return; // closed the sheet
      }
    }
    const copied = await toClipboard(url);
    report(share, "share-note", copied ? "Install link copied." : url, copied);
  });
})();

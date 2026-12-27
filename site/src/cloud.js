
// A walkthrough of how Cloud pairing is planned to work, with each button on the device where you would use it. It is a
// teaching example: the number is made up, no device is involved, and nothing here takes part in real pairing.
(() => {
  "use strict";
  const get = (id) => document.getElementById(`walk-${id}`);
  const PROMPT = "[phone] Run the tests, and push if they pass.", REPLY = "All 12 tests pass, and the branch is pushed.";
  // `then` lists the buttons of a step and where each leads. The first one is the way on, and takes the keyboard's focus.
  const STEPS = {
    start: { n: 1, title: "Scan a one-time code", text: "The planned command shows a QR code in your session. It lets in one phone, within ten minutes.", typed: "/slash-rc cloud", pc: "Scan with your phone’s camera. Works once.", ph: "Point the camera at the code.", then: { scan: "number" } },
    number: { n: 2, title: "Type the phone’s number", text: "Your phone shows six digits and you type them on your computer, so only the phone in your hand gets in. Three wrong tries cancel the code.", typed: "/slash-rc confirm", pc: "Type the number your phone shows.", ph: "Type this number on your computer.", then: { type: "connected", cancel: "cancelled" } },
    cancelled: { n: 2, title: "Nothing was paired", text: "That code no longer works, and the phone has no access. To pair a phone, start again on your computer.", typed: "/slash-rc confirm", pc: "Pairing cancelled.", ph: "Not paired.", then: { restart: "start" } },
    connected: { n: 3, title: "The same session, on any network", text: "Both sides can read it. The relay in between only passes along text that it can’t open.", typed: PROMPT, pc: REPLY, ph: REPLY, then: { close: "closed", unpair: "unpaired" } },
    closed: { n: 3, title: "Your session keeps going", text: "The phone app is closed, and Claude Code works on at your computer. Open the app and it connects again by itself.", typed: PROMPT, pc: REPLY, ph: "App closed.", then: { open: "back", unpair: "unpaired" } },
    back: { n: 3, title: "Right where you left off", text: "Your computer knows this phone, so there was nothing to scan. You can cut it off at any time, even after losing it.", typed: PROMPT, pc: REPLY, ph: REPLY, then: { unpair: "unpaired", close: "closed" } },
    unpaired: { n: 3, title: "That phone is cut off", text: "The session goes on at your computer. To get back in, the phone needs a new code and a new number.", typed: "/slash-rc cloud", pc: "Phone unpaired.", ph: "This phone was unpaired on the computer.", then: { restart: "start" } },
  };
  const walk = document.getElementById("walk"), buttons = ["scan", "open", "close", "type", "cancel", "unpair", "restart"];
  let at = "start";
  function go(next) {
    const s = STEPS[next], kept = walk.contains(document.activeElement);
    at = walk.dataset.at = next;
    get("step").textContent = `Simulation, step ${s.n} of 3`;
    get("title").textContent = s.title;
    get("text").textContent = s.text;
    get("typed").textContent = s.typed;
    get("pc").textContent = s.pc;
    get("ph").textContent = s.ph;
    for (const name of buttons) get(name).hidden = !(name in s.then);
    if (kept) get(Object.keys(s.then)[0]).focus({ preventScroll: true }); // the pressed button may be gone
  }
  for (const name of buttons) get(name).addEventListener("click", () => { if (STEPS[at].then[name]) go(STEPS[at].then[name]); });
  get("scan").hidden = false;
})();

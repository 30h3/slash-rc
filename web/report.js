// Telling whoever runs this slash-rc Cloud about somebody: a mail that the person writes and sends themselves, in the program that they have for that. The app sends nothing.
// An app that was built without an address for it (tools/build-app.mjs, --contact) has none of this: what is reported goes to who runs the service, and to nobody else.
import { reportTo } from "./guest.js";
import { b, button, p, quiet, renew, status } from "./leaf.js";
import { announce, el, sheet } from "./ui.js";

export class Report {
  // people: see people.js. contact: the address, or nothing.
  constructor(people, contact) {
    Object.assign(this, { people, contact, name: "", problem: "" });
    if (!contact) return;
    this.one = sheet("reports");
    this.mail = el("a", { class: "btn primary lg", href: "#" }, "Write a mail");
    this.copy = button("Copy the address", () => this.copies());
    this.block = el("section", { class: "sheet-part", hidden: true });
    this.one.body.append(p("Tell us what happened, and we'll look into it and answer you. We can't read sessions or suggestions, so we know only what you write."),
      el("div", { class: "typed" }, this.mail, quiet("It opens with the user names filled in. Nothing is sent until you send it.")),
      el("div", { class: "typed sheet-part" }, quiet("No mail on this phone? Write to this address from anywhere, and say whom it is about."), el("p", { class: "address" }, b(contact)), this.copy),
      this.block);
    this.one.dialog.addEventListener("close", () => { if (!this.one.dialog.open) this.name = ""; });
  }

  // name: a user name.
  open(name) {
    Object.assign(this, { name, problem: "" });
    this.copy.textContent = "Copy the address";
    this.one.head(`Report @${name}`);
    this.draw();
    this.one.open();
    this.people.load(); // whether they are blocked already
  }

  async copies() {
    try {
      await navigator.clipboard.writeText(this.contact);
      this.copy.textContent = "Copied";
      announce("Copied");
    } catch {
      this.copy.textContent = "Couldn't copy it. Hold the address to select it"; // the address stands above
      announce("Couldn't copy it.");
    }
  }

  draw() {
    if (!this.name) return;
    const { name, people, problem } = this, { data, failed, signedIn } = people, has = (all) => !!all?.some((x) => x.name === name);
    this.mail.href = reportTo(this.contact, name, signedIn ? people.handle : "");
    const is = !signedIn ? "out" : !data ? (failed ? "failed" : "asks") : has(data.blocked) ? "blocked" : has(data.people) || has(data.asks) ? "can" : "none";
    this.block.hidden = is === "none"; // the service blocks only whom somebody is connected with, or who asks to be
    renew(this.block, JSON.stringify([name, is, failed, problem]), () => [
      is !== "out" && el("h3", { tabindex: "-1" }, `Block @${name} as well`),
      is === "out" ? quiet(`To block ${name} as well, sign in to your account, under Connections.`)
        : is === "asks" ? status("Asking the account service…")
          : is === "failed" ? [el("p", { class: "error", role: "alert" }, failed), button("Try again", () => { people.failed = ""; people.load(); this.draw(); })]
            : is === "blocked" ? p(`@${name} is blocked.`)
              : is === "can" && [quiet("That ends what you two share now, and they can't ask you again. They aren't told."), problem && el("p", { class: "error", role: "alert" }, problem), this.key = button("Block", () => this.blocks(name), "danger")],
    ]);
    if (is !== "can") return;
    for (const what of ["aria-disabled", "aria-busy"]) people.busy ? this.key.setAttribute(what, "true") : this.key.removeAttribute(what); // the same button, which has the focus
  }

  blocks(name) {
    if (this.people.busy) return;
    this.problem = "";
    this.people.blocks({ name }, (words, bad) => {
      if (bad) this.problem = words;
      else announce(`@${name} is blocked.`);
    });
  }
}

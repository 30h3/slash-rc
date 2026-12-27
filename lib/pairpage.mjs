// The QR code on this computer: in the terminal, and on a page only this user can read. Neither is ever served over the
// network, because the link in the code carries the pairing key.
import fs from "node:fs";
import path from "node:path";
import { P } from "./paths.mjs";
import { encode, toSvg, toTerminal } from "./qr.mjs";

export class PairPage {
  constructor(file) {
    this.file = path.join(P.home, file);
    this.timer = null;
  }

  write({ url, expires, title, lead, after }) {
    const qr = encode(url, { ecl: "M" });
    const until = new Date(expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · slash-rc</title><style>
:root{color-scheme:dark}body{margin:0;background:#121110;color:#eeeae4;font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
main{max-width:460px;margin:0 auto;padding:40px 24px}h1{font-size:20px;font-weight:600;margin:0 0 8px}p{margin:0 0 12px;color:#a49d93}b{color:#eeeae4;font-weight:600}
.qr{background:#fff;border-radius:8px;padding:8px;margin:20px 0;max-width:300px}.qr svg{display:block;width:100%;height:auto}
code{font:12px/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:#a49d93;word-break:break-all}
button{font:inherit;min-height:44px;padding:8px 14px;border-radius:8px;border:1px solid #3a3631;background:#2a2724;color:#eeeae4;cursor:pointer}
button:focus-visible{outline:2px solid #f4b25a;outline-offset:2px}
</style></head><body><main>
<h1>${title}</h1>
<p>${lead}</p>
<div class="qr">${toSvg(qr, { border: 2 })}</div>
<p>The code works once and expires at <b>${until}</b>. ${after}</p>
<p><code id="pair-link">${url}</code></p>
<p><button type="button" id="copy-pair">Copy pairing link</button></p>
<p>Opened slash-rc from your Home Screen and it says it isn't paired? Paste this link there.</p>
</main><script>
const b=document.getElementById("copy-pair"),l=document.getElementById("pair-link");
b.onclick=async()=>{try{await navigator.clipboard.writeText(l.textContent);b.textContent="Copied"}catch{const r=document.createRange();r.selectNodeContents(l);const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent="Selected. Press copy"}};
</script></body></html>`;
    fs.writeFileSync(this.file, html, { mode: 0o600 });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.remove(), Math.max(0, expires - Date.now()));
    this.timer.unref?.();
    return { page: this.file, link: url, terminalQr: toTerminal(qr) };
  }

  remove() {
    clearTimeout(this.timer);
    fs.rmSync(this.file, { force: true });
  }
}

// The probes: small scripts run with kubectl exec inside a pod, trying many connections at once.
// Each line of output is "id|open|detail", "id|refused|detail" or "id|error|detail", and a last "end|" proves it finished.

// "kubernetes.default.svc.cluster.local", as the DNS question it is on the wire. Any answer counts, even "no such name".
const DNS = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...["kubernetes", "default", "svc", "cluster", "local"].map((l) => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0, 0, 1, 0, 1])]);
const octal = (buf) => [...buf].map((b) => "\\" + b.toString(8).padStart(3, "0")).join("");

// For any image with a shell and nc: BusyBox or Alpine, so the real nginx and Traefik pods as well as the probe pods.
const SH = `
W=2
p() {
  case $2 in
    tcp)
      if o=$(nc -v -z -w $W "$3" "$4" 2>&1); then r="open|"; else
        case $o in
          "" | *[Rr]efused* | *"imed out"* | *nreachable* | *"No route"* | *prohibited* | *"in progress"*) r="refused|" ;;
          *) r="error|$o" ;;
        esac
      fi ;;
    udp) n=$(printf hostname | nc -u -w $W "$3" "$4" 2>/dev/null | wc -c); [ "$n" -gt 0 ] && r="open|" || r="refused|" ;;
    dns) n=$(printf '${octal(DNS)}' | nc -u -w $W "$3" "$4" 2>/dev/null | wc -c); [ "$n" -gt 12 ] && r="open|" || r="refused|" ;;
    ping)
      o=$(ping -c 1 -W $W "$3" 2>&1)
      case $o in
        *" bytes from "*) r="open|" ;;
        *"100% packet loss"* | *"ermission denied"* | *"not permitted"* | *nreachable*) r="refused|" ;;
        *) r="error|$(echo $o | cut -c 1-80)" ;;
      esac ;;
    http)
      o=$(printf "$5" | nc -w $W "$3" "$4" 2>/dev/null | head -n 1 | tr -d '\\r')
      case $o in "HTTP/1.1 "*) r="open|\${o#HTTP/1.1 }" ;; "") r="refused|" ;; *) r="error|$o" ;; esac ;;
  esac
  echo "$1|$r"
}
`;
export const shellScript = (list) => `${SH}${list.map((p) => `p ${p.id} ${p.kind} '${p.host}' ${p.port} '${p.request || ""}' &`).join("\n")}\nwait\necho 'end|'\n`;

// The same for the relay's image, which has Node and nothing else.
export const nodeScript = (list) => `
const net = require("net"), dgram = require("dgram"), dns = Buffer.from("${DNS.toString("hex")}", "hex");
const list = ${JSON.stringify(list.map(({ id, kind, host, port, request }) => ({ id, kind, host, port, request })))};
const say = (id, r, d = "") => console.log(id + "|" + r + "|" + d);
const tcp = ({ id, host, port }) => new Promise((end) => {
  let r = ["refused"]; const s = net.connect({ host, port }), t = setTimeout(() => s.destroy(), 2000);
  s.on("connect", () => { r = ["open"]; s.destroy(); });
  s.on("error", (e) => { if (!/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EACCES|EPERM/.test(e.code)) r = ["error", e.code]; });
  s.on("close", () => { clearTimeout(t); say(id, ...r); end(); });
});
const udp = ({ id, kind, host, port }) => new Promise((end) => {
  let r = ["refused"]; const s = dgram.createSocket(host.includes(":") ? "udp6" : "udp4"), t = setTimeout(() => s.close(), 2000);
  s.on("message", () => { r = ["open"]; s.close(); }); s.on("error", () => s.close());
  s.on("close", () => { clearTimeout(t); say(id, ...r); end(); });
  s.send(kind === "dns" ? dns : "hostname", port, host, (e) => { if (e && !/EHOSTUNREACH|ENETUNREACH|EACCES|EPERM|ECONNREFUSED/.test(e.code)) r = ["error", e.code]; });
});
Promise.all(list.map((p) => (p.kind === "tcp" ? tcp : udp)(p))).then(() => console.log("end|"));
`;

// Raw requests, so the same bytes work from every pod. \\r\\n is for printf.
export const get = (host, path) => `GET ${path} HTTP/1.1\\r\\nHost: ${host}\\r\\nConnection: close\\r\\n\\r\\n`;
export const upgrade = (host, origin) => `GET /v1 HTTP/1.1\\r\\nHost: ${host}\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\nSec-WebSocket-Version: 13\\r\\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\\r\\nSec-WebSocket-Protocol: slash-rc.v1\\r\\nOrigin: ${origin}\\r\\n\\r\\n`;

export function parse(out) {
  const results = new Map(out.split("\n").filter((l) => l.includes("|")).map((l) => { const [id, got, ...rest] = l.split("|"); return [id, { got, detail: rest.join("|") }]; }));
  return results.has("end") ? results : null; // half a run is no run
}

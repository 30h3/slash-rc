// Where a phone can't reach this computer directly, whoever types /slash-rc hears that, and what works instead.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { lanAddresses, lanSubnets, preferredHost } from "../lib/net.mjs";
import { inWorkspace } from "../lib/local.mjs";
import { fromAfar, howFar, outOfReach, where, why } from "../lib/where.mjs";
import { Daemon, NO_CLOUD, ROOT, freePort, tempDir } from "./support/daemon.mjs";
import { notSetUp } from "../lib/cloud/public.mjs";
import { base, find, run } from "./support/hook.mjs";
import { Tool } from "./support/tool.mjs";

const v4 = (address, netmask = "255.255.255.0") => [{ address, netmask, family: "IPv4", internal: false }];
const v6 = (address) => ({ address, netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false });
const lo = [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true }];
const HOME = { lo, eth0: v4("192.168.1.20") };
const PODS = "# Kubernetes-managed hosts file.\n127.0.0.1\tlocalhost\n10.42.0.7\tatlas-7c9\n";
const CPU = "processor\t: 0\nmodel name\t: Example hypervisor 7\nflags\t\t: fpu vme de hypervisor_x lahf_lm\nvmx flags\t: vnmi hypervisor\n\n";
// A computer with nothing special about it, unless `how` says so.
const at = ({ nets = HOME, workspace, hosts = "127.0.0.1 localhost\n", firmware = {}, cpu = CPU, files = [], release = "7.1.0-generic", pairFrom } = {}) => {
  const w = where({ pairFrom, nets, workspace, hosts: () => hosts, release, read: (f) => firmware[f] || "", cpu: () => cpu, exists: (f) => files.includes(f) });
  return [w.reach, w.what].filter(Boolean).join(" ");
};

test("a computer at home, also with a VPN or with containers", () => {
  assert.equal(at(), "home");
  assert.equal(at({ nets: { ...HOME, tailscale0: v4("100.101.102.103"), docker0: v4("172.17.0.1"), "br-0123456789ab": v4("172.18.0.1"), virbr0: v4("192.168.122.1") } }), "home");
  assert.equal(at({ nets: { lo0: lo, en0: v4("10.0.0.7"), utun3: v4("10.8.0.2") } }), "home");
  for (const bridge of ["br-lan", "br0", "vmbr0", "bridge0"]) assert.equal(at({ nets: { lo, [bridge]: v4("192.168.1.2") } }), "home", bridge);
  assert.equal(at({ firmware: { sys_vendor: "Microsoft Corporation", product_name: "Surface Laptop 7", chassis_asset_tag: "2137-1234" } }), "home");
});

// Linux writes down which way leads out: name, network, gateway, …, mask, in hexadecimal and backwards.
const way = (name, network = "00000000", mask = "00000000") => `${name}\t${network}\t0101A8C0\t0003\t0\t0\t425\t${mask}\t0\t0\t0\n`;
const ways = (...all) => `Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n${all.join("")}`;

test("a home server that has its own address on a bridge for containers: known by the way out that leads over it", (t) => {
  const read = fs.readFileSync;
  let routes = ways();
  t.mock.method(fs, "readFileSync", (file, ...more) => (file === "/proc/net/route" ? routes : read(file, ...more)));
  for (const bridge of ["lxdbr0", "lxcbr0", "incusbr0", "virbr1", "br-0123456789ab"]) {
    const nets = { lo, [bridge]: v4("192.168.1.2") }, own = way(bridge, "0001A8C0", "00FFFFFF");
    for (const none of [ways(), ways(own), ways(own, way("eth0")), ways(own, way(bridge, "00000000", "00000080"))]) {
      routes = none;
      assert.deepEqual([at({ nets }), lanSubnets(nets)], ["none apart", []], `${bridge}: ${none}`);
    }
    routes = ways(way(bridge), own);
    assert.deepEqual([at({ nets }), lanSubnets(nets)], ["home", ["192.168.1.0/24"]], bridge);
  }
});

test("a server, by what its maker or its only address says", () => {
  for (const f of [
    { sys_vendor: "Amazon EC2\n" }, { sys_vendor: "Xen", bios_version: "4.11.amazon" }, { sys_vendor: "DigitalOcean" }, { sys_vendor: "Hetzner" }, { sys_vendor: "Vultr" }, { sys_vendor: "Google", product_name: "Google Compute Engine" },
    { sys_vendor: "Akamai" }, { sys_vendor: "Linode" }, { sys_vendor: "NWCS" }, { sys_vendor: "Scaleway" }, { sys_vendor: "Tencent Cloud", product_name: "CVM" }, { sys_vendor: "Tilaa" }, { sys_vendor: "UpCloud" },
    { sys_vendor: "Microsoft Corporation", product_name: "Virtual Machine", chassis_asset_tag: "7783-7084-3265-9085-8269-3286-77" }, { product_name: "Alibaba Cloud ECS" }, { chassis_asset_tag: "OracleCloud.com" }, { product_name: "OpenStack Compute" },
  ]) assert.equal(at({ firmware: f, nets: { lo, eth0: v4("172.31.4.5") } }), "none server", JSON.stringify(f));
  assert.equal(at({ nets: { lo, eth0: v4("8.8.8.8") } }), "none public");
  assert.equal(at({ nets: { lo, eth0: v4("8.8.8.8"), docker0: v4("172.17.0.1"), tailscale0: v4("100.101.102.103") } }), "none public", "what is for its containers alone is no home network, and neither is a VPN");
});

test("a workspace in the cloud, a container in a cluster, and no network at all", () => {
  assert.equal(at({ workspace: true }), "none workspace");
  for (const [env, is] of [[{ CODESPACES: "true" }, true], [{ CODESPACES: "false" }, false], [{ GITPOD_WORKSPACE_ID: "x" }, true], [{ CLAUDE_CODE_REMOTE: "true" }, true], [{ CLAUDE_CODE_REMOTE: "false" }, false], [{ KUBERNETES_SERVICE_HOST: "10.96.0.1" }, false], [{}, false]]) assert.equal(inWorkspace(env), is, JSON.stringify(env));
  assert.equal(at({ hosts: PODS }), "none pod");
  assert.equal(at({ hosts: PODS.replace("file.", "file (host network).") }), "home", "it has the network of its computer");
  assert.equal(at({ nets: { lo } }), "none offline");
  assert.equal(at({ nets: { lo, en0: [...v4("169.254.7.7", "255.255.0.0"), v6("fe80::1")], utun0: [v6("fe80::2")] } }), "none offline", "addresses that a computer gives itself");
  // Somebody who is online doesn't hear that they aren't. Only over a VPN, out of a container without rights, in a virtual machine of OrbStack's, with IPv6 alone:
  for (const nets of [{ tailscale0: v4("100.101.102.103") }, { tap0: v4("10.0.2.100") }, { eth0: v4("198.19.249.3") }, { eth0: [v6("fd00::7")] }]) assert.equal(at({ nets: { lo, ...nets } }), "none apart", JSON.stringify(nets));
});

test("where it could be either, a code is shown, and a sentence more", () => {
  assert.equal(at({ nets: { lo, eth0: v4("8.8.8.8"), eth1: v4("10.0.0.2") } }), "doubt open");
  assert.equal(at({ files: ["/.dockerenv"] }), "doubt container");
  assert.equal(at({ files: ["/run/.containerenv"] }), "doubt container");
  assert.equal(at({ release: "6.6.87.2-microsoft-standard-WSL2" }), "doubt wsl");
  for (const flags of ["fpu vme hypervisor lahf_lm", "fpu hypervisor"]) assert.equal(at({ cpu: `processor\t: 0\nflags\t\t: ${flags}\nbugs\t\t:\n` }), "doubt machine", "its maker's name is none that anybody knows, or there is no firmware");
  for (const firmware of [{ sys_vendor: "QEMU\n" }, { sys_vendor: "VMware, Inc." }, { sys_vendor: "innotek GmbH" }, { sys_vendor: "Microsoft Corporation", product_name: "Virtual Machine" }, { sys_vendor: "Parallels International GmbH." }, { sys_vendor: "Apple Inc.", product_name: "Apple Virtualization Generic Platform" }]) {
    assert.equal(at({ firmware }), "doubt machine", JSON.stringify(firmware));
  }
});

test("whoever has set pairFrom knows better, and gets an address that is in it", () => {
  const nets = { lo, eth0: v4("8.8.8.8"), tailscale0: v4("100.101.102.103", "255.255.255.255") }, pairFrom = ["100.64.0.0/10"];
  assert.equal(at({ nets, workspace: true, hosts: PODS, pairFrom }), "home");
  assert.equal(at({ nets: { lo, eth0: nets.eth0 }, pairFrom }), "none pairFrom", "with the VPN off there is nothing to open");
  assert.equal(at({ workspace: true, pairFrom }), "doubt pairFrom", "their phone may be in another part of the network at home");
  assert.equal(at({ nets: { lo }, pairFrom }), "none offline");
  assert.equal(at({ nets: { lo }, pairFrom: ["127.0.0.0/8"] }), "home", "a phone that is a program on this computer");
  assert.equal(preferredHost(pairFrom, nets).address, "100.101.102.103");
  // The phones of the house are on another network, and this computer has an address of its own on the internet: both go into the setting.
  const own = { nets: { lo, eth0: v4("8.8.8.8") }, pairFrom: ["10.0.0.0/8", "8.8.8.8"] };
  assert.deepEqual([at(own), preferredHost(own.pairFrom, own.nets).address], ["home", "8.8.8.8"]);
  assert.equal(preferredHost([], nets).address, "127.0.0.1");
  assert.equal(preferredHost(["192.168.0.0/16", "100.64.0.0/10"], { ...HOME, ...nets, eth0: HOME.eth0 }).address, "192.168.1.20", "the one at home, if it is in there too");
  assert.equal(preferredHost(["203.0.113.0/24"], HOME).address, "192.168.1.20");
});

test("networks for this computer's own containers are nobody's home: no address from there, and nobody pairs from there", () => {
  const inside = { docker0: v4("172.17.0.1", "255.255.0.0"), "br-0123456789ab": v4("172.18.0.1"), cni0: v4("10.42.0.1"), "flannel.1": v4("10.42.0.0"), cali0a1b2c3d4e5: v4("10.42.0.2"), veth12ab: v4("172.19.0.1"), podman0: v4("10.88.0.1"), virbr0: v4("192.168.122.1"), lxcbr0: v4("10.0.3.1"), lxdbr0: v4("10.1.2.1"), incusbr0: v4("10.1.3.1") };
  assert.deepEqual(lanAddresses(inside), []);
  assert.deepEqual(lanSubnets(inside), []);
  assert.deepEqual(lanSubnets({ ...inside, ...HOME }), ["192.168.1.0/24"]);
});

test("nor is a VPN: a phone there may use the app, and doesn't pair", () => {
  for (const name of ["utun4", "tun0", "tap0", "wg0", "wt0", "tailscale0", "nebula1", "nordlynx", "proton0", "CloudflareWARP", "cscotun0", "gpd0", "ham0", "ztabcdefgh", "feth1234", "ipsec0", "ppp0"]) {
    assert.deepEqual(lanSubnets({ [name]: v4("10.8.0.2"), ...HOME }), ["192.168.1.0/24"], name);
  }
});

test("a session that somebody uses from somewhere on the internet", () => {
  assert.equal(fromAfar({ SSH_CONNECTION: "8.8.8.8 50000 172.31.4.5 22" }), true);
  assert.equal(fromAfar({ SSH_CONNECTION: "192.168.1.9 50000 192.168.1.20 22" }), false);
  assert.equal(fromAfar({ SSH_CONNECTION: "100.101.102.103 50000 100.101.102.104 22" }), false, "over a VPN their phone can be on it as well");
  assert.equal(fromAfar({}), false);
});

test("what is said names only what there is", () => {
  const bare = outOfReach("server", "$slash-rc", { open: null }), all = outOfReach("server", "/slash-rc", { cloud: true, chats: ["discord", "slack"] });
  assert.ok(bare.some((l) => /^- \$slash-rc slack: a chat app, without Cloud\. The same with teams, gchat, discord and telegram\.$/.test(l)), bare.join("\n"));
  assert.ok(!bare.some((l) => /\$slash-rc cloud/.test(l)));
  assert.match(bare.at(-2), /^- Not from here: the slash-rc app on your phone without a VPN\. .* no public service yet\.$/);
  assert.match(outOfReach("server", "$slash-rc", { open: { relay: "wss://relay.example.org/v1", app: "https://app.example.org/", account: "https://account.example.org" } }).at(-2), /^- Not from here: the slash-rc app on your phone without a VPN\. That takes slash-rc Cloud, and its addresses in config\.json aren't complete\.$/, "once it's open, only half an address of one's own is in the way");
  assert.match(bare.at(-1), /^If that's wrong, set `pairFrom` in config\.json to the networks that your phone and this computer are on\./);
  assert.ok(!outOfReach("server", "/slash-rc", { said: true }).some((l) => /Not from here/.test(l)), "whoever has just been told that there is no Cloud doesn't hear it twice");
  assert.ok(!outOfReach("pairFrom", "/slash-rc").some((l) => /^If that's wrong/.test(l)), "they have set it");
  assert.deepEqual(all.filter((l) => /^- \/slash-rc/.test(l)), ["- /slash-rc cloud: the slash-rc app on your phone, through slash-rc Cloud.", "- /slash-rc discord: Discord, without Cloud.", "- /slash-rc slack: Slack, without Cloud."]);
  assert.deepEqual(outOfReach("offline", "/slash-rc", { cloud: true }), [why("offline")], "without a network nothing works");
  const once = "Once paired, your phone gets here on this network and over your own VPN. From anywhere else it takes";
  assert.equal(howFar({ reach: "home" }, "/slash-rc", { cloud: true }), `${once} /slash-rc cloud or a chat app, as in /slash-rc slack.`);
  assert.equal(howFar({ reach: "home" }, "/slash-rc"), `${once} a chat app, as in /slash-rc slack.`);
  assert.equal(howFar({ reach: "home" }, "/slash-rc", { chats: ["telegram"] }), `${once} /slash-rc telegram.`);
  assert.equal(howFar({ reach: "home" }, "/slash-rc", { cloud: true, chats: ["discord", "telegram"] }), `${once} /slash-rc cloud, /slash-rc discord or /slash-rc telegram.`);
  for (const [what, runs] of [["container", "in a container"], ["wsl", "in WSL"], ["machine", "in a virtual machine"]]) assert.equal(howFar({ reach: "doubt", what }, "/slash-rc"), `This runs ${runs}, so your phone may not get to it. Then it takes a chat app, as in /slash-rc slack.`);
  assert.equal(howFar({ reach: "doubt", what: "pairFrom" }, "/slash-rc"), "None of this computer's addresses is in `pairFrom`. Is the VPN on? Without it, it takes a chat app, as in /slash-rc slack.");
  assert.match(howFar({ reach: "doubt", what: "container" }, "/slash-rc", { afar: true }), /^If your phone isn't on the same network as this computer/);
  for (const how of [[{ reach: "doubt" }, "/slash-rc"], [{ reach: "home" }, "/slash-rc", { afar: true }], [undefined, "/slash-rc", { afar: true }]]) assert.match(howFar(...how), /^If your phone isn't on the same network as this computer, the code won't open there\. Then it takes a chat app/);
});

// ---- a session where no phone can reach it: it runs in a workspace in the cloud, as its own process can tell. The daemon has no such variables.

const AWAY = { CODESPACES: "true" };
const type = (d, words, env) => run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir, env }).done;
const cli = (d, env, ...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1", ...env } }, (e, out) => r({ code: e?.code || 0, out })); });
const shared = async (d) => (await d.call("GET", "/local/status")).sessions.map((s) => s.sid);

// Something of this process's own, such as a tool with an adapter in it, with these variables.
async function being(env, run) {
  const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const set = (all) => { for (const [k, v] of Object.entries(all)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  set(env);
  try { return await run(); } finally { set(was); }
}

test("in Claude Code: no code, nothing shared, and the words say why and what works", async (t) => {
  const d = await Daemon.start({ pairFrom: [], cloud: { relay: `ws://127.0.0.1:${await freePort()}/v1`, app: "https://app.example.invalid/" } });
  t.after(() => d.stop());
  for (const words of ["", "pair"]) {
    const { code, out: shown, err } = await type(d, words, AWAY);
    assert.deepEqual([code, shown, err], [0, "", ""], "no code in the terminal, and no trouble either");
    const { out } = await cli(d, AWAY, "skill", "atlas", words);
    assert.match(out, words ? /^slash-rc: there is no pairing code for this, because no phone could reach it\.\n/ : /^slash-rc: this session was NOT shared, because no phone could reach it\.\n/);
    assert.ok(out.includes(`${why("workspace")}\n`));
    assert.match(out, /\n- \/slash-rc cloud: the slash-rc app on your phone, through slash-rc Cloud\.\n- \/slash-rc slack: a chat app, without Cloud\./);
    assert.doesNotMatch(out, /http:|\[phone/);
  }
  assert.deepEqual(await shared(d), []);
  assert.deepEqual(fs.readdirSync(d.dir).filter((f) => /^pair/.test(f)), [], "nor a page with one");
  assert.match((await cli(d, AWAY, "skill", "atlas", "status")).out, new RegExp(`OFF for this session\\. ${why("workspace").replace(/[.?]/g, "\\$&")} ·`));
  // In a terminal, and for whoever asks for a code without having looked before.
  assert.match((await cli(d, AWAY, "status")).out, /^slash-rc \S+ · A phone can't reach this session directly/);
  const pair = await cli(d, AWAY, "pair");
  assert.deepEqual([pair.code, pair.out.split("\n")[0]], [1, why("workspace")]);
  await being(AWAY, () => assert.rejects(d.call("POST", "/local/pair", { sid: "atlas" }), { message: why("workspace") }));
});

test("a session that is shared somewhere else isn't said not to be", async (t) => {
  const d = await Daemon.start({ pairFrom: [], cloud: { relay: `ws://127.0.0.1:${await freePort()}/v1`, app: "https://app.example.invalid/" } });
  t.after(() => d.stop());
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud", cwd: "/work/atlas", title: "atlas", transcript: "" });
  await type(d, "", AWAY);
  assert.match((await cli(d, AWAY, "skill", "atlas", "")).out, /^slash-rc: nothing was changed, because no phone could reach it\. It still is shared through slash-rc Cloud\.\n/);
  await type(d, "pair", AWAY);
  assert.match((await cli(d, AWAY, "skill", "atlas", "pair")).out, /^slash-rc: there is no pairing code for this, because no phone could reach it\.\n/);
  assert.deepEqual(await shared(d), ["atlas"]);
});

test("whoever asks for Cloud there without having it hears what works instead", async (t) => {
  const d = await Daemon.start({ pairFrom: [] }), x = await being(AWAY, () => new Tool(d));
  t.after(() => { x.share.hangUp(); return d.stop(); });
  await type(d, "cloud", AWAY);
  const { out } = await cli(d, AWAY, "skill", "atlas", "cloud"), lines = (await x.share.command("cloud")).lines;
  for (const said of [out, lines.join("\n")]) {
    assert.ok(said.startsWith(notSetUp()) || said.startsWith(`slash-rc: ${notSetUp()}`), said); // the same words before slash-rc's own service opens and after, for what they say
    assert.ok(said.includes(why("workspace")), said);
    assert.match(said, /\n- \/slash-rc slack: a chat app, without Cloud\./);
    assert.doesNotMatch(said, /Not from here|works on the home network|works without it/);
  }
  const home = await Daemon.start();
  t.after(async () => { await cli(home, {}, "stop"); await home.stop(); }); // a pass that is saved starts the daemon anew, and that one isn't ours to end
  await type(home, "cloud");
  assert.match((await cli(home, {}, "skill", "atlas", "cloud")).out, /\nTell the user this in one or two short lines\. \/slash-rc without "cloud" works on the home network/);
  assert.match((await cli(home, {}, "cloud", "invite", "rc1.abcdefghijkl.mnopqrstuvwxyz")).out, /^Saved\. It counts once the addresses of the relay and its app are in the "cloud" section/);
});

test("so it is with the daemon that this session has started itself, and no other session suffers from it", async (t) => {
  const d = { dir: tempDir() };
  fs.writeFileSync(path.join(d.dir, "config.json"), JSON.stringify({ port: await freePort(), bind: "127.0.0.1", cloud: NO_CLOUD }));
  t.after(() => cli(d, {}, "stop"));
  assert.equal((await type(d, "", AWAY)).out, "", "no code in the terminal");
  assert.match((await cli(d, AWAY, "skill", "atlas", "")).out, /^slash-rc: this session was NOT shared, because no phone could reach it\.\n/);
  assert.match((await cli(d, AWAY, "status")).out, /A phone can't reach this session directly: it runs in the cloud/);
  assert.doesNotMatch((await cli(d, {}, "status")).out, /it runs in the cloud/);
});

test("in another tool: the same, in its own words", async (t) => {
  const d = await Daemon.start({ pairFrom: [] }), x = await being(AWAY, () => new Tool(d, { harness: { id: "example", app: "Example Tool", who: "Example", command: "$slash-rc" } }));
  t.after(() => { x.share.hangUp(); return d.stop(); });
  const on = await x.share.command(""), pair = await x.share.command("pair");
  assert.deepEqual([on.lines[0], on.lines[1], on.qr, on.link], ["This session isn't shared.", why("workspace"), undefined, undefined]);
  assert.ok(on.lines.some((l) => l.startsWith("- $slash-rc slack: a chat app")));
  assert.deepEqual(pair.lines, ["There is no code for this.", ...on.lines.slice(1)]);
  assert.deepEqual(await shared(d), []);
  assert.deepEqual((await x.share.command("status")).lines.slice(0, 2), ["Remote control is off for this session.", why("workspace")]);
});

test("a phone that was let in before: shared, and said", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const p = await d.phone("My phone");
  p.close();
  await d.kill();
  d.config = { pairFrom: [] };
  await d.up();
  await type(d, "", AWAY);
  const { out } = await cli(d, AWAY, "skill", "atlas", "");
  assert.match(out, /^slash-rc: remote control is ON for this session\.\n/);
  assert.ok(out.includes(`- Right now it's out of a phone's reach: ${why("workspace")}\n`));
  assert.deepEqual(await shared(d), ["atlas"]);
  const x = await being(AWAY, () => new Tool(d));
  t.after(() => x.share.hangUp());
  assert.equal((await x.share.command("")).lines[1], why("workspace"));
});

test("with a code at home, one sentence says how far it reaches", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const near = "Once paired, your phone gets here on this network and over your own VPN. From anywhere else it takes a chat app, as in /slash-rc slack.", far = "If your phone isn't on the same network as this computer, the code won't open there. Then it takes a chat app, as in /slash-rc slack.";
  assert.equal((await type(d, "")).json.systemMessage.split("\n").at(-1), near);
  assert.equal((await type(d, "pair", { SSH_CONNECTION: "8.8.8.8 50000 192.168.1.20 22" })).json.systemMessage.split("\n").at(-1), far);
  assert.equal((await cli(d, {}, "pair")).out.trimEnd().split("\n").at(-1), near);
  assert.equal((await cli(d, { SSH_CONNECTION: "8.8.8.8 50000 192.168.1.20 22" }, "pair")).out.trimEnd().split("\n").at(-1), far);
  // In another tool it is the tool's own process that knows whether somebody is there from afar.
  const tool = (from) => being({ SSH_CONNECTION: from }, () => {
    const x = new Tool(d);
    t.after(() => x.share.hangUp());
    return x.share;
  });
  assert.equal((await (await tool(undefined)).command("")).lines.at(-1), near);
  assert.ok((await (await tool("8.8.8.8 50000 192.168.1.20 22")).command("pair")).lines.includes(far));
});

// ---- a real daemon, and the command line beside it, on a computer that has these interfaces and files.

const pretend = (nets, files = {}) => ({ NODE_OPTIONS: `--import=${pathToFileURL(path.join(ROOT, "test", "support", "pretend.mjs")).href}`, PRETEND: JSON.stringify({ nets: { lo, ...nets }, files }) });
const VPN = { tailscale0: v4("100.101.102.103", "255.255.255.255") }, RENTED = { eth0: v4("8.8.8.8", "255.255.255.0") };

test("the README's way for a server: with `pairFrom` set to the VPN, everything leads to the server's address there", async (t) => {
  const env = pretend({ ...RENTED, ...VPN }), d = await Daemon.start({ pairFrom: "100.64.0.0/10" }, { env }), x = new Tool(d), url = `http://100.101.102.103:${d.port}/`;
  t.after(() => { x.share.hangUp(); return d.stop(); });
  assert.deepEqual((await d.call("GET", "/local/status")).where, { reach: "home" });
  assert.equal((await d.call("POST", "/local/pair", {})).pairUrl.split("#")[0], url);
  assert.ok((await cli(d, env, "status")).out.split("\n")[0].endsWith(` · ${url}`));
  assert.ok((await cli(d, env, "skill", "atlas", "status")).out.includes(`App at home: ${url} ·`));
  assert.equal((await x.share.command("status")).lines[1], `At home: ${url} · 0 phones paired`);
});

test("with the VPN off there is no code, and with an address at home there is one, with the question whether it's on", async (t) => {
  for (const [nets, first] of [[RENTED, /^A phone can't reach this computer directly: none of its addresses is in `pairFrom`\. Is the VPN on\?$/], [{ eth0: HOME.eth0 }, /^Scan with your phone's camera/]]) {
    const env = pretend(nets), d = await Daemon.start({ pairFrom: ["100.64.0.0/10"] }, { env });
    t.after(() => d.stop());
    const { code, out } = await cli(d, env, "pair");
    assert.match(out.split("\n")[0], first);
    if (nets === RENTED) assert.deepEqual([code, /http:|If that's wrong/.test(out)], [1, false]);
    else assert.match(out.trimEnd().split("\n").at(-1), /^None of this computer's addresses is in `pairFrom`\. Is the VPN on\?/);
  }
});

test("a daemon goes by the computer's real files: the maker's name, a pod's own file, and the way out", async (t) => {
  const home = { eth0: HOME.eth0 }, on = async (nets, files) => {
    const d = await Daemon.start({ pairFrom: [] }, { env: pretend(nets, files) });
    t.after(() => d.stop());
    const { reach, what } = (await d.call("GET", "/local/status")).where;
    return [reach, what].filter(Boolean).join(" ");
  };
  assert.deepEqual(await Promise.all([
    on(home), on(home, { "/sys/class/dmi/id/sys_vendor": "Amazon EC2\n" }), on(home, { "/sys/class/dmi/id/product_name": "KVM\n" }), on(home, { "/etc/hosts": PODS }),
    on({ lxdbr0: v4("192.168.1.2") }), on({ lxdbr0: v4("192.168.1.2") }, { "/proc/net/route": ways(way("lxdbr0")) }),
  ]), ["home", "none server", "doubt machine", "none pod", "none apart", "home"]);
});

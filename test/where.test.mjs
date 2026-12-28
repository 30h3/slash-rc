// Where a phone can't reach this computer directly, whoever types /slash-rc hears that, and what works instead.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { lanAddresses, lanSubnets, preferredHost } from "../lib/net.mjs";
import { inWorkspace } from "../lib/local.mjs";
import { fromAfar, howFar, outOfReach, where, why } from "../lib/where.mjs";
import { Daemon, ROOT, freePort, tempDir } from "./support/daemon.mjs";
import { base, find, run } from "./support/hook.mjs";
import { Tool } from "./support/tool.mjs";

const v4 = (address, netmask = "255.255.255.0") => [{ address, netmask, family: "IPv4", internal: false }];
const lo = [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true }];
const HOME = { lo, eth0: v4("192.168.1.20") };
const PODS = "# Kubernetes-managed hosts file.\n127.0.0.1\tlocalhost\n10.42.0.7\tatlas-7c9\n";
// A computer with nothing special about it, unless `how` says so.
const at = ({ nets = HOME, workspace, hosts = "127.0.0.1 localhost\n", firmware = {}, files = [], release = "7.1.0-generic", pairFrom } = {}) => {
  const w = where({ pairFrom, nets, workspace, hosts: () => hosts, release, read: (f) => firmware[f] || "", exists: (f) => files.includes(f) });
  return [w.reach, w.what].filter(Boolean).join(" ");
};

test("a computer at home, also with a VPN, with containers, or as a virtual machine there", () => {
  assert.equal(at(), "home");
  assert.equal(at({ nets: { ...HOME, tailscale0: v4("100.101.102.103"), docker0: v4("172.17.0.1"), "br-0123456789ab": v4("172.18.0.1"), virbr0: v4("192.168.122.1") } }), "home");
  assert.equal(at({ nets: { lo0: lo, en0: v4("10.0.0.7"), utun3: v4("10.8.0.2") } }), "home");
  assert.equal(at({ nets: { lo, "br-lan": v4("192.168.1.2"), vmbr0: v4("192.168.1.3") } }), "home");
  for (const vm of [{ sys_vendor: "QEMU" }, { sys_vendor: "VMware, Inc." }, { sys_vendor: "Microsoft Corporation", chassis_asset_tag: "2137-1234" }, { sys_vendor: "innotek GmbH" }]) assert.equal(at({ firmware: vm }), "home", vm.sys_vendor);
});

test("a server, by what its maker or its only address says", () => {
  for (const f of [
    { sys_vendor: "Amazon EC2\n" }, { sys_vendor: "Xen", bios_version: "4.11.amazon" }, { sys_vendor: "DigitalOcean" }, { sys_vendor: "Hetzner" }, { sys_vendor: "Vultr" }, { sys_vendor: "Google", product_name: "Google Compute Engine" },
    { sys_vendor: "Microsoft Corporation", chassis_asset_tag: "7783-7084-3265-9085-8269-3286-77" }, { product_name: "Alibaba Cloud ECS" }, { chassis_asset_tag: "OracleCloud.com" }, { product_name: "OpenStack Compute" },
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
  assert.equal(at({ nets: { lo, eth0: v4("169.254.7.7", "255.255.0.0"), tailscale0: v4("100.101.102.103") } }), "none offline");
});

test("where it could be either, a code is shown, and a sentence more", () => {
  assert.equal(at({ nets: { lo, eth0: v4("8.8.8.8"), eth1: v4("10.0.0.2") } }), "doubt open");
  assert.equal(at({ files: ["/.dockerenv"] }), "doubt container");
  assert.equal(at({ files: ["/run/.containerenv"] }), "doubt container");
  assert.equal(at({ release: "6.6.87.2-microsoft-standard-WSL2" }), "doubt wsl");
});

test("whoever has set pairFrom knows better, and gets an address that is in it", () => {
  const nets = { lo, eth0: v4("8.8.8.8"), tailscale0: v4("100.101.102.103", "255.255.255.255") }, pairFrom = ["100.64.0.0/10"];
  assert.equal(at({ nets, workspace: true, hosts: PODS, pairFrom }), "home");
  assert.equal(preferredHost(pairFrom, nets).address, "100.101.102.103");
  assert.equal(preferredHost([], nets).address, "127.0.0.1");
  assert.equal(preferredHost(["192.168.0.0/16", "100.64.0.0/10"], { ...HOME, ...nets, eth0: HOME.eth0 }).address, "192.168.1.20", "the one at home, if it is in there too");
  assert.equal(preferredHost(["203.0.113.0/24"], HOME).address, "192.168.1.20");
});

test("networks for this computer's own containers are nobody's home: no address from there, and nobody pairs from there", () => {
  const inside = { docker0: v4("172.17.0.1", "255.255.0.0"), "br-0123456789ab": v4("172.18.0.1"), cni0: v4("10.42.0.1"), "flannel.1": v4("10.42.0.0"), veth12ab: v4("172.19.0.1"), podman0: v4("10.88.0.1") };
  assert.deepEqual(lanAddresses(inside), []);
  assert.deepEqual(lanSubnets(inside), []);
  assert.deepEqual(lanSubnets({ ...inside, ...HOME }), ["192.168.1.0/24"]);
});

test("a session that somebody uses from somewhere on the internet", () => {
  assert.equal(fromAfar({ SSH_CONNECTION: "8.8.8.8 50000 172.31.4.5 22" }), true);
  assert.equal(fromAfar({ SSH_CONNECTION: "192.168.1.9 50000 192.168.1.20 22" }), false);
  assert.equal(fromAfar({ SSH_CONNECTION: "100.101.102.103 50000 100.101.102.104 22" }), false, "over a VPN their phone can be on it as well");
  assert.equal(fromAfar({}), false);
});

test("what is said names only what there is", () => {
  const bare = outOfReach("server", "$slash-rc"), all = outOfReach("server", "/slash-rc", { cloud: true, chats: ["discord", "slack"] });
  assert.ok(bare.some((l) => /^- \$slash-rc slack: a chat app, without Cloud\. The same with teams, gchat, discord and telegram\.$/.test(l)), bare.join("\n"));
  assert.ok(!bare.some((l) => /\$slash-rc cloud/.test(l)));
  assert.match(bare.at(-1), /Not from here: the slash-rc app on your phone without a VPN/);
  assert.deepEqual(all.filter((l) => /^- \/slash-rc/.test(l)), ["- /slash-rc cloud: the slash-rc app on your phone, through slash-rc Cloud.", "- /slash-rc discord: Discord, without Cloud.", "- /slash-rc slack: Slack, without Cloud."]);
  assert.deepEqual(outOfReach("offline", "/slash-rc", { cloud: true }), [why("offline")], "without a network nothing works");
  assert.equal(howFar({ reach: "home" }, "/slash-rc", { cloud: true }), "It works on this network and over your own VPN. From anywhere else it takes /slash-rc cloud or a chat app, as in /slash-rc slack.");
  assert.equal(howFar({ reach: "home" }, "/slash-rc"), "It works on this network and over your own VPN. From anywhere else it takes a chat app, as in /slash-rc slack.");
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
    assert.equal((await type(d, words, AWAY)).out, "", "no code in the terminal");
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

test("so it is with the daemon that this session has started itself, and no other session suffers from it", async (t) => {
  const d = { dir: tempDir() };
  fs.writeFileSync(path.join(d.dir, "config.json"), JSON.stringify({ port: await freePort(), bind: "127.0.0.1" }));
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
  assert.ok((await x.share.command("status")).lines.includes(why("workspace")));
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
  const near = "It works on this network and over your own VPN. From anywhere else it takes a chat app, as in /slash-rc slack.", far = "If your phone isn't on the same network as this computer, the code won't open there. Then it takes a chat app, as in /slash-rc slack.";
  assert.equal((await type(d, "")).json.systemMessage.split("\n").at(-1), near);
  assert.equal((await type(d, "pair", { SSH_CONNECTION: "8.8.8.8 50000 192.168.1.20 22" })).json.systemMessage.split("\n").at(-1), far);
  assert.equal((await cli(d, {}, "pair")).out.trimEnd().split("\n").at(-1), near);
  // In another tool it is the tool's own process that knows whether somebody is there from afar.
  const tool = (from) => being({ SSH_CONNECTION: from }, () => {
    const x = new Tool(d);
    t.after(() => x.share.hangUp());
    return x.share;
  });
  assert.equal((await (await tool(undefined)).command("")).lines.at(-1), near);
  assert.ok((await (await tool("8.8.8.8 50000 192.168.1.20 22")).command("pair")).lines.includes(far));
});

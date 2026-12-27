// The Compose setups for one small server: what docs/cloud/self-hosting.md and hub/README.md say about them. Reads the files, starts nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { DEPLOY } from "../isolation/render.mjs";
import { LIMITS } from "../../relay/src/config.mjs";

const read = (f) => fs.readFileSync(path.join(DEPLOY, f), "utf8"), NO_ADDRESS = /\tlog \{\n\t\tformat filter \{\n\t\t\trequest delete\n/;
const compose = parse(read("compose/compose.yaml"), { merge: true }), { services, networks } = compose, company = parse(read("compose/hub.yaml"), { merge: true });

test("every container is locked down, and only Caddy is reachable", () => {
  assert.deepEqual([services, company.services].map((s) => Object.keys(s).sort()), [["app", "caddy", "relay"], ["caddy", "hub"]]);
  for (const [name, s] of [...Object.entries(services), ...Object.entries(company.services)]) {
    assert.equal(s.read_only, true, `${name} can't write to its own files`);
    assert.deepEqual(s.cap_drop, ["ALL"], name);
    assert.deepEqual(s.security_opt, ["no-new-privileges:true"], name);
    assert.ok(!s.privileged && !s.network_mode && !s.pid && !JSON.stringify(s.volumes || []).includes("docker.sock"), name);
    assert.ok(s.logging.options["max-size"] && s.logging.options["max-file"], `${name}'s log can't fill the disk`);
    if (name === "caddy") {
      assert.deepEqual(s.ports, ["80:80", "443:443"]);
      assert.match(s.image, /@sha256:[0-9a-f]{64}$/, "Caddy is pinned by digest, like the images we build");
      assert.equal(s.image, services.caddy.image);
    } else assert.equal(s.ports, undefined, `${name} has no port of its own on the server`);
    if (services[name] === s && name !== "caddy") {
      assert.deepEqual(s.networks, [`to-${name}`], `${name} shares a network with Caddy and nobody else`);
      assert.equal(networks[`to-${name}`].internal, true, `no way out from the ${name}`);
    }
  }
});

test("a company's hub: only Caddy gets to it, and it gets out to the chat apps", () => {
  const { services: { caddy, hub }, networks: nets } = company, config = fs.readFileSync(path.join(DEPLOY, "../hub/src/config.mjs"), "utf8");
  assert.deepEqual([caddy.networks, hub.networks, nets["to-hub"].internal, nets["to-chat"]], [["outside", "to-hub"], ["to-hub", "to-chat"], true, {}]);
  assert.equal(hub.environment.TRUSTED_PROXIES, nets["to-hub"].ipam.config[0].subnet);
  assert.notEqual(nets["to-hub"].ipam.config[0].subnet, networks["to-relay"].ipam.config[0].subnet, "a server may have both");
  assert.equal(hub.environment.CLIENT_IP_HEADER, "x-forwarded-for");
  for (const k of Object.keys(hub.environment)) assert.ok(k === "NODE_OPTIONS" || config.includes(`env.${k}`), `the hub knows ${k}`);
  assert.deepEqual(hub.volumes, [`state:${hub.environment.HUB_STATE}`], "what it has to remember outlives the container");
  assert.match(read("compose/hub.Caddyfile"), /admin off/);
  assert.match(read("compose/hub.Caddyfile"), NO_ADDRESS, "hub/README.md: Caddy writes down no address");
  assert.doesNotMatch(read("compose/hub.Caddyfile"), /trusted_proxies/);
});

test("the relay believes only its own network about addresses, and gets settings it knows", () => {
  const env = services.relay.environment;
  assert.equal(env.TRUSTED_PROXIES, networks["to-relay"].ipam.config[0].subnet);
  assert.equal(env.CLIENT_IP_HEADER, "x-forwarded-for");
  for (const k of Object.keys(env)) if (k.startsWith("LIMIT_")) assert.ok(k.slice(6) in LIMITS, k);
  assert.equal(env.LIMIT_BYTES_PER_SEC, `\${LIMIT_BYTES_PER_SEC:-${LIMITS.BYTES_PER_SEC}}`, "the relay's own default, unless .env says otherwise");
  assert.match(services.relay.mem_limit, /^256m$/);
  assert.doesNotMatch(read("compose/Caddyfile"), /9090|8081|trusted_proxies/, "the admin ports stay inside, and nobody is trusted about addresses");
  assert.match(read("compose/Caddyfile"), /admin off/);
  assert.match(read("compose/Caddyfile"), NO_ADDRESS, "docs/cloud/self-hosting.md and incidents.md say so");
});

test("the example has no values of anybody's, and the real ones stay out of the repository", () => {
  assert.deepEqual(read("compose/.env.example").split("\n").filter((l) => l && !l.startsWith("#")), ["APP_HOST=app.example.org", "RELAY_HOST=relay.example.org", "INVITE_PUBLIC_KEY="]);
  for (const f of ["deploy/compose/.env", "deploy/compose/config/admission.json"])
    assert.equal(execFileSync("git", ["check-ignore", f], { cwd: path.join(DEPLOY, ".."), encoding: "utf8" }).trim(), f);
});

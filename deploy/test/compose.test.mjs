// The Compose setup for one small server: what docs/cloud/self-hosting.md says about it. Reads the file, starts nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { DEPLOY } from "../isolation/render.mjs";
import { LIMITS } from "../../relay/src/config.mjs";

const read = (f) => fs.readFileSync(path.join(DEPLOY, f), "utf8");
const compose = parse(read("compose/compose.yaml"), { merge: true }), { services, networks } = compose;

test("every container is locked down, and only Caddy is reachable", () => {
  assert.deepEqual(Object.keys(services).sort(), ["app", "caddy", "relay"]);
  for (const [name, s] of Object.entries(services)) {
    assert.equal(s.read_only, true, `${name} can't write to its own files`);
    assert.deepEqual(s.cap_drop, ["ALL"], name);
    assert.deepEqual(s.security_opt, ["no-new-privileges:true"], name);
    assert.ok(!s.privileged && !s.network_mode && !s.pid && !JSON.stringify(s.volumes || []).includes("docker.sock"), name);
    assert.ok(s.logging.options["max-size"] && s.logging.options["max-file"], `${name}'s log can't fill the disk`);
    if (name !== "caddy") {
      assert.equal(s.ports, undefined, `${name} has no port of its own on the server`);
      assert.deepEqual(s.networks, [`to-${name}`], `${name} shares a network with Caddy and nobody else`);
      assert.equal(networks[`to-${name}`].internal, true, `no way out from the ${name}`);
    }
  }
  assert.deepEqual(services.caddy.ports, ["80:80", "443:443"]);
  assert.match(services.caddy.image, /@sha256:[0-9a-f]{64}$/, "Caddy is pinned by digest, like the images we build");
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
});

test("the example has no values of anybody's, and the real ones stay out of the repository", () => {
  assert.deepEqual(read("compose/.env.example").split("\n").filter((l) => l && !l.startsWith("#")), ["APP_HOST=app.example.org", "RELAY_HOST=relay.example.org", "INVITE_PUBLIC_KEY="]);
  for (const f of ["deploy/compose/.env", "deploy/compose/config/admission.json"])
    assert.equal(execFileSync("git", ["check-ignore", f], { cwd: path.join(DEPLOY, ".."), encoding: "utf8" }).trim(), f);
});

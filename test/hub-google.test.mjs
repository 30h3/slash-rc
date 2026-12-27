// hub/google.sh, which sets up a hub on Google Cloud, against a gcloud that isn't one: it notes what it is asked to do, remembers what was
// made, and answers as the real one is documented to.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ROOT, tempDir, until } from "./support/daemon.mjs";

const P = "example-hub-471508", FOLDER = `gs://${P}-slash-rc-hub`, HUB = `serviceAccount:slash-rc-hub@${P}.iam.gserviceaccount.com`, BUILD = `slash-rc-build@${P}.iam.gserviceaccount.com`;

// REFUSE: what it doesn't do, so many TIMES, and WHY. OTHER: another Chat app in the project.
const GCLOUD = `#!/bin/sh
cd "$OUT"
printf '%s\\n' "$*" >> log
case "$*" in *"$REFUSE"*)
  n=$(cat refused 2>/dev/null || echo 0)
  [ "$n" -ge "$TIMES" ] || { echo $((n + 1)) > refused; echo "$WHY" >&2; exit 1; };;
esac
has() { grep -qxF "$1" made 2>/dev/null || { echo "NOT_FOUND: $1" >&2; exit 1; }; }
make() { if grep -qxF "$1" made 2>/dev/null; then echo "ALREADY_EXISTS: $1" >&2; exit 1; fi; echo "$1" >> made; }
flag() { f=$1; shift; for a; do case "$a" in "$f="*) echo "\${a#*=}";; esac; done; }
case "$*" in
  "config get-value project") echo "$PROJECT";;
  "config get-value account") echo "$ACCOUNT";;
  *"chat-app-config describe --format=value(displayName)") if [ -e bot.json ]; then sed -n 's/^{"displayName": "\\([^"]*\\)".*/\\1/p' bot.json; else echo "$OTHER"; fi;;
  *"chat-app-config describe --format=value(interactiveFeatureConfig.allowlistedTestingPrincipals)") sed -n 's/.*TestingPrincipals": \\[\\(.*\\)\\],/\\1/p' bot.json | sed 's/", "/;/g; s/"//g';;
  *"chat-app-config update "*) cp "$(flag --config-file "$@")" bot.json;;
  *"get-authorization"*) echo service-1@gcp-sa-gsuiteaddons.iam.gserviceaccount.com;;
  "pubsub topics set-iam-policy slash-rc "*) cp "$5" queue.json;;
  "pubsub "*" describe "* | "iam service-accounts describe "*) has "$2 $4";;
  "pubsub "*" create "* | "iam service-accounts create "*) n=$4; [ "$1" = pubsub ] || n="$n@$PROJECT.iam.gserviceaccount.com"; make "$2 $n";;
  "storage buckets describe "*) has "bucket $4"; cat region | tr '[:lower:]' '[:upper:]';;
  "storage buckets create "*) make "bucket $4"; flag --location "$@" > region; mkdir -p bucket;;
  "storage cat "*) cat "bucket/\${3##*/}";;
  "storage cp gs://"*) cp bucket/*.json "$4";;
  "storage cp "*) cp "$3" "bucket/\${4##*/}";;
  "storage rm "*) rm "bucket/\${3##*/}";;
  "projects describe "*) echo 1234567890;;
  "run services describe "*) has service;;
  "run deploy "*) grep -qxF service made || echo service >> made; rm -rf source; cp -R "$(flag --source "$@")" source;;
  "logging sinks describe _Default") echo "name: _Default"; grep '^exclusion ' made | sed 's/^exclusion /  name: /';;
  "logging sinks update _Default --add-exclusion=name="*) n=\${5#--add-exclusion=name=}; make "exclusion \${n%%,*}"; echo "Updated.";;
  "logging read "*) echo "Google doesn't let it read the queue.";;
esac`;

// What somebody has in Cloud Shell. Each run goes on with what the last one left.
function shell(t) {
  const dir = tempDir("rc-google-"), bin = path.join(dir, "bin"), out = path.join(dir, "out"), log = path.join(out, "log");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const d of [bin, out]) fs.mkdirSync(d);
  for (const [name, text] of Object.entries({ gcloud: GCLOUD, sleep: "#!/bin/sh", curl: "#!/bin/sh\necho \"$*\" >> \"$OUT/asked\"\necho \"$HEALTH\"", node: `#!/bin/sh\nexec "${process.execPath}" "$@"` })) fs.writeFileSync(path.join(bin, name), `${text}\n`, { mode: 0o755 });
  const read = (name) => (fs.existsSync(path.join(out, name)) ? fs.readFileSync(path.join(out, name), "utf8") : "");
  return {
    out, read,
    async run(args = [], { types = "", ...env } = {}) {
      for (const f of [log, path.join(out, "refused")]) fs.rmSync(f, { force: true });
      const child = spawn("bash", [path.join(ROOT, "hub/google.sh"), ...args], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir, OUT: out, PROJECT: P, ACCOUNT: "ada@example.org", OTHER: "", REFUSE: "(nothing)", TIMES: "1000", WHY: "", HEALTH: '{"hub":"slash-rc","apps":{"gchat":{"state":"on"}}}', ...env } });
      let said = "", why = "";
      child.stdout.on("data", (c) => { said += c; });
      child.stderr.on("data", (c) => { why += c; });
      child.stdin.on("error", () => {}).end(types); // it may be over before it has read anything
      const code = await new Promise((r) => { child.on("close", r); }), did = read("log").trim().split("\n");
      assert.deepEqual(fs.readdirSync(dir).sort(), ["bin", "out"], "it leaves nothing behind");
      return { code, said, why, did, deploys: did.filter((l) => l.startsWith("run deploy ")), changed: did.filter((l) => / (create|update|enable|deploy|rm|cp|set-iam-policy|add-iam-policy-binding) /.test(l)) };
    },
  };
}
const bot = (s) => JSON.parse(s.read("bot.json"));

test("from nothing to a bot, with one question, and nobody gets more than they need", async (t) => {
  const s = shell(t), r = await s.run([], { types: "developers@example.org, Eve@example.org\n" });
  assert.equal(r.code, 0, r.why);
  assert.match(r.said, new RegExp(`for people at example\\.org\\.\nIts hub runs in the project ${P}, in us-central1\\.\n.*about 45 dollars a month`));
  assert.match(r.said, /Done\. In Google Chat, choose New chat, type slash-rc, choose the bot and send\nit: hello\n[^]*Who can find it: developers@example\.org, Eve@example\.org\n$/);
  assert.ok(Math.max(...r.said.split("\n").map((l) => l.length)) <= 80, "every line fits into a terminal");
  assert.deepEqual(r.did.filter((l) => /--role|--member/.test(l)), [
    `pubsub subscriptions add-iam-policy-binding slash-rc-hub --role=roles/pubsub.subscriber --member=${HUB}`,
    `storage buckets add-iam-policy-binding ${FOLDER} --role=roles/storage.objectUser --member=${HUB}`,
    `projects add-iam-policy-binding ${P} --condition=None --role=roles/run.builder --member=serviceAccount:${BUILD}`,
  ]);
  assert.deepEqual(JSON.parse(s.read("queue.json")), { bindings: [{ role: "roles/pubsub.publisher", members: ["serviceAccount:service-1@gcp-sa-gsuiteaddons.iam.gserviceaccount.com"] }] }, "and only Google Chat may write to the queue");
  assert.ok(r.did.includes(`storage buckets create ${FOLDER} --location=us-central1 --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0`));
  assert.ok(r.did.includes("pubsub subscriptions create slash-rc-hub --topic=slash-rc --ack-deadline=10 --message-retention-duration=1d --expiration-period=never"));
  assert.ok(!r.did.some((l) => / (delete|rm|keys) /.test(l)), "nothing is taken away, and there is no key");
  const quiet = r.did.indexOf('logging sinks update _Default --add-exclusion=name=slash-rc-hub-requests,filter=resource.labels.service_name="slash-rc-hub" AND log_id("run.googleapis.com/requests")');
  assert.ok(quiet > 0 && quiet < r.did.findIndex((l) => l.startsWith("run deploy ")), "before anybody can connect, Google is told not to write down from where");
  assert.doesNotMatch(r.said, /Google's own log/);

  const [flags] = r.deploys.map((l) => l.split(" --").slice(1).filter((f) => !f.startsWith("source="))), url = "https://slash-rc-hub-1234567890.us-central1.run.app";
  assert.deepEqual(flags, [
    "region=us-central1", `service-account=${HUB.split(":")[1]}`, `build-service-account=projects/${P}/serviceAccounts/${BUILD}`, "min=1", "max=1", "concurrency=1000", "timeout=3600", "cpu=1", "memory=512Mi", "no-cpu-throttling",
    "execution-environment=gen2", "no-invoker-iam-check", `set-env-vars=^;^HUB_URL=${url};HUB_STATE=/state;GCHAT_PROJECT=${P};GCHAT_DOMAINS=example.org;GCHAT_NAME=slash-rc`,
    `add-volume=mount-path=/state,type=cloud-storage,bucket=${FOLDER.slice(5)},mount-options=uid=65532;gid=65532;metadata-cache-ttl-secs=0`,
  ]);
  assert.match(s.read("asked"), new RegExp(`${url}/health`));
  const { interactiveFeatureConfig: how, ...is } = bot(s);
  assert.deepEqual(how, { connectionConfig: { cloudPubSubEndpointConfig: { topic: `projects/${P}/topics/slash-rc` } }, allowlistedTestingPrincipals: ["developers@example.org", "Eve@example.org"], supportsMultiuserSpaces: false, agenticConfig: { isAgentic: true } });
  assert.deepEqual([is.displayName, is.state, is.markupSyntax], ["slash-rc", "ACTIVE", "MARKUP_SYNTAX_CHAT"]);

  // What it sent there is enough: as the Dockerfile puts it together, and with those settings.
  const src = path.join(s.out, "source"), image = path.join(s.out, "image"), state = path.join(s.out, "state");
  fs.mkdirSync(state);
  assert.deepEqual(fs.readdirSync(src).sort(), ["Dockerfile", "hub", "lib", "package.json", "relay", "web"]);
  for (const [, from, to] of fs.readFileSync(path.join(src, "Dockerfile"), "utf8").matchAll(/^COPY (\S+) (\S+)$/gm)) fs.cpSync(path.join(src, from), path.join(image, to, to.endsWith("/") ? path.basename(from) : ""), { recursive: true });
  const env = Object.fromEntries(flags.find((f) => f.startsWith("set-env-vars")).slice("set-env-vars=^;^".length).split(";").map((e) => e.split(/=(.*)/s).slice(0, 2)));
  const child = spawn(process.execPath, ["--import", "data:text/javascript,globalThis.fetch = async () => { throw new TypeError(); };", "hub/src/main.mjs"], { cwd: image, env: { ...env, HUB_STATE: state, PORT: "0", BIND: "127.0.0.1", K_SERVICE: "slash-rc-hub" } });
  t.after(() => child.kill("SIGKILL"));
  let log = "";
  for (const from of [child.stdout, child.stderr]) from.on("data", (c) => { log += c; });
  const port = await until(() => /"listening","port":(\d+)/.exec(log)?.[1], () => `the hub to listen: ${log}`);
  await until(() => /This isn't one of Google Cloud's machines/.test(log), "it to try");
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/health`)).json(), { hub: "slash-rc", apps: { gchat: { bot: "slash-rc", where: "example.org", state: "connecting" } } });
});

test("run again: what is there stays, and only what is said anew changes", async (t) => {
  const s = shell(t), first = await s.run(["--who", "developers@example.org", "--name", "Code bot", "--region", "europe-west1", "--domains", "example.org,Example.net"]);
  assert.equal(first.code, 0, first.why);
  assert.doesNotMatch(first.said, /Who may find/, "with --who there is no question");
  const was = bot(s), again = await s.run();
  assert.equal(again.code, 0, again.why);
  assert.doesNotMatch(again.said, /Who may find/);
  assert.deepEqual(again.did.filter((l) => (/ create /.test(l) && !/identity/.test(l)) || / sinks update /.test(l)), []);
  assert.deepEqual(bot(s), was);
  assert.deepEqual([was.displayName, was.interactiveFeatureConfig.allowlistedTestingPrincipals], ["Code bot", ["developers@example.org"]]);
  assert.equal(again.deploys.length, 1, "the hub is brought up to date");
  assert.deepEqual([/ --region=europe-west1 /, /GCHAT_DOMAINS=example\.org,example\.net;GCHAT_NAME=Code bot$/, /add-volume/].map((x) => x.test(again.deploys[0])), [true, true, false], "it has its folder already");

  const other = await s.run(["--who", "ada@example.org,eve@example.net"]);
  assert.equal(other.code, 0, other.why);
  assert.deepEqual([bot(s).displayName, bot(s).interactiveFeatureConfig.allowlistedTestingPrincipals], ["Code bot", ["ada@example.org", "eve@example.net"]]);
  assert.match((await s.run()).said, /Who can find it: ada@example\.org, eve@example\.net\n$/);
  const moved = await s.run(["--region", "us-east1"]);
  assert.deepEqual([moved.code, /This hub runs in europe-west1\. For another region, use another project/.test(moved.why), moved.deploys], [1, true, []]);
});

test("it stops with a sentence where it can't go on, before it has changed anything", async (t) => {
  for (const [how, why, args = []] of [
    [{ PROJECT: "" }, /Choose the project first: gcloud config set project/],
    [{ ACCOUNT: "ada@googlemail.com" }, /for organizations\nwith Google Workspace/],
    [{ OTHER: "Payroll" }, /another Chat app, Payroll\. Use a project of its own/],
    [{ types: "everybody\n" }, /Those aren't addresses: everybody/], [{ types: "ada@example.org\"], \"x\": [\"\n" }, /Those aren't addresses/],
    [{}, /Those aren't domains: example/, ["--who", "ada@example.org", "--domains", "example"]], [{}, /3 to 25 letters/, ["--who", "ada@example.org", "--name", "x;HUB_URL=y"]],
    [{}, /no region moon/, ["--who", "ada@example.org", "--region", "moon"]], [{}, /There is no --whom/, ["--whom", "ada@example.org"]], [{}, /Something is missing after that/, ["--who"]],
    [{}, /Something is missing after that/, ["unlink"]], [{}, /Which one\?/, ["unlink", "../secret"]],
  ]) {
    const s = shell(t), r = await s.run(args, how);
    assert.equal(r.code, 1, `${why}`);
    assert.match(r.why, why);
    assert.deepEqual(r.changed.filter((l) => !l.startsWith("services enable ")), []);
  }
});

test("what Google takes a while to notice is tried again, and what it refuses for good is said", async (t) => {
  const s = shell(t), who = ["--who", "ada@example.org"];
  // An organization's own rule about who may be given access, and how to make an exception.
  const rule = await s.run(who, { REFUSE: "topics set-iam-policy", WHY: "ERROR: FAILED_PRECONDITION: One or more users named in the policy do not belong to a permitted customer, perhaps due to an organization policy." });
  assert.equal(rule.code, 1);
  assert.match(rule.why, new RegExp(`Your organization has a rule[^]*iam\\.allowedPolicyMemberDomains[^]*set-policy allow\\.json --project=${P}\n`));
  assert.deepEqual(JSON.parse(/echo '(\{[^']*\})' > allow\.json/.exec(rule.why)[1]), { constraint: "constraints/iam.allowedPolicyMemberDomains", listPolicy: { allValues: "ALLOW" } });
  assert.deepEqual(rule.deploys, [], "without that queue there's no hub");

  const slow = await s.run(who, { REFUSE: "run deploy", TIMES: "1", WHY: "PERMISSION_DENIED" });
  assert.equal(slow.code, 0, slow.why);
  assert.deepEqual(slow.deploys.map((l) => /add-volume/.test(l)), [true, true]);
  const told = await shell(t).run(who, { REFUSE: "sinks update", WHY: "ERROR: PERMISSION_DENIED: logging.sinks.update" });
  assert.deepEqual([told.code, told.deploys.length, told.why], [0, 1, "ERROR: PERMISSION_DENIED: logging.sinks.update\n"], "that Google writes something down doesn't stop it");
  assert.match(told.said, /So Google's own log will have the address that each computer connects\nfrom, and when\./);
  const never = await s.run(who, { REFUSE: "run deploy", WHY: "ERROR: billing is off" });
  assert.deepEqual([never.code, never.deploys.length], [1, 3]);
  assert.match(never.why, /billing is off[^]*That failed\. Once it is solved, run this again\./);
  const deaf = await s.run(who, { HEALTH: '{"hub":"slash-rc","apps":{"gchat":{"state":"connecting"}}}' });
  assert.equal(deaf.code, 1);
  assert.match(deaf.why, /^Google doesn't let it read the queue\.\n\nIt hasn't reached Google Chat yet\. Above is why/m);
});

test("who is linked, and taking a computer away", async (t) => {
  const s = shell(t), none = await s.run(["list"], { REFUSE: "storage cp", WHY: "ERROR: not found" });
  assert.deepEqual([none.code, /^ERROR: not found\n\nThat didn't work in the hub's folder/.test(none.why)], [1, true]);
  await s.run(["--who", "ada@example.org"]);
  const computer = (name, more) => fs.writeFileSync(path.join(s.out, "bucket", name), JSON.stringify(more));
  computer("at-work.json", { id: "x", at: 1, over: false });
  assert.match((await s.run(["list"])).said, /^No computer is linked\./);
  computer("0123456789abcdef.json", { app: "gchat", user: "users/1", team: "example.org", key: "k", name: "desk", created: "2026-12-26T10:00:00.000Z" });
  assert.equal((await s.run(["list"])).said, "0123456789abcdef  gchat     users/1  desk  linked 2026-12-26\n\n1 computer. To take one away: unlink <id>\n");
  const r = await s.run(["unlink", "0123456789abcdef"]);
  assert.deepEqual([r.code, r.said, fs.readdirSync(path.join(s.out, "bucket")).sort()], [0, "Unlinked. The hub cuts that computer off within a minute.\n", ["at-work.json", "domains"]]);
  assert.equal((await s.run(["unlink", "0123456789abcdef"])).code, 1);
});

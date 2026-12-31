# Running slash-rc Cloud on Kubernetes

For whoever runs the hosted version on a small k3s cluster: the public page, the phone app's files and the relay. Local
mode uses none of this. [threat-model.md](threat-model.md) says what each part can see;
[self-hosting.md](self-hosting.md) is for running it without Kubernetes.

```
visitor ──▶ your gateway ──8080──▶ slash-rc-site     the public page
                         ──8080──▶ slash-rc-app      the app's files
                         ──8080──▶ slash-rc-relay    one path, /v1
```

Each of the three has a namespace of its own. Only the gateway's pods may connect in, to that one port. Nothing may
connect out: not to DNS, the Kubernetes API, your nodes, your LAN or the internet. The containers aren't root, can't
write to their own files and hold no cluster credentials. There is one relay, because its rooms live in its memory.

Nothing is public by default. The chart starts with policies only, the relay admits nobody, and the public routes don't
render until the [isolation checks](#the-isolation-checks) have passed on your cluster.

**On k3s, install the [host rule](#host-rules) first.** Its network policies leave two ways open between a pod and its own
node: IPv6, on clusters that only use IPv4 too, and ports 30000 to 32767. Without the rule the workloads refuse to start.

- [What you supply](#what-you-supply) · [Rolling out](#rolling-out) · [The isolation checks](#the-isolation-checks) ·
  [When a check fails](#when-a-check-fails)
- [What a network policy can't do](#what-a-network-policy-cant-do) · [Host rules](#host-rules) · [Ways in](#ways-in) ·
  [Client addresses](#client-addresses) · [WebSockets and timeouts](#websockets-and-timeouts)
- [Changing things](#changing-things) · [Rolling back](#rolling-back) · [Switching it off](#switching-it-off) · [What
  was tested](#what-was-tested-and-what-wasnt) · [Go or no-go](#go-or-no-go)

## What you supply

Copy `deploy/values/staging.yaml` or `deploy/values/hosted.example.yaml` to a place **outside the repository** and fill
it in there. The repository is public; your hosts, addresses and keys are not.

| What | Value | |
|---|---|---|
| Three host names | `site.host`, `app.host`, `relay.host` | Separate on purpose: a browser then keeps their storage apart. The app's image has its own name and the relay's built in, so changing either means a new image |
| Three images | `….image.repository`, `….image.digest` | `deploy/images/build.sh … --push` prints both. The chart takes digests, never tags |
| Your gateway | `gateway.namespaceLabels`, `gateway.podLabels` | A pod has to match both. For Traefik: `kubectl get pods -A -l app.kubernetes.io/name=traefik --show-labels` |
| Three certificates | `….tlsSecret` | The name of a TLS secret in that workload's namespace. If a tool issues them, use a DNS-01 challenge: the policies would keep an HTTP-01 challenge from being answered. Not needed behind a tunnel |
| The invite key | `relay.invitePublicKey` | `node relay/tools/invite.mjs key ~/relay-invites.pem` prints it. The file stays with you. Up to three, with commas between them: [what for](../../relay/README.md#who-may-use-it) |
| Where they run | `scheduling` | Best a node with nothing else on it: see [host rules](#host-rules) |
| A network other than k3s's own | `policyGate.hostRule` | `false` only if it closes IPv6 link-local between a pod and its node by itself. The checks show whether it does |
| Who names the visitor | `relay.trustedProxies`, `relay.clientIpHeader` | Leave it empty until you've read [client addresses](#client-addresses) |
| The relay's memory | `relay.resources.limits.memory`, `relay.heapMiB` | 256 MiB, of which 128 for its heap. It holds at most 48 MiB more for slow readers |
| Two listeners of your own | `--lan`, `--internet` | Only for the isolation checks. `python3 -m http.server 8099` on a laptop and on a server you rent will do. Take another port if a program there already has this one: where nobody answers, the checks end with "unknown", not with a pass |

**If the page lives elsewhere**, for example on Cloudflare's static hosting as [site/README.md](../../site/README.md)
describes, set `site.enabled: false`. It then needs no image, certificate or route here.

You need Helm 4, kubectl, Node 22 and Docker. In the commands below, `CTX` is your kubectl context and `my.yaml` your
values file. For the checks: `npm ci --prefix deploy`.

## Rolling out

Every step ends with something to look at. If it doesn't look as described, stop there.

**1. Check the packaging, without your cluster.**

```sh
npm test --prefix deploy                    # the chart and its policies, no network
node deploy/isolation/run.mjs lab           # a throwaway k3s in Docker, about three minutes
```

*Go on when* both pass.

**2. Build and publish the images.** Publishing is a public step.

```sh
deploy/images/build.sh site  --origin https://example.org --push --registry ghcr.io/OWNER      # if the page is hosted here
deploy/images/build.sh app   --origin https://app.example.org --relay-url wss://relay.example.org/v1 --push --registry ghcr.io/OWNER \
  --account https://account.example.org --by github            # only with an account service: people then sign in on their phones. --contact name@example.org beside them: "Report"
deploy/images/build.sh relay --push --registry ghcr.io/OWNER
```

They are for ARM64; add `--platform linux/arm64,linux/amd64` for both. The script won't publish uncommitted files. *Go
on when* the three digests are in `my.yaml`.

**3. The policies** (`stage: policy`). `--dry-run=server` prints every object and creates none. Run it again without
that.

```sh
helm upgrade --install slash-rc deploy/chart --kube-context CTX -n slash-rc-release --create-namespace -f my.yaml --dry-run=server
```

*Go on when* `kubectl --context CTX get networkpolicy -A` shows `default-deny` and `from-gateway` in all three
namespaces.

**4. The host rule**, on every node that may run the workloads or the way in: see [host rules](#host-rules). *Go on
when* `nft list tables` shows it on each of them, also after a reboot.

**5. The workloads** (`stage: workloads`). Preview what changes, then run the `helm upgrade` from step 3.

```sh
helm template slash-rc deploy/chart -n slash-rc-release -f my.yaml | kubectl --context CTX diff -f -
```

*Go on when* the pods are ready. If one stays at `Init`, [its start gate says why](#when-a-check-fails). Nothing is
public yet: your gateway answers 404 for the three names.

**6. The isolation checks.** *Go on when* they exit with 0 and print a `routes.evidence` value. Nothing else counts.

**7. The routes**, with admission still `closed`: `stage: routes`, `routes.enabled: true`, `routes.kind`, and the
evidence. Only now set DNS and open the [way in](#ways-in). Then look from outside your network, for example over mobile
data:

```sh
curl -sI https://example.org | head -1                                          # 200
for p in / /healthz /metrics; do curl -s -o /dev/null -w '%{http_code}\n' https://relay.example.org$p; done   # 404, 404, 404
for h in app relay; do curl -sk -o /dev/null -w '%{http_code}\n' --connect-to ::$h.example.org: https://a-private-app.example.org/; done
node tools/verify-app.mjs https://app.example.org                               # "serves this checkout's app"
```

The third asks the app's and the relay's public address for one of your private apps by name. Right is a 404, or behind a
tunnel an error page of Cloudflare's. What must not come back is the private app: then your gateway gives it away to
anybody, so close the way in. *Go on when* all four are right.

**8. Let the first computer in**: `relay.admission.mode: invite` with a small `maxRooms`.

```sh
node relay/tools/invite.mjs make ~/relay-invites.pem --days 30      # on your computer
slash-rc cloud invite rc1.…                                         # on the computer that gets it
```

*Go on when* a phone on mobile data can pair, read and answer, and when you have run [the shutdown](#switching-it-off)
once for real, while nobody depends on it.

## The isolation checks

```sh
node deploy/isolation/run.mjs cluster --context CTX -f my.yaml --lan 192.0.2.20:8099 --internet 203.0.113.20:8099
```

That is a dry run: it reads the cluster and prints every object it would create. `--confirm CTX` runs it, in about half
a minute, and deletes everything again.

It starts small pods that carry the workloads' own labels, on each node the workloads may run on and one more, and tries
to connect from them and from the real pods: to each other, to other apps, DNS, the Kubernetes API, the nodes' kubelet
port, the gateway, and your two listeners, by pod and by service address, over IPv4 and IPv6. It pings some of them, too.
It also tries to get in: from neighbours of the gateway, from pods that borrow its labels, and from any other app. It
scans nothing and leaves real metadata addresses alone. From the one more node it leaves out what only a
[host rule](#host-rules) closes, because that node doesn't need one.

A refusal proves nothing by itself, since a listener that isn't there looks the same. So for each one, somebody who *is*
allowed has to get an answer from that same listener, before and after. No answer there makes it unknown, and one failed
or unknown line makes the whole run fail.

A complete run prints the evidence value. It belongs to one set of policies, `scheduling` values and start gate setting,
and the chart refuses it for any other. It is a guard against accidents, not a proof: the chart can't tell that you
typed it yourself, or that the cluster changed later. **Run the checks again** after a k3s upgrade or a change to its
network, a new node that may run the workloads, a new gateway, or a change to a host rule.

The full results go to `dist/isolation/`, without addresses or node names.

*A gateway with no shell*, such as cloudflared, needs `--debug-gateway`: it adds a temporary container to that pod.
Kubernetes keeps it listed until the pod is replaced, so restart the gateway afterwards.

## When a check fails

Keep the routes off. If they are on, [switch hosted access off](#switching-it-off) first. After a fix, run the checks
again from the start.

| Line | Usually | Do this |
|---|---|---|
| … → IPv6 link-local | A node without its host rule, or with the wrong one | [Host rules](#host-rules). Is your pod bridge called `cni0`? |
| Most lines of all three | Nothing enforces policies: k3s runs with `--disable-network-policy`, or with a network plugin that ignores them | Remove the flag on every server, restart k3s, then restart the workloads |
| policies → as rendered | Somebody changed a policy or added one. An extra policy can only open things | `kubectl get networkpolicy -n NAMESPACE`. Delete what isn't the chart's, and what the line names as different: Helm leaves an object alone that it thinks it has already made. Then `helm upgrade --force-conflicts` with the same file |
| other pods in the gateway's namespace, or its labels elsewhere → the workloads | `gateway.podLabels` or `namespaceLabels` also fit other pods | Use labels that only the gateway carries |
| the gateway → the workloads, refused | They don't fit the gateway | Compare them with `--show-labels` |
| the gateway → the workloads, another status than 101 or 200 | 421 or 403: the running relay has other host names than your file. 429: a small per-address limit is left over from a test | Take the limit out, `helm upgrade` with the same file |
| admission → no way around | Labels or quotas on the namespaces were changed | `helm upgrade --force-conflicts` with the same file |
| start gate → the chart's gate | The running pod has another start gate than the chart, or none | `helm upgrade` with the same file, and look at who else can change these workloads |
| the metrics scraper | No ready pod carries its labels | Start it, or turn `relay.metrics.scraper` off |
| the LAN, the internet: not checked | No `--lan` or `--internet` | Give it a listener of your own |
| "nobody got an answer there" | The listener isn't running, or something else blocks it | Try it from an ordinary pod first |

Messages that stop it before it starts:

- *The gateway runs on its node's network.* No policy can tell it from the node. Use a gateway with a pod address.
- *The workloads may land on any of N nodes.* Pin them with `scheduling.nodeSelector`.
- *slash-rc-isolation already exists, or pods of an earlier run do.* A run was interrupted. The message has the two commands
  that clean up.
- *The gateway's labels fit more than one app.* Each app it names could reach the workloads. Find labels that only the gateway
  has.

**A pod that stays at `Init`** is held by its start gate, which waits until the pod can't connect out and its node has the
host rule. Ask it:

```sh
kubectl --context CTX logs -n slash-rc-relay -l app.kubernetes.io/name=slash-rc-relay -c policy-gate --prefix
```

| It says | |
|---|---|
| "its node doesn't have the host rule" | Load [the rule](#host-rules) on that node, and the pod goes on by itself. If it's loaded: is the pod bridge there called `cni0`? |
| "this pod can still reach the Kubernetes API", or "its node" | Normal for some seconds after a node starts. If it ends with "Not starting", nothing enforces policies there |
| "this pod can still reach its node over IPv6 link-local" | Only with `policyGate.hostRule: false`. Your cluster's network leaves this open after all: load the rule, and take that setting out |

It gives up after two minutes and Kubernetes tries again, with longer and longer pauses; delete the pod to try at once.
Until the new pod is ready, the page and the app go on with the old one. The relay can't: its old pod is gone by then.

## What a network policy can't do

Seen on k3s 1.36.2 with its own network (flannel) and policy controller:

| Gap | What happened | What closes it |
|---|---|---|
| **IPv6 on the node's own link.** k3s filters the addresses it gave to pods, but every pod also has a link-local one | From behind a default-deny policy, a pod reached its node's kubelet and the cluster's DNS on that node, and DNS answered: a way out. 18 of 18 attempts got through, on an IPv4-only cluster | The [host rule](#host-rules). The start gate and the checks notice when it's missing |
| **Ports 30000 to 32767 of the node.** k3s accepts them before it looks at any policy, for its own node ports. A program that listens on the node itself in that range can be reached too | From behind a default-deny policy, a pod reached one on its own node, over TCP and UDP. On another node it didn't | The [host rule](#host-rules) |
| **Ping.** k3s lets it out whatever the policies say | A pod could ping its node, other nodes, other apps, the LAN and the internet: enough to find the devices on your network, and to signal out | The chart lets no pod here open a ping socket, and the containers have no right to make packets by hand |
| **The first moment.** A new pod can connect out before its policies apply | Up to 0.2 s on a settled node, and 29 s once, on a cluster that was starting for the first time | The start gate waits it out |
| **A node reaches the pods it runs**, and so does every pod on that node's own network (`hostNetwork`) | Open from their own node, refused from another | A node of their own, with no other pods on its network |
| **A pod and its own node.** Kubernetes doesn't promise that a policy blocks this | k3s blocked the rest over IPv4 | The checks cover it; the dedicated-node rule closes it whatever k3s does |
| **A gateway on its node's network** can't be named by a policy | | Use one with a pod address. The checks refuse the other kind |
| **Someone who may label pods or namespaces** can make any pod the gateway | | Give that right to nobody else |
| **An escape from the container** ends on the node, and so on your LAN | | A node in a network of its own, behind a firewall. A VLAN alone doesn't protect a pod from its node, or other machines from that node |
| **Traffic between nodes isn't encrypted** (VXLAN). Someone on your LAN who can alter it could alter the app's files on their way to the gateway | Not tried | k3s's `--flannel-backend=wireguard-native` on every server, or gateway and workloads on one node |

Not measured: whether another pod can use the address of a gateway pod that has just been replaced, before k3s notices.

## Host rules

Small nftables files for the node itself, in `deploy/host/`. They only touch the pod bridge, `cni0` on k3s;
`ip link show type bridge` shows yours.

**They hold for every pod on that node, your other apps too.** Those lose the two ways as well. The one you might miss: an
app that uses a program on the node itself, not in a pod, at a port from 30000 to 32767, such as Plex on 32400. Node ports of
Services aren't affected. If you have such a pair, give it another port or another node.

| File | Nodes |
|---|---|
| `pods-ipv4-only.nft` | Each one that may run the workloads or the way in, if `kubectl get nodes -o jsonpath='{.items[*].spec.podCIDRs}'` lists IPv4 ranges only. It drops all IPv6 from pods, which such a cluster doesn't use, and closes the node's ports 30000 to 32767 to them |
| `pods-dual-stack.nft` | The same nodes, if it lists IPv6 ranges too. It drops link-local traffic, closes the same ports, and keeps the rest |
| `dedicated-node.nft` | In addition, a node that runs these three workloads and nothing else. Its pods can answer and never open a connection, whatever the policies say |

On the node, as root: copy the file to `/etc/slash-rc/pods.nft`, write this to
`/etc/systemd/system/slash-rc-pods.service`, and run `systemctl enable --now slash-rc-pods`.

```ini
[Unit]
Description=Firewall rule for the slash-rc pods
After=nftables.service
PartOf=nftables.service
Before=k3s.service k3s-agent.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/slash-rc/pods.nft

[Install]
WantedBy=multi-user.target
```

For the dedicated-node rule, add a second `ExecStart` line with its file. The rule loads before k3s. If it fails to, k3s
starts all the same, and then the start gate holds these three workloads back until the rule is there. (Each file gives
a pod that asks at port 9 of its node an answer that nothing else gives, and the gate waits for that.) Don't put it into
`/etc/nftables.conf` and don't reload that file on a running node: it starts by flushing every rule there is, k3s's
included. After a restart of `nftables.service` this unit loads its rule again by itself; if you turn that service off,
start this unit once more.

**A node of their own** is worth it if you have one to spare:

```sh
kubectl --context CTX taint nodes NODE slash-rc.example.org/public=true:NoSchedule
kubectl --context CTX label nodes NODE slash-rc.example.org/public=true
```

and the same key under `scheduling` in your values. Don't send your router's traffic to that node and don't run the
gateway or the tunnel there: with `dedicated-node.nft` nothing on it can pass a connection on.

## Ways in

Whoever ends the TLS connection of the app's name can change the app's code, and changed code can read what the phone
shows. That is the difference that matters here. Neither way lets anybody read a session as it passes through.

| | A Cloudflare Tunnel | A port opened at home |
|---|---|---|
| Ends TLS, and could change the app | You **and Cloudflare** | You |
| Sees who connects, when and how much | You and Cloudflare | You and your internet provider |
| Your home address | Known to Cloudflare, not to visitors | Public, in DNS |
| Open at your router | Nothing | One port |
| A flood of traffic | Reaches Cloudflare first | Reaches your line |
| Visitors' addresses | In `CF-Connecting-IP` | Kept, with `externalTrafficPolicy: Local` |
| Start from | `deploy/tunnel.example.yaml` | `deploy/gateway.example.yaml` |

For a small invited beta the tunnel is the simpler choice, if you accept its first line and say so on the page.

**Never forward a port to a gateway that also serves private apps.** It answers for them to anyone who sends the right
host name; in the lab, k3s's own Traefik did exactly that. Never forward the Kubernetes API, or port 9480 of a computer
that runs slash-rc.

**The tunnel** runs in a namespace of its own. Its policy lets it reach the three workloads, the cluster's DNS and
Cloudflare's tunnel servers, so a route that somebody adds by mistake leads nowhere. Create the tunnel with
`cloudflared tunnel create NAME`, and later each DNS record with `cloudflared tunnel route dns NAME HOST`. In your
values, the tunnel's pods are the gateway, and `routes.kind` is `none`. Run the checks with `--debug-gateway`.

Use names one level below your domain, such as `app.example.org`: Cloudflare's free certificate doesn't cover deeper
ones. Then, in its dashboard for the domain:

- Turn **Always Use HTTPS** on (SSL/TLS, Edge Certificates). Otherwise visitors can also get the app unencrypted. Check
  that **WebSockets** is on (Network)
- Turn off what changes pages: Bot Fight Mode, Email Address Obfuscation (on for new domains), Rocket Loader, and the
  automatic setup of Web Analytics. Bot Fight Mode may also challenge the computers, which aren't browsers. If they are turned away with 403
  and error 1010, turn Browser Integrity Check off for the relay's host name as well
- Set **Browser Cache TTL** to "Respect Existing Headers" (Caching, Configuration). It starts at four hours: then a phone that
  opens the app while you roll out a new version can be stuck with half of it for that long
- Leave "Remove visitor IP headers" off. The relay's limits need that address

`tools/verify-app.mjs` notices when the app's files arrive changed, or may be kept too long.

**A port at home** needs a gateway that serves only this. The example is a second Traefik that watches the three
namespaces, may read nothing else in the cluster, and can reach only the workloads and the Kubernetes API. It listens on
8443, so the router sends outside port 443 to port 8443 of its node. Use `routes.kind: traefik`: those routes also cap
how many requests and connections a host takes at once, and each visitor's address by itself once `relay.trustedProxies`
is set. Your other Traefik still sees these routes, but can't reach the workloads: it answers 502.

If Cloudflare runs your DNS, set the records that lead to your home to **DNS only**. "Proxied", which its dashboard
suggests, puts Cloudflare in the middle again: it ends TLS, and all visitors seem to come from a few addresses of its
own.

## Client addresses

The relay limits how many connections one address may open. That only works if it knows the address, and behind a proxy
it has to be told. `trustedProxies` says whose word it takes. Since the policies let nobody but the gateway in, your pod
network (`10.42.0.0/16` unless you changed it) is the right value whenever the gateway knows the address itself.

| Way in | What reaches the relay | Set |
|---|---|---|
| Cloudflare Tunnel | The address, in a header that Cloudflare sets | `trustedProxies: [10.42.0.0/16]`, `clientIpHeader: cf-connecting-ip` |
| The example gateway, with the router sending traffic to its node | The address. A forged `X-Forwarded-For` is dropped | `trustedProxies: [10.42.0.0/16]`, `clientIpHeader: x-forwarded-for` |
| k3s's own Traefik as it comes (`Cluster`), or any node but the gateway's | One cluster address for everybody | Leave `trustedProxies` empty |

**With `trustedProxies` empty, nothing counts per address**, neither the relay nor the chart's Traefik routes. Otherwise all
visitors would share one allowance, and one of them could use it up for everybody. The limits per computer and in all
still hold: 600 connections, 100 of them not signed in yet, 5 seconds to sign in. When those 100 are taken the oldest goes
first, and the relay can't tell a stranger's from yours. The caps on a host as a whole don't help here: one stranger who
asks a hundred times a second uses up the relay's, and then nobody else gets in. There is no good setting for this, so **for
anything public choose a way in that keeps addresses.**

**Test it.** A wrong setting is worse than none, and looks fine until it's busy:

1. Set `relay.limits: {LIMIT_NEW_PER_ADDRESS_PER_MIN: "2"}` and `helm upgrade`.
2. Three times in a row from one network, then once from another, such as mobile data:

   ```sh
   curl -s -m 2 -o /dev/null -w '%{http_code}\n' --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
     -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==' \
     -H 'Sec-WebSocket-Protocol: slash-rc.v1' -H 'Origin: https://app.example.org' https://relay.example.org/v1
   ```

3. Right: 101, 101, 429, and then **101** from the other network. A 429 there means everybody shares one allowance: go
   back to an empty `trustedProxies`, and find out why the address gets lost before you let anybody in.
4. Take the limit out again, also when you leave `trustedProxies` empty.

## WebSockets and timeouts

The relay sends a ping every 25 seconds and drops a connection that misses two.

| | |
|---|---|
| Traefik | Its read and idle timeouts (60 and 180 s) don't cut a WebSocket that is open. With both set to 5 s, a silent one was still open after 8 s |
| Cloudflare | Closes WebSockets that stay silent for a while; the ping prevents that. It also ends them when it restarts its servers, and then clients reconnect |
| Anything else in front | Its idle timeout has to be well above 25 s. 60 s is enough |

Phones and computers reconnect by themselves, after a pause that differs for each so they don't all come back at once.

## Changing things

**Who may use the relay**: `relay.admission` in your values, then `helm upgrade`. Nothing restarts. Kubernetes takes up
to a minute and a half to hand the change on (21 to 75 seconds in the lab). To cut somebody off now, touch the pod after
the upgrade, which took 2 seconds:

```sh
kubectl --context CTX annotate pod -n slash-rc-relay -l app.kubernetes.io/name=slash-rc-relay checked=$(date +%s) --overwrite
```

| `mode` | |
|---|---|
| `closed` | No new computers. Those that are connected stay, but can't come back once their connection ends, so a restart of the relay leaves nobody |
| `invite` | Computers with an invite you signed, until it expires. An invite's id in `denyInvites` takes it back. Either way its computers are cut off |
| `open` | Anyone, up to `maxRooms`, and up to four computers from one network. Needs `trustedProxies`: the chart makes no routes without. Those that came in with it stay when you change to `invite` or `closed`, and go with `off` |
| `off` | Nobody, and everybody is cut off |

**A new version**: new digests, preview with `kubectl diff`, `helm upgrade`. The page and the app change over without a
gap. The relay stops before the new one starts, so everybody is disconnected and comes back; in the lab there was no
relay for 7 seconds.

**A new invite key** restarts the relay, and every invite signed with the old key stops working.

**"Another operation (install/upgrade/rollback) is in progress"**, right after a `helm` command that finished: k3s can still
list the release as it was a moment before. It happened in 2 of 81 tries in the lab, and cleared within three seconds. Wait,
and run the command again. If it stays, somebody else's command really is running, or was cut off: `helm history` shows it.

**A new gateway, or other nodes**: go back to `stage: workloads` with `routes.enabled: false`, change it, run the
checks, and use the new evidence. The old value is refused.

**Looking inside.** Logs hold events and counts, no addresses. Metrics are private: let one scraper in with
`relay.metrics.scraper`, or look from your computer:

```sh
kubectl --context CTX port-forward -n slash-rc-relay deployment/slash-rc-relay 9090     # leave this running
curl -s http://127.0.0.1:9090/metrics                                                   # in a second terminal
```

## Rolling back

```sh
helm history slash-rc --kube-context CTX -n slash-rc-release
helm rollback slash-rc REVISION --kube-context CTX -n slash-rc-release
```

Images are named by digest, so this brings back exactly what ran before, with that revision's policies, admission and
evidence. Check the admission mode afterwards: an old revision may be more open than you want today. Then make your
values file match, or the next `helm upgrade` undoes the rollback.

Going back a stage removes what that stage added: `stage: workloads` with `routes.enabled: false` takes the routes away,
`stage: policy` the workloads too.

A bad version of the app needs more than a rollback, because phones may have it open: see [incidents.md](incidents.md).

## Switching it off

```sh
deploy/disable-hosted.sh --context CTX             # says what it would do
deploy/disable-hosted.sh --context CTX --yes       # does it
```

It stops the relay, which says goodbye to everybody first, removes the app's and the relay's routes, stops the app, and
waits until nothing is left that could answer: about 9 seconds in the lab. The public page stays unless you add
`--site`. Policies stay, and Helm can bring everything back. **Local mode isn't affected.**

The next `helm upgrade` would bring hosted access back too, so set `stage: policy` and `routes.enabled: false` in your
values.

**If the cluster doesn't answer**, close the way in:

- A port at home: remove the forward on the router
- A tunnel: `cloudflared tunnel delete -f NAME`, on the computer where you created it; to come back you make a new one.
  Or in Cloudflare's dashboard, which works from a phone: delete the DNS records of the app and the relay, then choose
  **Disconnect all** on the tunnel's page (Networking, Tunnels) to end what is still open. Disconnecting alone isn't
  enough, because cloudflared connects again

And the owner of a computer never depends on you for this: `slash-rc cloud off` cuts off that computer's phones.

To remove it for good: `stage: policy`, then `helm uninstall slash-rc --kube-context CTX -n slash-rc-release`, which
deletes the three namespaces and the certificates in them. Then the way in, the DNS records and the host rules.

## What was tested, and what wasn't

On throwaway clusters in Docker, with the real images, on 2026-12-26: k3s 1.36.2, three ARM64 nodes, once with IPv4 only
and once with IPv6 as well, k3s's own Traefik in front.

| | IPv4 only | with IPv6 |
|---|---|---|
| Checks passed, failed, unknown | 507, 0, 0 | 755, 0, 0 |
| The same with enforcement off: connections that then got through | 210 of 210 | 313 of 313 |
| Dedicated-node rule alone, no policies enforced: refused | 187 of 187 | 305 of 305 |
| Checks on a node with both host rules: passed | 42 of 42 | 69 of 69 |
| A machine on the LAN that routes straight to pod addresses | 0 of 18 got through | 0 of 18 |
| Host rule removed: found by the checks | 18 of 18 | 18 of 18 |
| A node that restarted without its host rule: start gates that held | 3 of 3 | 3 of 3 |
| While one stranger sent 20,000 requests: another visitor got in | 8 of 8 times | 8 of 8 |

Also there: both start gates against a stand-in node, with and without policies and with each host rule; the checks
against a cluster they didn't build, with and without the page in it, with Traefik, the example gateway and a stand-in
for the tunnel as the way in; routes, connection caps and visitor addresses through both kinds of Traefik; rollback,
shutdown and removal, also without Traefik. The boot unit ran in a Debian container with systemd. The tunnel's
configuration was checked by cloudflared itself, without connecting.

On a real cluster, on 2026-12-28: k3s 1.36.2 on Raspberry Pis, IPv4 only, with other apps on it, the workloads on one node, the images
from a registry, and a Cloudflare Tunnel in front. 204 checks passed, none failed or stayed unknown, and two don't apply there (routed
IPv6, and the metadata address, which is never contacted). The tunnel's own pod reached the app, the relay, DNS and Cloudflare, and nothing else
that was tried. From outside, everything but the app and `/v1` answered 404, and a private app's name at either address didn't bring that app.

**Not tested:** a restart of a real node, the [two-network test](#client-addresses) and `verify-app` from a second network, a shutdown and return of the
real one, a router's port forward, AMD64 servers (the images build, and ran under emulation), other network plugins, and how many people one
relay carries on a small node and a home line.

## Go or no-go

Decisions that are yours:

- [ ] The way in, knowing who can then change the app's code, and whether your home address becomes public
- [ ] There has been no independent security review ([known limits](threat-model.md#known-limits)): go without one, or
  get one first
- [ ] Who gets an invite, how many computers at once, and whether your line carries it. The relay forwards up to 10
  Mbit/s
- [ ] Who looks after it, and what they do when something is wrong ([incidents.md](incidents.md))

Facts, each checked after the last change:

- [ ] `npm test --prefix deploy` and the lab pass on the commit you release, and the images were built from it
- [ ] The host rule is on every node that may run the workloads or the way in, and still there after a reboot
- [ ] The isolation checks end with exit code 0 **on your cluster**
- [ ] The way in serves these hosts only: a private app's name, asked at the app's and the relay's address, doesn't bring
  the private app
- [ ] If Cloudflare is involved, its settings are the ones [listed above](#ways-in)
- [ ] From outside, the page, the app and `/v1` answer, and everything else gives 404
- [ ] `tools/verify-app.mjs` passes, from two networks
- [ ] The two-network test passes, or you have left `trustedProxies` empty and accept what that means
- [ ] Admission is `invite`, or `open` where the two-network test passed. `maxRooms` comes from [your line](capacity.md), and the
  memory limit from a measurement
- [ ] You have switched it off once for real and brought it back

**No-go**, whatever else is fine: a failed or unknown check, a node without its host rule, a gateway shared with private
apps, or a shutdown nobody has tried.

# How many computers one relay carries

In short: the relay itself is cheap, and your line's upload is what runs out. Measure that, give the relay half of it, and let in
one computer for every 65 kB/s. For the shipped budget of 10 Mbit/s that is **19 computers**.

Nothing here was measured over the internet, or on a small server. The last section says how to do that.

## Choosing the numbers

Every byte the relay passes on is one byte of upload for your line, whichever way it goes. (It is one of download as well, which
home connections have more of.)

1. **Measure the upload**, from the machine that will run the relay, at a busy hour. Not the number in your contract.
2. **Give the relay a share**: half, if anything else uses the line. `usable = Mbit/s × share × 125` is that in kB/s.
3. **Set the budget** to it: `LIMIT_BYTES_PER_SEC = usable × 1000`. The relay never passes on more than this, and shares it
   out evenly when it's short. On Kubernetes that is `relay.limits: { LIMIT_BYTES_PER_SEC: "625000" }` in your values, on one
   server the same name as a line in `deploy/compose/.env`.
4. **Cap the computers** at `usable ÷ 65`: `relay.admission.maxRooms` in your values, or `maxRooms` in
   `config/admission.json`. 65 kB/s is the most one computer may use without a pause, so up to this cap nobody slows
   anybody down, even if all of them send as fast as they're let.

| Upload you measured | Half of it | `LIMIT_BYTES_PER_SEC` | `maxRooms` |
|---|---|---|---|
| 5 Mbit/s | 312 kB/s | 312000 | 4 |
| 10 Mbit/s | 625 kB/s | 625000 | 9 |
| 20 Mbit/s | 1,250 kB/s | 1250000, the default | 19 |
| 40 Mbit/s | 2,500 kB/s | 2500000 | 38 |

This is on the safe side: a session that is being used takes a few kB/s and an idle one next to nothing. You can go higher
once `slash_rc_relay_held_total`, how often the relay had to hold somebody back, stays low while people use it. Beyond 100
computers nothing has been tried, and the relay takes 600 connections in all, computers and phones together. The chart's own Traefik
routes stop at 600 as well: if you raise one, raise both.

If your connection has a monthly allowance: a computer may pass 256 MiB a day (`LIMIT_ROOM_BYTES_PER_DAY`), so at most about 8 GB
a month, in and out. With invites that is per invite. In `open` mode it is per network too, for as many computers as
one may have (`LIMIT_COMPUTERS_PER_NETWORK`, 4): so at most 1 GiB a day, whatever keys they make.

## What was measured

On 2026-12-26, on a Mac mini (Apple M6, 12 cores, Node 26.9.0). The relay ran as a process of its own with the limits it ships
with, except the ones per address, since all pairs came from the same one. A pair is a computer and a phone: their real
connection code, with a made-up session behind it. Everything went over the machine's own loopback: **no TLS, no ingress, no
internet, no small processor.** So the times show what the relay adds, not what anybody will see.

| | 10 pairs | 50 pairs | 100 pairs |
|---|---|---|---|
| **Idle** for a minute: processor, of one core | 0.21 % | 0.24 % | 0.27 % |
| Idle: sent by the relay, per pair | 46 B/s | 46 B/s | 46 B/s |
| **Busy**, 4 kB/s from each computer: processor, of one core | 0.48 % | 0.89 % | 1.26 % |
| Busy: sent by the relay, per pair | 4.3 kB/s | 4.3 kB/s | 4.3 kB/s |
| Busy: added to a message, 95 of 100 within | 0.5 ms | 0.4 ms | 0.4 ms |
| **Everybody opens a long session** at once, 43 kB each: 95 of 100 within | 7 ms | 12 ms | 21 ms |
| **The relay restarts**: back after, half of them / the last | 4.0 / 4.8 s | 3.7 / 4.8 s | 3.7 / 4.9 s |
| **It crashes**: back after, half of them / the last | 2.3 / 3.7 s | 2.3 / 4.6 s | 2.1 / 5.1 s |
| **Three phones stop reading**: the others' messages, 95 of 100 within | 0.8 ms | 2.3 ms | 4.8 ms |
| **A hundred more computers want in** when it's full: turned away with the reason | 100 | 100 | 100 |
| Meanwhile: connected ones lost | 0 | 0 | 0 |
| **Every phone stops reading**, then all go on: everybody has everything after | 0.04 s | 20 s | 50 s |
| **Everybody sends as fast as they're let**: passed on in all | 0.99 MB/s | 1.18 MB/s | 1.18 MB/s |
| Of that per pair, the least and the most, first burst included | 87–109 kB/s | 18–32 kB/s | 8–22 kB/s |
| Memory at the most | 77 MB | 85 MB | 100 MB |

An empty relay takes 61 MB. The most it could be made to use was 170 MB: 100 pairs whose phones had all stopped reading, with the
budgets for traffic lifted. The Kubernetes chart and the Compose file allow 256 MB, 128 of them for Node's heap.

No connection was lost in any of these. The 20 and 50 seconds are the budget of 1.25 MB/s at work: 36 and 72 MB were waiting.

The first runs were worse, and are why some of the relay is as it is: when it was that busy, 88 of 100 phones took it for
gone and hung up. Now a sender has at most 128 KiB on its way, and a phone's small messages pass the big ones.

To repeat it, on your own computer (a few minutes; `--only active` for one part):

```sh
npm ci --prefix relay
node relay/tools/load.mjs --pairs 50
```

## Measuring yours

Two things are different on a real setup: the processor, and everything between the relay and the people.

**The processor.** Run the command above on the machine that will carry the relay, a Raspberry Pi for example. It starts a relay of
its own, for the test only. Look at `cpuPercentOfOneCore` and the memory.

**Everything in between**: TLS, your ingress or tunnel, your line. From a computer *outside* your network, against the relay that
runs, while nobody else uses it. Make one invite that is good for as many computers as you test:

```sh
node relay/tools/invite.mjs make ~/relay-invites.pem --days 1 --computers 10
node relay/tools/load.mjs --pairs 10 --relay wss://relay.example.org/v1 --origin https://app.example.org --invite rc1.…
```

Stay at 20 pairs or fewer: more would run into the limit for one address. `maxRooms` has to leave room for them. The test plays
both ends, so every message crosses that computer's own line twice, out and back in. Afterwards put the invite's id into
`denyInvites`.

*Good enough:* no `connectionsLost`, 95 of 100 messages under a second, and a video call on the same line that doesn't stutter
meanwhile. Write down the date, the machine, the line and the way in with the numbers; they are worth nothing without.

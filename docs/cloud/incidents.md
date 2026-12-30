# When something is wrong with slash-rc Cloud

For whoever runs the hosted app and relay. Local mode doesn't depend on any of it and keeps working throughout.

**First cut it off, then find out.** Switching it off costs people their remote control for a while; their sessions carry on at the
computer. Leaving a bad app up costs them what the app can see. The one thing worth a minute before that is a copy of what a changed
app serves, because it's gone afterwards.

| What you see | How bad | Go to |
|---|---|---|
| The app's files or headers aren't the ones you released | The worst case. Whoever changed them can read and steer sessions | [The app was changed](#the-app-was-changed) |
| Somebody else got into the host, the registry, the DNS or the Cloudflare account | Treat it as the worst case until you know better | [The app was changed](#the-app-was-changed) |
| Somebody got into the relay only | They can see who connects and cut people off. They can't read or steer | [The relay was taken over](#the-relay-was-taken-over) |
| The key that signs invites is out, or computers connect that nobody invited | Strangers use your line, for sessions of their own | [Invites](#invites) |
| Too many connections, everything is slow | A nuisance | [A flood](#a-flood) |
| A phone is lost, or a computer was broken into | One person's sessions | [One phone or one computer](#one-phone-or-one-computer) |

## Switching it off

On Kubernetes `deploy/disable-hosted.sh --context CTX --yes`, on one server `docker compose down`. If neither answers, close the way
in: [operations.md](operations.md#switching-it-off) says how, for a tunnel and for a port.

Anybody can cut off their own computer, without you: `~/.slash-rc/slash-rc cloud off`.

## The app was changed

The app holds the keys of the phone it runs on. A changed one could have copied them, read every session that was shared through
Cloud while it was open, sent messages and allowed commands. It could not reach sessions that weren't shared through Cloud, or
phones paired at home.

**1. Save what it serves, in one command, and switch it off.** If saving doesn't work at once, leave it.

```sh
node tools/verify-app.mjs https://app.example.org --save changed-app        # files and headers, on your computer
deploy/disable-hosted.sh --context CTX --yes                                # on one server: docker compose down
```

This stops the relay first. That ends every open connection, and keys that were copied can't be used any more, since they are only
good through the relay. Then it stops the app.

**2. Tell people now**, before you know everything:

> The slash-rc Cloud app was changed by somebody else between ⟨time⟩ and ⟨time⟩. If you opened it in that time, on every computer
> you use with it: run `~/.slash-rc/slash-rc cloud reset`, which unpairs all Cloud phones and makes new keys. Then look through
> what Claude did in those sessions. On the phone, delete slash-rc from the Home Screen and clear the data of ⟨app host⟩ in the
> browser's settings. Phones paired at home, and sessions shared only at home, aren't affected.

**3. Keep what you'll need**: the saved files, `git log -1` of the checkout you compare them with, the digests that were
running (`kubectl get pods -o yaml`, `docker image ls --digests`), and the logs of the registry, the DNS and the host. slash-rc's own
logs hold no addresses, so they won't name anybody.

**4. Find the way in and close it**: the source, the machine that built the image, the registry, the cluster or server, the DNS, or the
company that ends TLS. Change those credentials from a computer you trust. If the certificate's key was within reach, have the
certificate revoked and make a new key.

**5. Bring it back** from a commit you have read, with images built anew. Keep admission `closed` until `tools/verify-app.mjs`
passes from two networks.

A rollback alone doesn't clean phones. The app asks for its files again each time it opens, so our own service worker gives way to
the good version at once. But a changed app may have installed a worker of its own, which can keep answering in our place. If you
can't rule that out, **give the app a new name** (a new image, `APP_ORIGIN` for the relay, `cloud.app` on every computer). The
relay then refuses pages from the old name, and a new name has no leftovers.

**6. Write down** what happened, when, who could be affected and what you changed, and publish it as a security advisory of the
repository.

## The relay was taken over

It carries frames it can't open, so conversations, approvals and keys are safe. Whoever had it could see addresses, when each
computer and phone was connected and how much they sent, and could cut people off.

1. Switch it off, and replace the machine or the container instead of cleaning it.
2. If the app was served from the same place, this is [the case above](#the-app-was-changed).
3. If the certificate's key was there, have the certificate revoked. The invite key isn't there: the relay only has its public half.
4. Tell people what could be seen. They don't have to pair again. Whoever wants new names towards the relay can run
   `~/.slash-rc/slash-rc cloud reset`.

## Invites

An invite lets a computer use your relay. It opens nobody's session.

- **One invite is being misused**: put its id into `denyInvites`. Its computers are cut off within seconds (on Kubernetes, see
  [who may use the relay](operations.md#changing-things)).
- **The key is out**: `node relay/tools/invite.mjs key <new file>`, give the relay the new public half, and send everybody a new invite.
  Every old one stops working.

## A flood

1. Look at the relay's `slash_rc_relay_refused_total` and `slash_rc_relay_connections`. If refusals go up and the people who are
   connected notice nothing, the limits are doing their work: wait.
2. Set admission to `closed`. Those who are connected stay.
3. If the line itself is full, only somebody in front of it can help: your provider, or a way in through Cloudflare, with [what that
   changes](operations.md#ways-in). Otherwise switch it off until it's over.

## One phone or one computer

- **A lost phone**: on each computer that it was paired with, `~/.slash-rc/slash-rc devices`, then `~/.slash-rc/slash-rc unpair <id>`. It is cut off at once,
  and what it had opened in a chat app is closed there. Then look at `devices` and `status` once more: whoever had it could have ended other things.
- **A computer somebody got into**: they had everything on it, slash-rc's keys included. Once it's clean, unpair every phone with
  `devices` and `unpair`, run `cloud reset`, and pair again.

## Finding out in time

- `node tools/verify-app.mjs https://app.example.org` from a computer that isn't in your network, every day, in a job that tells you when
  it fails. It compares every file and header with a checkout. It sees what that server gives that computer: something aimed
  at one person it would miss
- Certificate transparency alerts for both host names: a certificate you didn't ask for means that somebody else can answer for them
- Two-factor sign-in for everything that can change the app: the repository, the registry, the DNS, the hosting
- A practised switch-off. Do it once for real while nobody depends on it, and write down how long it took

## How people report something to you

[SECURITY.md](../../SECURITY.md) tells them how. Before you let anybody in, turn on private vulnerability reporting for the repository
and make sure that somebody reads it.

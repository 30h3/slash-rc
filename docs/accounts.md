# Accounts in slash-rc Cloud

slash-rc at home needs no account, and neither does Cloud on [a relay of your own](cloud/self-hosting.md). The relay that we run lets in the
computers of people who signed in with GitHub. [`accounts/`](../accounts) is the small service for that, at `account.slash-rc.ai`: it says which
computers may use the relay, and gives each of them a pass that the relay can check by itself.

**It can't open a session.** A session is opened by keys that a computer and a phone gave each other when they were paired. They never come here,
and nothing that this service gives out has one in it. The worst that somebody can do with an account is to use its place at the relay.

**State: written, and tried against a stand-in for GitHub, also in Cloudflare's own runtime on one computer. Not running anywhere yet.**

## Who learns what

| | Learns | Doesn't learn |
|---|---|---|
| The account service | Your number and your name at GitHub. For each of your computers a key, the day it was added and the day it last got a pass. Your internet address, for as long as a request takes | Your email address. What a computer is called, which sessions it has and which room at the relay is its own. Your phones, but for whether the iPhone app is signed in |
| GitHub | That you signed in to slash-rc Cloud, when, and from which internet address | Which computers you add, and all that comes after |
| The relay | What it learns [without accounts as well](cloud/threat-model.md#who-can-do-what), and the random number in a computer's pass. So it can tell that two computers belong together | To whom |
| Whoever runs both, or gets into both | Could put the two together: which GitHub account is connected, when and from where. Neither of them writes that down | What is in a session |

The service writes no log. It runs at Cloudflare, which sees the same requests, counts for about a minute how many came from an internet address, and
keeps statistics.

## What is kept

Four tables, in [`0001_accounts.sql`](../accounts/migrations/0001_accounts.sql). Everybody sees all that is kept about them on their account's page,
and a test compares that page with the tables. A day is only a day: there is no time of day anywhere but in what is good for some minutes.

| | What | What for | Until |
|---|---|---|---|
| **A person** | Who vouches for them, `github`, and their number there | Knowing them again, also under another name | They delete the account, or nobody has used it for a year |
| | Their name there, as of the last sign-in | They can tell which account they are in | The same |
| | A random number, the *ticket* | It is in their passes in place of a name. The relay counts by it, and its operator can shut somebody out by it | The same |
| | The day they signed up, and the last day of use | The second one is for that year | The same |
| | The last day they may use Cloud, if there is one | [Shutting somebody out](#shutting-somebody-out), and later for whoever has paid | The same |
| **A computer** | The key that it made for this account | Knowing it again. The two words that it is called by come from this key | It is removed, or hasn't asked for a pass for a year |
| | The day it was added, and the day it last got a pass | Seeing which one it is, and whether it is still in use | The same |
| **A sign-in** | A fingerprint of its secret, whether it is a browser or the iPhone app, its first and its last day | Knowing it again, and a list to sign out from | Signing out. A browser after 30 days, the app after 180 without use. There are ten at most |
| **What is good once** | Fingerprints of links, claims and codes, whose they are, and the key of the computer that asked for a link. Which ways back from GitHub have been used | Each works once | They are good for ten minutes, a code for one. The row goes within ten more |

A fingerprint is the SHA-256 of 32 random bytes. Whoever reads the database can neither sign in with it nor add a computer.

Deleting an account deletes its row, and everything that belongs to it goes in the same step. Cloudflare can bring back earlier states of the
database, for 7 days on its free plan and for 30 on the paid one, and nobody can turn that off. **Whoever does bring one back brings back
accounts that people have deleted.** So don't, or delete them again right away.

## Signing in, and adding a computer

Signing in asks GitHub for nothing: no scope, so it says who somebody is and no more than anybody can look up there. The token that comes with it is
used for that one question and given back at once.

A computer gets in in one of two ways, and each needs somebody who is signed in:

- **With a link.** The computer asks for one and shows it, with two words. The link is good for ten minutes. Its page shows the same two words, and
  somebody says yes or no to them.
- **With a claim.** The iPhone app has the service make one, and gives it to a computer over their connection at home. No page is needed.

The two words are made from the computer's key ([`names.mjs`](../lib/cloud/names.mjs)), so that nobody here has to know what a computer is called.
They tell your own computers apart. They aren't proof: whoever tries 65,000 keys has one with the same words.

One account takes 20 computers. One that is added to a second account leaves the first.

## A pass

The same as [an invite](../relay/README.md#who-may-use-it), so a relay needs nothing new for it but this service's public key: `rc1.<payload>.<signature>`,
and in the payload the ticket, the second at which it ends, and how many computers may be connected with it at once, 3. It is good for three days, and
a computer asks for a new one every day.

- So nobody who is in notices when the service is away for a day.
- And a computer that was removed, or whose account was deleted, can go on for up to three days with the pass that it has. All the pages say so.
  To end it at once, the relay's operator puts the ticket into `denyInvites`, which ends it for all of that person's computers.

A new pass needs nothing written down. That it was a day of use is noted afterwards, if possible.

## What a computer sends

A computer signs what it wants with a key that it made for this account and uses for nothing else. It signs this text, in UTF-8, with a zero byte
between the parts:

`slash-rc account v1` · what it wants, `asks`, `computers` or `pass` · the service's host name · its public key · the time in seconds · with `computers`
also the claim's fingerprint, its SHA-256 in base64url

So a request is good for one thing, at one service, for five minutes. [`proof.mjs`](../lib/cloud/proof.mjs) has it, for both ends.

| Request | With | Answer |
|---|---|---|
| `POST /v1/asks` | `{ key, at, proof }` | `{ ask, until }`. The link is `/add/<ask>` |
| `POST /v1/computers` | `{ key, at, proof, claim }` | `{ pass, until }` · 404 `claim`: there is none like that, any more · 409 `many`: 20 already |
| `POST /v1/pass` | `{ key, at, proof }` | `{ pass, until }` · 404 `computer`: it's in no account · 403 `over`: the account's time is |

The iPhone app opens `/in/github?app=ios&challenge=<the SHA-256 of a secret of its own, in base64url>` in the system's sign-in window. It is called back
at the address in `APPS`, with a `code` that is good for one minute, together with that secret. The sign-in that it gets for it goes along as
`Authorization: Bearer …`:

| Request | With | Answer |
|---|---|---|
| `POST /v1/signin` | `{ code, verifier }` | `{ token, name, by }` · 404 `code` |
| `GET /v1/me` | the sign-in | `{ name, by, until }`, the last one `null` or a day such as `2027-02-01` |
| `POST /v1/claims` | the sign-in | `{ claim, until }` |
| `POST /v1/signout` | the sign-in | 204 |
| `DELETE /v1/me` | the sign-in | 204, and the account is gone |

All of them can also say, as `{ "error": { "code": … } }`: 400 `bad`, 401 `signin`, 403 `proof` or `origin`, 409 `clock` with the service's time as `now`,
413 `size`, 429 `often`, 503 `later`. The last two come with `Retry-After`. Times are in seconds. A web page gets none of these answers, only programs do.

## What it has to withstand

What somebody could want is another person's place at the relay, or to be in the way. This is what stops them, each with a test that fails without it:

- **Each link, claim, code and way back is good once,** for its time, and for the one that it was made for. A change looks up what it depends on in
  the same step in which it uses it up, so of two at the same moment one gets it.
- **Another website** can't press a button here: a form has to come from this address, and every page is closed to frames. Nor can it begin a
  sign-in, which would otherwise make an account of any visitor whom GitHub knows.
- **Somebody else's way back from GitHub** is worth nothing: what goes to GitHub and comes back is sealed, belongs to one browser, and GitHub checks
  a secret that only the service knows (PKCE).
- **A code that another app catches** needs the secret of the app that asked for it.
- **Guessing** hits 32 random bytes. From one internet address (for IPv6 its first 64 bits) there are 60 requests a minute, and 10 for links, as
  counted at each of Cloudflare's places.
- **When the database fails** in the middle, nothing has changed, and nothing was used up.

What stays is in the [threat model](cloud/threat-model.md#accounts).

## Running one

For a relay for other people. For yourself, and for people whom you know, [invites](cloud/self-hosting.md#connect-a-computer) are less work.

You need a domain at Cloudflare, Node 22.19 or later, and the repository with Cloudflare's tool, which is pinned: `npm ci --prefix site/cloudflare`. In
what follows, `wrangler` stands for `npm exec --prefix ../site/cloudflare -- wrangler`, and all of it is typed in the folder `accounts`.

1. **At GitHub**, as an organization or as yourself: *Settings*, *Developer settings*, *OAuth apps*, *New OAuth app*. The callback address is
   `https://account.example.org/in/github/back`, exactly. *Enable Device Flow* stays off. Then *Generate a new client secret*, and copy it.
2. **Your addresses** go into `wrangler.jsonc`: the route, `ORIGIN` and `SITE`. `SITE` has to have `/terms` and `/privacy`: the pages link to them.
3. **The database.** `wrangler login`, then `wrangler d1 create slash-rc-accounts`. The id that it prints goes into `wrangler.jsonc`, in place of
   the zeros. Then `wrangler d1 migrations apply slash-rc-accounts --remote`.
4. **The three secrets.** Each goes straight to Cloudflare from where it is made or typed, and is shown to nobody:

```sh
node keys.mjs seal
node keys.mjs sign         # shows a public key, for the relay
node keys.mjs github       # asks for the client ID and the client secret
```

5. **The relay** gets that public key in `INVITE_PUBLIC_KEY`, beside your own if you give out invites as well, and the mode `invite`.
6. `wrangler deploy`. Then sign in, add a computer, delete the account, and see that nothing is left:
   `wrangler d1 execute slash-rc-accounts --remote --command "SELECT (SELECT count(*) FROM people) + (SELECT count(*) FROM signins)"`.

**Cloudflare's plan.** The free one takes 100,000 requests a day, and 100,000 written rows in the database. After that the service stands still until
midnight UTC. Computers that are in don't notice, but nobody new gets in, and somebody can bring that about on purpose from a few addresses. For other
people take the paid plan.

**New secrets**, with the same three lines. `seal` at any time: whoever is signing in just then begins again. `github`: make a second client secret
first, and delete the old one at GitHub afterwards. `sign`: the relay needs the new public key beside the old one, and until it has it, computers go on
with the pass that they have, for two days at least. Take the old key out three days later. If somebody else may have it, take it out at once.

### Shutting somebody out

At once, and only at the relay: their ticket in `denyInvites`. For good, a last day that has passed:

```sh
wrangler d1 execute slash-rc-accounts --remote --command "UPDATE people SET until = 0 WHERE by = 'github' AND name = 'octocat'"
```

They still see their account, and can delete it. Whoever does that and signs in again has a new one, without that day: nothing is kept about people who
have left, not even that they were shut out.

### Turning it off

`wrangler secret delete GITHUB` ends signing in. Computers that are in stay in, and their owners can still use the pages for as long as their browser
is signed in. To end everything, set the relay to `off`; then `wrangler delete`, and `wrangler d1 delete slash-rc-accounts` for all that is kept.

## Later: Apple

The button is prepared, and there is no code behind it. What Apple does differently, for whoever writes it:

- It comes back with a form from its own site instead of a link, so the cookie that a way back is tied to doesn't come along (`SameSite=Lax`).
- It wants its token revoked when an account is deleted, so that has to be kept, sealed, or asked for again.
- There is no name to show, only what somebody lets Apple say, and only the first time.
- The button has to look the way Apple says, with its own logo.

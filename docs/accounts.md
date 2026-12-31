# Accounts in slash-rc Cloud

slash-rc at home needs no account, and neither does Cloud on [a relay of your own](cloud/self-hosting.md). The relay that we run lets in the
computers of people who signed in, today with GitHub and later also [with Apple](#apple). [`accounts/`](../accounts) is the small service for that,
at `account.slash-rc.ai`: it says which computers may use the relay, and gives each of them a pass that the relay can check by itself.

**It can't open a session, and being signed in opens none.** A session is opened by keys that a computer and a phone gave each other when they were
paired. They never come here, and nothing that this service gives out has one in it. A new phone that is signed in waits here until a person types
[its number](#letting-in-a-phone-by-its-number) on a device that is in already. Somebody else who gets into an account can use its places at the
relay, and be in the way of a phone that waits: [all that they can do](cloud/threat-model.md#accounts).

**State: open as a free beta.**

## Who learns what

| | Learns | Doesn't learn |
|---|---|---|
| The account service | Your number and your name at GitHub, or your number at Apple, where every company gets another one for you. The user name that you pick, whom you are connected with, whom you have asked, and whom you have blocked. For each of your computers a key, the day it was added and the day it last got a pass. Your internet address, for as long as a request takes. While one of your devices lets in a phone, which one that is, when, and how long the messages are that the two send each other | Your email address. What a computer is called, which sessions it has and which room at the relay is its own. Your phones, but for whether the iPhone app or the web app is signed in. The number on a phone that waits, and what the two say. Which sessions you share with whom, and whether you do |
| GitHub or Apple, whichever you sign in with | That you signed in to slash-rc Cloud, when, and from which internet address | Which computers you add, and all that comes after |
| The relay | What it learns [without accounts as well](cloud/threat-model.md#who-can-do-what), and the ticket in a computer's pass, a number that stands for its owner. So it can tell that two computers belong together | To whom |
| Whoever runs both, or gets into both | Could put the two together: which account is connected, when and from where. Neither of them writes that down | What is in a session |

The service writes no log, but for the error code of GitHub or Apple when that one refuses a sign-in, or which part of Apple's answer was wrong, and
only `wrangler tail` shows that. Cloudflare runs it, and keeps logs of its own, with internet addresses, for up to 31 days. Whoever runs the service
can look at what Cloudflare shows of them: each request while it happens, with `wrangler tail`, and in the dashboard the addresses, paths and
browsers of the requests that a security rule stopped.

## What is kept

Eleven tables, in [`accounts/migrations`](../accounts/migrations). Everybody sees all that is kept about them on their account's page, and a test compares that
page with the tables. A day is only a day: there is no time of day anywhere but in what is good for some minutes.

| | What | What for | Until |
|---|---|---|---|
| **A person** | Who vouches for them, `github` or `apple`, and their number there | Knowing them again, also under another name | They delete the account, or nobody has used it for a year |
| | Their name at GitHub, as of the last sign-in. For whoever comes with Apple [a name from us](#apple) | They can tell which account they are in | The same |
| | The *ticket*: a number that stands for them at the relay; only we can tell whose it is. It is made from who vouches for them and their number there, with a key of the service's, so it is the same when they delete their account and sign up again | It is in their passes in place of a name. The relay counts places and traffic by it, and its operator can shut somebody out by it | The same |
| | The day they signed up, and the last day of use | The second one is for that year | The same |
| | The last day they may use Cloud, if there is one | [Shutting somebody out](#shutting-somebody-out), and later for whoever has paid | The same |
| | Their user name, and the day they picked it | [People](#user-names-and-people) find each other by it, and it can be changed once in 7 days | The same, or they pick another one |
| **A user name** that is in use, or was | A fingerprint that takes a key of the service's to make, and whose it is or was | Nobody else gets it for 90 days, so that nobody passes for them | 90 days after they gave it up. One that we [took away](#taking-a-user-name-away) stays for good, without saying whose it was. **If they delete their account, it stays for these 90 days without saying whose it was** |
| **The days on which somebody picked a user name** | The days, and a fingerprint of the person at GitHub or Apple that takes a key of the service's to make | One name in 7 days and five in 90 for each person, so that nobody uses names up by signing up again and again | 90 days after each, **also if they delete their account** |
| **A request** to connect | Who asked, the name that they typed, the day, whom it was for, and whether that one is shown it | The other one can accept it. Whoever asked isn't told of a no | It is accepted or taken back, either of the two deletes their account, or after 30 days |
| **A no** | Who said it, until when it holds, and a fingerprint of the other person at GitHub or Apple. It takes a key of the service's to make, and is another one for each who says no | They can't ask again for 30 days, also not by taking the request back or signing up anew | After these 30 days, also if the other one deletes their account. Whoever said it asks the other one, or deletes their account |
| **A connection** | Which two, since which day, and a random number for it | They can share sessions. The number is how their computers know the connection when one of them has a new user name | One of them ends it |
| **A block** | Who has blocked whom, the name that one had then, the day, a random number to lift it by, and a fingerprint as for a no | They can't ask again, also not with a new account | It is lifted, or whoever blocked deletes their account. **If the blocked one deletes theirs, the name and whose it was go, and the fingerprint, the day and the number stay** |
| **A computer** | The key that it made for this account | Knowing it again. The two words that it is called by come from this key | It is removed, or hasn't asked for a pass for a year |
| | The day it was added, and the day it last got a pass | Seeing which one it is, and whether it is still in use | The same |
| **A sign-in** | A fingerprint of its secret, whether it is a browser, the iPhone app or the web app, its first and its last day | Knowing it again, and a list to sign out from | Signing out. A browser after 30 days, an app after 180 without use. There are ten at most |
| **What is good once** | Fingerprints of claims and codes, and of links that somebody said yes or no to, and whose they are. Which ways back from GitHub have been used | Each works once | They are good for ten minutes, a code for one. The row goes within ten more |
| **A door** | Its name and those of the visits to it, all of them random. The fingerprint of the sign-in of the phone that waits there. Of each device that has come, the fingerprint of its sign-in, or a computer's key. What the two have said to each other, sealed. At [a guest's door](cloud/protocol.md#a-guests-door), whose computers it is for | [Letting in a phone](#letting-in-a-phone-by-its-number) | The phone leaves or is signed out, or for ten minutes. The row goes within ten more |

Every other fingerprint is the SHA-256 of 32 random bytes. Whoever reads the database can neither sign in with it nor add a computer.

Deleting an account deletes its row, and everything that belongs to it goes in the same step, also from the lists of the people that they were connected with.
Their name goes from others' requests and blocks as well. **What stays are fingerprints that take a key of the service's to make, and without that key nobody can tell
whose they are:** of its user names, and of the person with the days on which they picked them, for 90 days; of the person with whoever said no
to them, for the rest of the 30 days, and with whoever has blocked them, until that is lifted. Cloudflare can bring back earlier states of the database, for 7
days on its free plan and for 30 on the paid one, and nobody can turn that off. **Whoever does bring one back brings back accounts that people have deleted.**
So don't, or delete them again right away.

## Signing in, and adding a computer

Signing in asks GitHub for nothing: no scope, so it says who somebody is and no more than anybody can look up there. The token that comes with it is
used for that one question and given back at once. [Apple](#apple) is asked for nothing either.

A computer gets in in one of three ways, and each needs somebody who is signed in:

- **By its own code.** A computer that is in no account shows a pairing code all the same, which also says how its key begins. The app on a phone that is
  signed in reads it and asks: "Add amber falcon to octocat's account?" After a yes it tells the service the fingerprint of a claim that is in the
  code already, made from its secret, and the computer, which asks every 3 seconds with the claim itself, is in. Then the two pair by the same code, with
  the number, as always. Whoever says yes first has the claim, a second one hears that, and only a computer whose key begins as the code says gets in with it.
  So whoever photographs a code can't put a computer of theirs into the account of the person who says yes. They can say yes themselves, with an
  account of their own, as with a link: then the computer says whose it is in.
- **With a link.** The computer asks for one and shows it, with two words. The link is good for ten minutes. Its page shows the same two words, and
  somebody says yes or no to them. Until then nothing is written down for it: it carries the computer's key and its end, sealed. A link adds only a
  computer that is in no account, so whoever else sees it can't take one that is in yours, and its page says so.
- **With a claim from the iPhone app**, which has the service make one and gives it to a computer over their connection at home.

The two words are made from the computer's key ([`names.js`](../web/names.js)), so that nobody here has to know what a computer is called.
They tell your own computers apart. They aren't proof: whoever tries 65,000 keys has one with the same words.

One account takes 20 computers. A claim, like a link, adds only a computer that is in no account, or in the same one already. One that is in
somebody else's stays there, and the phone hears whose it is: only the computer itself, with `/slash-rc cloud leave`, or that account's owner takes
it out.

## A pass

The same as [an invite](../relay/README.md#who-may-use-it), so a relay needs nothing new for it but this service's public key: `rc1.<payload>.<signature>`,
and in the payload the ticket, the second at which it ends, and how many computers may be connected with it at once, 3. It is good for three days, and
a computer asks for a new one every ten minutes while Cloud is in use there.

- So nobody who is in notices when the service is away for a day.
- And a computer that was removed, or whose account was deleted, hears so within ten minutes and hangs up. One that can't reach the service, or
  whose slash-rc somebody has changed, can go on with the pass that it has, for three days at the latest. All the pages say so.
  To end it at once, the relay's operator puts the ticket into `denyInvites`, which ends it for all of that person's computers, also after they
  delete their account and sign up again.

A new pass needs nothing written down. That it was a day of use is noted afterwards, if possible.

## Letting in a phone by its number

A phone that is signed in waits at its account's *door* and shows six digits. A person types them on a device that is in already, a computer or another
phone, and with them the two agree on a key. [The protocol](cloud/protocol.md#at-the-door) has all of it, and why nobody who runs this service, or is signed in
to the same account, gets in by that. What the service does is little:

- **It keeps doors.** A phone waits at one at a time, for ten minutes, and of an account's doors the newest three stay. Three devices can come to one,
  only of the same account, and never the phone that waits there itself.
- **It passes on what is said there**, each thing once and in its order, eight from either end on a visit. Whoever asks waits for up to 25 seconds, and
  the service looks every 0.4 seconds at first and later every 1.4.
- **It promises nothing.** What it says about doors and visits can keep a phone out and lets none in: the two devices count the guesses at a number
  themselves, and believe nothing here.

## User names and people

Nobody needs a user name to use Cloud. It is for sharing a session with somebody else, who needs an account and a user name as well. Accounts by Apple have only
the name that we made up, so right after the first sign-in the page asks for a better one, with *Later* beside it.

- **A user name** is 3 to 20 of `a` to `z`, `0` to `9` and `-`, with no `-` at an end or beside another. Capital letters count as small ones. Some are reserved
  ([`handles.mjs`](../accounts/src/handles.mjs)), and so is every pair of words that a computer or an account by Apple can have. In use or given up lately is the same answer.
- **Nobody passes for the service, and nobody is insulted by a name.** Names such as `support-team`, `admin1` or `anthropic-official` can't be had, nor can those with an insult, a slur, or a sexual or hate
  word in them, also with digits for letters or hyphens in between. "That name can’t be used. Pick another one." is all that the person hears, and it doesn't count as one of their names. It is a list
  of clear cases in some languages and no more: what gets by it can be [reported and taken away](#taking-a-user-name-away). Reserved words and all of this are checked when a name is picked, so names from before stay.
  How to add a word stands in [`words.mjs`](../accounts/src/words.mjs), and for a role or a company in `handles.mjs`.
- **It can be changed once in 7 days, and there are five in 90 days.** That counts for the person at GitHub or Apple, also if they delete their account and sign
  up again. Nobody else gets the old one for 90 days, also after its account was deleted, and then not even the same person.
- **It comes beside the name from GitHub and doesn't take its place,** where a computer says in whose account it is. Anybody can pick your GitHub name as their
  user name here. Only GitHub's own word shows you that a computer is in a stranger's account.
- **Nobody can be searched for.** Whoever types a whole name asks that person, and hears "asked" whether there is such a name or not, and whether that person
  has said no or blocked them. That somebody has a name one can find out all the same, by trying to take it.
- **A request goes to whoever has the name on that day.** If nobody has, it reaches nobody later either, until somebody asks by that name again. 20 can be open,
  and each is over after 30 days, or when either of the two deletes their account. So whoever sees a request go before that knows that there was somebody, but not
  whether they had said no: it goes the same way then. Somebody who has asked you and whom you ask is connected with you at once.
- **A no holds for 30 days, and a block until it is lifted,** for the person and not for the account or the name. Whoever has GitHub and Apple is two persons
  here.
- **Whoever asks first stands first in the list,** and it shows 50. Those who ask later wait until there is room, and the list says how many they are. So a
  crowd can't push a request out that is there already. Whoever expects somebody who isn't in it asks them by their name: if they have asked, the two are
  connected at once.
- **Being connected shares nothing.** It lets the other one's phone wait at [your door](cloud/protocol.md#a-guests-door), as a guest, and once, for each phone,
  you type the number that it shows. 50 people at most.
- **Either one can end it, or block the other one,** who isn't told, but sees that the connection is gone. The service then opens no further door. A phone that
  is a guest at a computer already is known only to that computer, so the computer asks who is connected still (`people`), and lets go of the others' phones.
  While it can't reach the service, they stay.

## At the computer

Where the service is comes from [`public.mjs`](../lib/cloud/public.mjs), a constant that stays `null` until it opens, so that no variable, file or
project can send a computer elsewhere. Addresses of one's own in `config.json` count whole: never somebody's own relay with this service. With a
pass of one's own (`invite`) there is no account at all, and nobody is asked to sign in.

- **`/slash-rc cloud` on a computer that is in no account** shows a code, the two words, and below them a link. The code is the one that a phone
  pairs by, so whoever scans it signs in on that phone, says yes, and goes on there. The link is for whoever has no phone at hand, on any device.
  So this computer needs no browser, and it is the same on a server and over SSH. Claude Code shows both in the terminal, and other tools show them to
  the person too. slash-rc gives neither to the model, in no tool, because whoever has one of them can add the computer to
  their own account; Claude Code may still keep what the hook showed in the session's own file, which the model can read. In Claude's desktop
  app, which shows nothing of what the hook says, a page with both opens in the browser. Claude is told that it has, what to do there, and not where it is;
  and where no page can open, that `slash-rc cloud pair` in a terminal shows them. Two sessions that ask at once get the same code and the same link.
- **Then it goes on by itself.** The computer asks every 3 seconds, once for both, whether somebody said yes, until the code and the link have run out.
  Once it is in, it connects, and the phone that has scanned the code pairs, with its number. If somebody said yes to the link, the code is still good
  for a phone. After a restart of the daemon the code is over, and the link isn't. Somebody who says no to the link ends both: the computer hears so the
  next time it asks, stops asking, and the command typed again gets new ones. If the account is full, the computer says so and goes on asking.
- **A new phone gets in by its number.** Once the computer is in an account, `/slash-rc confirm <number>` is also for a phone that is signed in there and [waits at
  the door](cloud/protocol.md#at-the-door). Whoever waits at this computer itself comes first: if a phone that has scanned its code shows that number, or somebody in
  a chat app, it goes nowhere else. Whoever typed it hears after 15 seconds at the latest that the phone is in, why it isn't, or that it hasn't answered yet; the
  computer then goes on looking for up to half a minute more without them. Before it asks at the door it notes the number, in `door.json` (0600), so that each is
  one guess, also if slash-rc starts anew. The log says how it ended, and neither the number nor the phone's name.
- **In whose account the computer is now** is said in one line, "This computer is in the slash-rc account of octocat (GitHub) now. Not you?
  /slash-rc cloud leave": beside every code for a phone through Cloud (in the terminal, on its page, in every tool and through Claude), in every
  answer to `/slash-rc cloud` while the computer is in an account, in every tool, and when somebody types the number of a phone that came by a code
  from before anybody had signed in. `/slash-rc status` and `slash-rc cloud status` name the account too. So if a stranger was quicker with
  the code or the link, whoever typed `/slash-rc cloud` hears of it on their phone, which says that somebody else is adding this computer, and here the next
  time they type `/slash-rc cloud` or look at the status. `/slash-rc cloud leave` ends the code that is shown, too.
- **The iPhone app's tap** brings a claim along. Without one the computer answers 409 `pass`, which the app reads as "sign in". If the answer to a
  claim gets lost, the computer asks for its pass, and is in all the same. A computer that is in somebody else's account answers a claim with 409
  `taken`, which the app shows as it is: "Your computer is in the slash-rc account of thief (GitHub). If that isn't yours, type /slash-rc cloud
  leave on your computer, then try again."
- **While Cloud is in use** it gets a new pass every ten minutes, at moments of its own. The relay goes by the pass that a computer came with, so in a
  pass's last day the computer comes back with the newest one, at a moment when no phone is connected.
- **It ends** when the service says `computer` (removed, or the account deleted) or `over`: the computer forgets its pass, says so, and stops
  asking. Its sessions go on at home. While the service is away nothing happens, for up to three days.
- **`/slash-rc cloud leave`**, typed by a person, or `slash-rc cloud leave` in a terminal of their own, never from a tool's shell, takes the
  computer out of its account, also to move it to another one. It forgets key and pass first, here and on disk, then hangs up, and only then tells
  the service, with the old key; a pass that comes late, for that key, changes nothing. If the disk is full, it says so, stays hung up, and the next
  try finishes it. Its phones stay paired. It makes a new key, so it has other words afterwards. Where the service can't be reached, or slash-rc
  ends before the service has heard, the computer is out all the same and the account lists it until somebody removes it there; the command says
  so when it can. `slash-rc cloud reset` forgets the account in the same way, first of all, and every phone that comes through Cloud with it. It as
  well runs only for a person.
- **`slash-rc cloud status`** says in whose account it is: "In the account of octocat (GitHub) as amber falcon: https://account.slash-rc.ai".

It asks the service for something only when somebody has asked for Cloud: `/slash-rc cloud`, the tap, or while a session is shared that way. What it
sends is in the next part, and nothing more: nothing about a session, a phone or its own name. It keeps, in `cloud.json` (0600), its key for the
account, its pass and when it got it, the account's name and where it is from, and while somebody signs in, until when. No log
has a link, a code, a claim or a pass in it, and the config that a tool or a test prints doesn't show a pass of one's own. The account's name goes to the
model, so the computer takes it only as GitHub's names are: letters, digits, `-` and `_`, at most 39. Anything else is no name at all.

## What a computer sends

A computer signs what it wants with a key that it made for this account and uses for nothing else. It signs this text, in UTF-8, with a zero byte
between the parts:

`slash-rc account v1` · what it wants, `asks`, `computers`, `pass`, `people`, `leave`, `look` or `visits` · the service's host name · its public key · the time
in seconds · with `computers` also the claim's fingerprint, its SHA-256 in base64url, with `pass` the link's, while somebody signs in with it, and with `visits`
that of `[say,have,wait]`, the three as they are sent, as JSON without a space

So a request is good for one thing, at one service, for five minutes. [`proof.mjs`](../lib/cloud/proof.mjs) has it, for both ends. With `computers` the link
isn't signed: the service has sealed it for that one key itself.

| Request | With | Answer |
|---|---|---|
| `POST /v1/asks` | `{ key, at, proof }` | `{ ask, until }`. The link is `/add/<ask>` |
| `POST /v1/computers` | `{ key, at, proof, claim, ask? }` | `{ pass, until, name, by, handle }`: it's in, by the claim, or because somebody said yes to its link (`ask`) meanwhile · 404 `claim`: there is none like that, yet or any more · 404 `used`: nor will `ask` add it, because somebody said no to it · 409 `many`: 20 already, and the claim stays good · 409 `taken`: it's in somebody else's account, and the claim, which came from the iPhone app, stays good |
| `POST /v1/pass` | `{ key, at, proof, ask? }` | `{ pass, until, name, by, handle }` · 404 `computer`: it's in no account · 404 `used`: nor will `ask` add it, because somebody said no to it · 400 `bad`: `ask` is no link of this key's · 403 `over`: the account's time is |
| `POST /v1/people` | `{ key, at, proof }` | `{ handle, people: [{ id, name, since }] }`: the account's user name, or `null`, and whom it is connected with. `id` stays the same as long as the connection lasts, also when `name` changes · 404 `computer` |
| `POST /v1/leave` | `{ key, at, proof }` | 204: the account no longer lists it, and the computer makes a new key · 404 `computer`: it was in no account |
| `POST /v1/look`, `POST /v1/visits` | `{ key, at, proof }`, and `say`, `have` and `wait` with the second one | To let in a phone: [at the door](cloud/protocol.md#the-requests) |

`handle` is the user name, or `null`. `name` and `by` are the account's, so that the computer can say in whose account it is: "In the account of octocat
(GitHub) as amber falcon."

## What an app sends

An app opens `/in/github?app=ios&challenge=<the SHA-256 of a secret of its own, in base64url>`, the web app with `app=web`, and `/in/apple` for
Apple. It is called back at its address in `APPS`: with a code that is good for one minute, together with that secret, or with why there is none,
which is `declined`, `late`, `away`, `often` or `ours`.

| | It is called back at | Its sign-in goes along |
|---|---|---|
| The iPhone app, from the system's sign-in window | `ai.slash-rc.app://in?code=…` or `ai.slash-rc.app://in?error=…` | As `Authorization: Bearer …` |
| The web app | `https://app.slash-rc.ai/#in=…`, for the one and the other. No browser sends to a server what stands behind the `#` | As `signin` in what it sends |

| Request | With | Answer |
|---|---|---|
| `POST /v1/signin` | `{ code, verifier, signin? }`. `signin`: the one that the app had before, whoever's it was. It ends once the new one is there | `{ token, name, by, handle, computers }`, the last one how many are in the account · 404 `code` |
| `POST /v1/signin/apple`, only from the iPhone app | `{ code, verifier, signin? }`, the code from Apple itself: [see there](#apple) | The same · 404 `code` · 404 `nothing` as long as it's closed |
| `GET /v1/me`, for the web app `POST` | the sign-in | `{ name, by, handle, next, until, computers }`. `until` is `null` or a day such as `2027-02-01`. `handle` is the user name or `null`, and `next` the day from which it can be changed, or `null` if that is now |
| `POST /v1/handle` | the sign-in and `{ handle }` | `{ handle, next }`, also for the one that they have · 409 `soon`, with `next`: picked one less than 7 days ago, or five in 90 days, also with an account that they have deleted · 409 `taken`, and with `why: "unfit"` if nobody can have that name. Then say "That name can't be used. Pick another one." |
| `GET /v1/people`, for the web app `POST` | the sign-in | `{ handle, people: [{ id, name, since }], asks, more, asked, blocked }`. `asks` and `asked` are lists of `{ name, since }`: who asks to be connected, 50 at most and the first one first, and whom this person has asked. `more`: how many ask beyond those. `blocked`: `{ id, name, since }`, by the name of that day, and `name` is `null` once that account is deleted |
| `POST /v1/people/ask` | the sign-in and `{ name }` | `{ is }`: `asked`, whatever comes of it, or `connected`, if that one had asked before or they are already. A block of one's own is lifted by it · 409 `handle`: no user name yet · 409 `self` · 409 `many`, with `of`: `asked`, 20 are open, or `people`, there are 50 |
| `POST /v1/people/accept` | the same | 204 · 404 `person`: there is no such request (any more) · 409 `many`, with `of`: `people`, or `theirs`, the other one has 50 |
| `POST /v1/people/block` | the same | 204 · 404 `person`: they aren't connected, and that one hasn't asked |
| `POST /v1/people/decline`, `/cancel`, `/end` and `/unblock` | the same | 204, also if there was nothing to do. `cancel` takes a request of one's own back. `unblock` also takes `{ id }` in place of the name |
| `POST /v1/claims` | the sign-in | `{ claim, until }`, for the iPhone app to bring to a computer |
| | the sign-in and `{ hash, key }`: the fingerprint of the claim in a computer's code, and the first 8 characters of that computer's key | `{ until }`, also if it's said again · 409 `taken`: somebody else was first · 409 `many`: 20 already. The computer comes in as soon as there is room |
| `POST /v1/signout` | the sign-in | 204 |
| `DELETE /v1/me` | the sign-in of the iPhone app | 204, and the account is gone |
| `POST /v1/doors`, `/v1/doors/talk` and `/v1/doors/leave` | the sign-in, and what stands there | To be let in: [at the door](cloud/protocol.md#the-requests) |
| `POST /v1/look`, `POST /v1/visits` | the same | To let in another phone: [at the door](cloud/protocol.md#the-requests) |

All that is asked here, by a computer or by an app, can also be answered with `{ "error": { "code": … } }`: 400 `bad`, 401 `signin`, 403 `proof` or `origin`,
409 `clock` with the service's time as `now`, 413 `size`, 429 `often`, 503 `later`. The last two come with `Retry-After`. Times are in seconds.

**Of web pages only the web app's may ask,** by its exact origin, for what an app needs and not for what only a computer sends. It sends `POST` as
`text/plain`, with no header of its own, so its browser asks once and not twice. Nothing under `/v1/` looks at a cookie, so a page that is signed in
here is of no use to it.

**Another app on the iPhone can say that `ai.slash-rc.app` is its own.** Our code is worth nothing to it: iOS hands the answer only to the app that began this
sign-in, and the code needs the secret of the app that asked. But such an app can begin a sign-in of its own in our name. iOS then says which site it wants to
sign in to, and asks. If the person goes on, and GitHub knows them already, nobody asks again, and that app is signed in to their account as ours would be. It
sees the account's name and how many computers are in it, can add a computer of its own, which uses the account's places at the relay, can delete the account,
change its user name and ask, accept or end in its people. While a phone waits at the door, it can guess at its number like [anybody else in the
account](cloud/threat-model.md#a-phone-at-the-door), or take the phone's place, and the phone says so. It can't open a session, see one, or learn what a
computer is called. The account's page lists it as an iPhone, and signs it out. An `https` address that belongs to our app, a universal link, ends this too: iOS
calls back only an app that the address's own site names. That needs the company's team at Apple. Then it is one line in `wrangler.jsonc`.

## What it has to withstand

What somebody could want is another person's place at the relay, to come in as a phone of theirs, or to be in the way. This is what stops them, each with
a test that fails without it:

- **Each link, claim, code and way back is good once,** for its time, and for the one that it was made for. Each has one spelling. A change looks
  up what it depends on in the same step in which it uses it up, so of two at the same moment one gets it.
- **Another website** can't press a button here: a form has to come from this address, and every page is closed to frames. Nor can it begin a
  sign-in, which would otherwise make an account of any visitor whom GitHub knows, or open the page that deletes an account.
- **Strangers write nothing.** A link is sealed, and so is what goes to GitHub and back. Only somebody who has signed in with GitHub makes the
  database write anything.
- **Deleting an account and signing up again** gives nobody more places at the relay, and doesn't undo `denyInvites`: the ticket stays the same.
- **Somebody else's way back from GitHub** is worth nothing: what goes to GitHub and comes back is sealed, belongs to one browser, and GitHub checks
  a secret that only the service knows (PKCE). Of Apple's the service checks that itself, by the nonce.
- **A code that another app catches** needs the secret of the app that asked for it.
- **Somebody else in the account** finds a phone at the door, and nothing here that would help them: the service never hears the number, and what passes
  through it can't be used to try one out. How often they can guess is [up to the two devices](cloud/protocol.md#at-the-door), also if this service lies.
- **Nobody comes to another account's door, or speaks for somebody else there.** In the step that writes something down, the service looks up whether that
  sign-in or that computer is still in the account, whether the door is still there, and whose visit it is. With a sign-in its door goes, too.
- **Somebody else can't come in as one's own phone, nor one guest as another:** which kind of door it is, and between which two people, is part of what [the two
  devices](cloud/protocol.md#a-guests-door) agree on. In the step that opens a guest's door the service looks up whether the two are connected.
- **Whoever asks to be connected learns nothing** about whether there is somebody. A request looks the same until it is accepted or its 30 days are over.
- **Guessing** hits 32 random bytes. From one internet address (for IPv6 its first 64 bits) there are 60 requests a minute, 10 for links, and 6
  ways back from GitHub or Apple, each of which asks that one; GitHub takes 2,000 an hour from one app. The devices of one account have 120 a minute at
  its doors, all together and wherever they are. All of this is counted at each of Cloudflare's places.
- **When the database fails** in the middle, nothing has changed, and nothing was used up.

What stays is in the [threat model](cloud/threat-model.md#accounts).

## Running one

For a relay for other people. For yourself, and for people whom you know, [invites](cloud/self-hosting.md#connect-a-computer) are less work.

You need a domain at Cloudflare, Node 22.19 or later, and the repository with Cloudflare's tool, which is pinned: `npm ci --prefix site/cloudflare`. In
what follows, `wrangler` stands for `npm exec --prefix ../site/cloudflare -- wrangler`, and all of it is typed in the folder `accounts`.

1. **At GitHub**, as an organization or as yourself: *Settings*, *Developer settings*, *OAuth apps*, *New OAuth app*. The callback address is
   `https://account.example.org/in/github/back`, exactly. *Enable Device Flow* stays off. Then *Generate a new client secret*, and copy it.
2. **Your addresses** go into `wrangler.jsonc`: the route, `ORIGIN` and `SITE`. `SITE` has to have `/terms` and `/privacy`: the pages link to them.
   `CONTACT` is where you want to hear about somebody whom a person reports. Put your own address there, or `""`: then the page has no "Report".
3. **The database.** `wrangler login`, then `wrangler d1 create slash-rc-accounts`. The id that it prints goes into `wrangler.jsonc`, in place of
   the zeros. Then `wrangler d1 migrations apply slash-rc-accounts --remote`.
4. **The four secrets.** Each goes straight to Cloudflare from where it is made or typed, and is shown to nobody. That works only in a terminal of
   your own: anywhere else the tool stops, and it prints a secret only when it is told to, with a `-` after the name.

```sh
node keys.mjs seal
node keys.mjs sign         # shows a public key, for the relay
node keys.mjs ticket
node keys.mjs github       # asks for the client ID and the client secret
```

   A fifth one, `apple`, opens [signing in with Apple](#apple). Without it everything else works.
5. **The relay** gets that public key in `INVITE_PUBLIC_KEY`, beside your own if you give out invites as well, and the mode `invite`.
6. `wrangler deploy`. Then sign in, add a computer, delete the account, and see that nothing is left:
   `wrangler d1 execute slash-rc-accounts --remote --command "SELECT (SELECT count(*) FROM people) + (SELECT count(*) FROM signins)"`.

**A newer version** takes the same two steps in the same order: `wrangler d1 migrations apply slash-rc-accounts --remote`, which does only what is new there,
and then `wrangler deploy`. For signing in on a phone that is `0002_doors.sql` first, then the Worker. In between, and after going back, the version before runs with the new table as well.

**Two rules in front of it**, both free, in the dashboard under *Security*, *Security rules*. What they stop never reaches the Worker, so it doesn't
count towards the plan's day. The look, the letters, the way from `/` to `/account`, and those from `/terms` and `/privacy` to the website, which is `SITE`, come from Cloudflare itself, and
never count.

- A **rate limiting rule**, by IP, 11 requests in 10 seconds, *Block* for 10 seconds. It covers all that the Worker answers, and nothing of the website,
  the app or the relay, whose own path is `/v1`:

```
starts_with(http.request.uri.path, "/v1/") or starts_with(http.request.uri.path, "/in/") or starts_with(http.request.uri.path, "/add/") or starts_with(http.request.uri.path, "/people/") or http.request.uri.path in {"/account" "/name" "/delete" "/signout" "/signout/others" "/computers/remove"}
```

- A **custom rule**, *Block*, for every other address at this host:

```
http.host eq "account.example.org" and not (starts_with(http.request.uri.path, "/v1/") or starts_with(http.request.uri.path, "/in/") or starts_with(http.request.uri.path, "/add/") or starts_with(http.request.uri.path, "/people/") or starts_with(http.request.uri.path, "/fonts/") or http.request.uri.path in {"/" "/account" "/name" "/delete" "/signout" "/signout/others" "/computers/remove" "/look.css" "/pages.css" "/mark.png" "/favicon.ico" "/favicon.svg" "/apple-touch-icon.png" "/apple-white.svg" "/apple-black.svg" "/terms" "/privacy"})
```

**Cloudflare's plan.** The free one takes 100,000 requests a day, for all Workers of that Cloudflare account together, and in the database 5 million
rows read and 100,000 written. This is what it takes, with every row counted by Cloudflare's own database on one computer:

| | Requests | Rows read | Rows written |
|---|---|---|---|
| A computer that has Cloud in use all day asks for its pass every ten minutes | 160 | 320 | 2 |
| A computer comes in by its code | 3 | 22 | 5 |
| A phone signs in with GitHub, waits at the door for 20 seconds and is let in by its number | 11 | 106 | 16 |
| The same for a phone that is signed in already | 8 | 87 | 8 |
| A phone waits at the door for an hour, and nobody comes | 150 | 4,284 | 18 |

The computers' passes use up the requests first: about 600 computers that have Cloud in use all day fill the free plan.

Once a day is used up, the service stands still until midnight UTC: Cloudflare then refuses reads as well. Whoever is in stays in. Computers go on with the
pass that they have, for up to three days, and phones that are paired never ask here. But nobody signs in or out until then, no computer comes in, and no
phone is let in by a number. The code on a computer's screen still lets one in, because that needs only the relay.

Somebody can bring that about on purpose. Without an account they make the database write nothing, and one address alone has 86,400 requests a day, so it
takes two of them and fourteen hours. With an account each request can write three rows: at 60 requests a minute from one address the day is over after
nine hours. At an account's doors it is 120 a minute from any number of addresses, four times what a family needs that lets in three phones at once, and
that way it takes somebody five hours. The paid plan has no such end of the day, and it can be switched on when that happens.

**New secrets**, with the same lines. `seal` at any time: whoever is signing in just then begins again, and the links that computers show just then run out.
`ticket` only if somebody else may have it: whoever signs up afterwards gets a number made with the new one, also somebody who comes back after deleting their
account, and whoever comes with Apple gets another name the next time they sign in. User names that were given up are free at once then, the days on which names
were picked are forgotten, and so is a no. A block holds only for as long as the blocked person keeps their account. `github`: make a second client secret
first, and delete the old one at GitHub afterwards. `apple`: the same with a second key at Apple. `sign`: the relay needs the new public key beside the old one,
and until it has it, computers go on with the pass that they have, for two days at least. Take the old key out three days later. If somebody else may have it,
take it out at once.

### Taking a user name away

After a report, or if you see one that can't stay. In the repository's folder, by the name as it was reported:

```sh
node accounts/people.mjs rename bad-name
```

They are called `user-` and eight random characters from then on, and their connections stay. Their account's page says why, and they can pick another name at once, without waiting for the 7 days. Nobody can have the old one any
more, also not them. If it should have been caught, add the word as well ([`words.mjs`](../accounts/src/words.mjs)). Look at the name before you type it: this can't be undone.

### Shutting somebody out

By their user name, or by `github:` or `apple:` and their number there:

```sh
node accounts/people.mjs shut bad-name
node accounts/people.mjs shut github:583231
```

From then on they get no more passes, all their connections and requests are over, they reach nobody by asking, and they can't pick names. It shows their ticket. Put that into `denyInvites` at the relay, or their computers go on with
the pass that they have, for up to three days. `open` in place of `shut` takes it back, but for the connections, and if their account had a last day, that is gone as well. With a `-` at the end either command, and `rename`, only shows its SQL and does nothing.

By hand, by their number at GitHub, which `https://api.github.com/users/<name>` says as `id`. A name can have been somebody else's. The service gives
them no more passes once their last day has passed:

```sh
wrangler d1 execute slash-rc-accounts --remote --command "UPDATE people SET until = 0 WHERE by = 'github' AND who = '583231'"
```

Somebody who comes with Apple is found by the number that their account's page shows them, with `by = 'apple'`. Nobody can look that up at Apple.

They still see their account, and can delete it. Whoever does that and signs in again has a new one, without that day: nothing that says who they were is kept
about people who have left, not even that they were shut out. At the relay it holds all the same, and at once: their ticket in `denyInvites`. It stays the same
when they sign up again. While they have an account, this says it:

```sh
wrangler d1 execute slash-rc-accounts --remote --command "SELECT ticket FROM people WHERE by = 'github' AND who = '583231'"
```

### Turning it off

`wrangler secret delete GITHUB` ends signing in with GitHub, and `APPLE` with Apple. Computers that are in stay in, and their owners can still use
the pages for as long as their browser is signed in. To end everything, set the relay to `off`; then `wrangler delete`, and `wrangler d1 delete
slash-rc-accounts` for all that is kept.

## Apple

**In the iPhone app only, and new.** The service has its key from Apple since 2026-12-30. All of it is tested against an Apple of our own, and nobody has signed in
through the real one yet. The website offers GitHub alone: Apple [says](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple) that a
website may offer it only once an app that has it is in the App Store.

What is different from GitHub:

- **We ask for nothing,** neither a name nor an address. That's also why people come back by a link, as from GitHub. With either of the two, Apple would send
  a form from its own site, and with that the cookie doesn't come along that a way back is tied to (`SameSite=Lax`).
- **The name is from us:** two words such as `quiet-otter`, made from somebody's number at Apple with the service's key `ticket`. The person sees it when
  they sign in, and a computer says "In the account of quiet-otter (Apple)". It stays the same, also when they delete their account and sign up again. It
  tells their account from somebody else's by sight, and proves nothing: one in 65,536 has the same, and anybody can take the same words as their name at
  GitHub. So who vouches for a name stands behind it everywhere.
- **Apple knows no PKCE.** In its place a fingerprint of the service's secret goes along as the `nonce`, and Apple puts it into its answer, an ID token. So
  the code from somebody else's sign-in is worth nothing here. Of that token the service checks whom it is from, for whom, until when, and the nonce, and
  takes the number out of it, `sub`. It doesn't check the signature. The token comes from Apple's own address, over TLS, in answer to our question, and
  the keys to check it with would come from the same address: whoever could forge the one could forge the other. OpenID Connect
  [allows that](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation) for this case, and only for this one. So the service never takes
  such a token from an app or a page, only a code.
- **Nothing of Apple's is kept,** no token either. So after somebody has deleted their account, Apple still lists slash-rc among the apps that they use with
  their Apple Account. The page that says that the account is gone leads to [where they take it off](https://support.apple.com/en-us/102571).
- **It's another account** for somebody who signed up with GitHub before, and an empty one. An account without a computer says so where there is another way
  in: "Signed up with GitHub? Sign in with that."

**In the iPhone app** it takes no page. The app has the system ask, without a scope, and with the SHA-256 of a secret of its own, in base64url, as the
`nonce`. It gets a code, and sends that with the secret: `POST /v1/signin/apple`. What it gets for them is a sign-in like any other of the app's. By the app
and by the website it is the same account, because Apple has one number for somebody in all apps of a team.

**To open it:**

1. **At Apple**, under *Certificates, Identifiers & Profiles*: an App ID with *Sign in with Apple*, for the app. For the website a *Services ID* that belongs to
   that one, with the domain `account.example.org` and the return URL `https://account.example.org/in/apple/back`. And a key with *Sign in with Apple*, a file
   that can be downloaded only once.
2. `node keys.mjs apple` asks for that file, the Team ID and the two IDs. Without a Services ID the website stays closed, and without the app's ID the app.
3. **The logo**, for the button on the pages: *Sign in with Apple Logo*, from [Apple's design resources](https://developer.apple.com/design/resources/). The
   one for a button with words, as SVG, goes to `accounts/src/apple-white.svg` in white and to `accounts/src/apple-black.svg` in black. Git leaves both out:
   it isn't our logo to pass on. Without them the pages show no button.
4. If the custom rule [above](#running-one) was made before the two pictures were in it, they have to be added. Then `wrangler deploy`.
5. Then sign in, once here and once in the app. Apple's papers don't say whether the token for the app's code has the `nonce` in it. If it doesn't, the service
   says `wrong_nonce` and lets nobody in that way.

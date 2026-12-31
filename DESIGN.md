---
name: slash-rc
description: Your computer's AI session on your phone. Paper, ink, and vermilion where you are needed.
colors:
  paper: "#fffefb"
  quiet: "#f3f1ea"
  said: "#eceae2"
  field: "#ffffff"
  rule: "#dedcd2"
  edge: "#7f8077"
  ink: "#1b1b19"
  on-ink: "#fffefb"
  soft: "#595952"
  hint: "#6b6b63"
  computer: "#20211f"
  on-computer: "#f3f1ea"
  call: "#e84b14"
  on-call: "#141412"
  call-words: "#ab3516"
  well: "#2f7a4a"
  wrong: "#a50e45"
typography:
  title: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "28px", fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.04em" }
  question: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "21px", fontWeight: 700, lineHeight: 1.2, letterSpacing: "-0.03em" }
  name: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "18px", fontWeight: 700, lineHeight: 1.25, letterSpacing: "-0.025em" }
  body: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "16px", fontWeight: 400, lineHeight: 1.45, letterSpacing: "-0.012em" }
  second: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "14px", fontWeight: 400, lineHeight: 1.4 }
  note: { fontFamily: "Panel Reference (IBM Plex Sans)", fontSize: "13px", fontWeight: 400, lineHeight: 1.4 }
  command: { fontFamily: "the device's own monospace", fontSize: "16px", fontWeight: 400, lineHeight: 1.45, letterSpacing: "0" }
rounded:
  small: "4px"
  control: "8px"
  card: "13px"
spacing:
  step: "4px"
  inside: "14px"
  side: "16px"
components:
  button-main: { backgroundColor: "{colors.ink}", textColor: "{colors.on-ink}", rounded: "{rounded.control}", height: "52px" }
  button-other: { backgroundColor: "transparent", textColor: "{colors.ink}", rounded: "{rounded.control}", height: "52px" }
  command: { backgroundColor: "{colors.computer}", textColor: "{colors.on-computer}", typography: "{typography.command}", rounded: "{rounded.control}", padding: "12px 14px" }
---

# Design: slash-rc

One look for the phone app, the iPhone app, the page with the pairing code, the pages of an account and the website. The values are in [`web/look.css`](web/look.css), by day and by night; the
table above repeats those of the day. `test/look.test.mjs` compares every place that has them, and checks the contrast. The words for a session's states and for what became of a
request are in [`web/words.js`](web/words.js), and the question that a request puts in [`web/plain.js`](web/plain.js), for every place that shows them.

## Overview

A carefully typeset manual for a piece of equipment. Paper is the phone's side. Graphite is the computer's: a command sits on it because that is where it would run.
Vermilion connects the two, and on a screen it means one thing: **this needs you**.

It is read in a hurry, with one thumb, outdoors, by somebody who is about to let a computer do something. So the command comes first, every state is said in words, and
nothing decorates.

## Colors

One meaning each, in every place.

| | Means | For |
|---|---|---|
| Vermilion `call` | this needs you | the edge of an open request, the slash beside "Needs you", the mark, the icon's ground |
| Rust `call-words` | the same, in words | "Needs you"; also links, the text cursor, and the ring around what a keyboard goes through |
| Ink `ink` | words, and what you do | text, every main button, the chosen option, the edge of the box while you write in it, the dot of "Working" |
| Graphite `computer` | what is on the computer or would run there | commands, files, output |
| Green `well` | connected, or done | the dot of "Connected" and "Ready", the tick |
| Crimson `wrong` | it went wrong, or could | "Not sent", "Failed", hidden characters. Always with a sign and words, never as the ground of a button |

- Vermilion never says which answer to give, so "Allow once" is ink. "Deny" is the safe answer and looks calm.
- By night (the phone's own setting) paper turns to graphite and ink to paper. Vermilion stays. What would run stands on a darker ground than the page.
- Text has 4.5:1 or more, edges of controls and signs 3:1. Where somebody has asked for more contrast, soft text and edges turn to ink. In forced colours nothing depends on a ground.

## Typography

IBM Plex Sans in two weights, 400 and 700, as the renamed subset "Panel Reference". It has Latin letters only; everything else falls back to the device's own typeface.
Commands, files and output are set in the **device's own monospace**, which has every character: nothing may look odd in what somebody is about to allow.

Six sizes: 28, 21, 18, 16, 14 and 13. Nothing is smaller, and 16 is the least in a field. They follow the size of letters that the device is set to.

## Layout

One column, 16 px at the sides, 780 px at most. Rows are divided by rules; only what needs an answer is a card.

- **The list:** what needs you comes first, with its command. Then the rest, latest first. With several computers what needs you stands above all of them, with its computer's name, and below
  that each computer has a heading, with how its connection stands and the rest of its sessions. With one, nothing names it.
- **Two tabs** below the bar, Sessions and Connections, wherever no session is open. They are words: the one that is open is bold, on a line of ink.
- **A session:** at the top its name, and in one line below that whether this phone is connected, then what the session does or who watches it: "Connected · Ready", "Connected · bob is watching".
  What the session needs, at the phone or at the computer, goes before those who watch. What doesn't fit there goes to a second line whole. Beside it a person with a plus, to share it, and the menu. Then the conversation, then the request that is open, then the box to write in, which is always there. What is asked scrolls between its question and its
  buttons; they and the line that says whether the phone is connected stay in sight.
- **What the tool says stands out, everything else is one quiet line** without a box, a ground or a rule, one size smaller, cut at its end with "…". A tap opens it, and a small chevron right
  behind the words shows that. What is open stays open when more comes in, and a line that is opened or closed stays where the finger is.
  - A step: a sign, and in soft ink what it does. That is only the tool's word for it, so a request never goes by it, and the opened step shows the command itself and what came out. Without
    such words the line has the tool's name and the command. The sign is a tick when it is done, a dot while it runs, a cross if it failed; that, "Stopped" and "Denied on iPhone" the line also
    says first of all. Who allowed a step stands in the opened one, also if it failed afterwards.
  - Steps that follow each other are one line, "3 steps · Read the report" or "1 of 3 failed · Read the report", and opened, one line each.
  - What the model thinks: in the hint's ink how it begins, without a sign, and opened all of it in soft ink. It isn't read out by itself.
- **The last line, while the session works** and nothing is asked: the dot, for how long the turn has been running, and what it is at. "4m 20s · Thinking…", "4m 20s · Working…" during a step,
  with "· 6 subagents at work" if some are, and only that once the turn itself is over. What the computer doesn't know, the line leaves out.
- **Where there is little room** (a low screen, large letters, "More choices" open), the whole request scrolls. On a phone held sideways its buttons stand beside it.
- Targets are 44 px or more, 8 px or more apart. Hover styles only where there is a pointer that hovers.

## Elevation & Depth

Flat. A 1 px rule or edge, no shadows, no blur, no gradients. A sheet lies on a dimmed page; a notice has an ink edge.

## Shapes

8 px for controls and commands, 13 px for a card, 4 px for small marks. A switch is round, as on every phone. What you wrote has 14 px corners and one of 4 px, at its lower right. The slash of the mark
(27° from upright) is the only ornament, and it stands for "needs you".

The icon is the mark in black on vermilion, at any hour, on every platform.

## Components

**A request.** Edge in vermilion. In this order:

1. The question in plain words, by what the tool does: "Run this command?", "Make this change?", "Write this file?". Any tool that isn't known by name: "Allow *name*?"
2. Warnings, if there are any: characters that can't be seen, letters that pass for others, "Runs outside the sandbox". "Allow once" then has no fill.
3. The command itself on graphite, exactly as it is. A long one shows its first eight lines.
4. "Claude says" and whatever else the tool sent. Nothing is left out.
5. One line: the tool, the session, the folder.
6. If not all of this is in view, how much more there is: "38 more lines". A tap shows them. The words lie over the last lines at the edge, so nothing moves when they go.
7. Whether this phone is connected, right above the buttons.
8. **Deny**, then **Allow once**, equally wide. Both work from the start, however much more there is.
9. "More choices": **Allow for this session**, with what that allows, and **Answer at the computer**.

One request is open at a time. Others that wait stand below it in one line each, with their command. A request that has just appeared, or moved, takes no taps for half a second. Nothing shows
that, and nobody should notice it. A key that is held down presses a button once.

Commands, places, names of parameters and rules run from left to right, letter by letter, whatever alphabet they are in: Hebrew or Arabic letters would turn round the signs between them.
What somebody wrote to be read keeps the order of its language.

With the keyboard on the screen, the whole app is above it: the request from its first line on, and the box.

Whoever answers with a keyboard keeps their place: the focus goes on to the next request's question, and what became of the last one is said to a screen reader.

In a chat app the order is the same: the question, the warnings, the command, the rest, one line of place, what the longer Allow allows, the small print, **Deny**, **Allow once**, the longer
Allow, the computer. Its buttons are the app's own; where the app offers only green and red for the one that stands out, none does. The edge is vermilion where a message can have one. Of a
request that doesn't fit into a message, the beginning is there. The last of the warnings says how much more it has and where that can be read, and so does a mark where the text is cut.

**A plan** asks "Start on this plan?", with **Keep planning** and **Start**. It is laid out as text only if every word of it shows that way, and stands on graphite as it is otherwise. Two
stars around words make them bold, and every other star, underscore, tilde and backslash stays: `build/*` is a place. Code and tables wrap, so that nothing is off to the side.

**Questions** come one at a time, "2 of 3". A round mark is one answer, a square one several. One's own words take the place of the one, and join the several.

**The box to write in** means one thing at a time, and says so: "Message Claude"; "Tell Claude what to do instead" while a request is open, which denies it and passes the words on; "Or
answer in your own words" while a question is. A bare "yes" or "no" goes nowhere: words never allow or deny anything by themselves. Nor do words go where they weren't meant to: if the request
they were begun for is over, or one came up since, the app says so and asks first. The same for each picture beside them, by what was open when somebody went to choose it. What is sent leaves the
box at once and stands in the conversation, also while a request is still being denied for it. The next words can be written then, and sent once that is done. What didn't count comes back, above
whatever was written since.

**One button** stands in the box, at its lower right. With words in the box it sends them, an arrow. With an empty box it stops the tool while a turn runs, a square, and is off otherwise, also
while only subagents go on: nobody stops those from here. After "Send" the box is empty and the same place means Stop, so for 0.7 s after its meaning has changed the button takes no tap, and none
that began before. Only whoever writes something and sends it at once needn't wait: that change is their own. While a request is open it only sends: **Deny** ends the turn already, and a question
has "Stop Claude". So has what a subagent asks, also if that can't be shown in full, as Deny ends only that one, for as long as a turn runs. If it ends while the button is in view, its place stays
empty. If a computer doesn't say whether a turn runs, the button stays.

**Pictures** go along with words, or by themselves. "+" at the lower left of the box adds them, and so does pasting or, at a computer, dropping one. They stand in the box above the words, as squares
of 72 px: a tap shows one large, and the cross in its corner takes it out. The cross takes taps up to 44 px around that corner, a quarter of a circle, so the middle is the picture's own. Where a
keyboard leaves little room, a line says how many go along. A tool that can't take any has no "+", and neither has the box while a question is open that takes none: those that were chosen before
wait in it, and the line above it says why. The same line says what Send waits for when a picture takes longer than a moment to get here, as one can that is only in iCloud.

- What is sent stands in the conversation at once: "Sending 1 of 3…", with "Take it back" until all are there. If the way broke off, it says so and waits for a tap, like any message.
- In the conversation one picture has its own shape and is 160 px high, and several are squares. That doesn't depend on what they show, so nothing moves when one comes in. A tap shows it on the
  whole screen.

**What the tool shows** stands where it came: what it sends, what it publishes, and what it looked at on the way. No height depends on what comes in later, and nothing is loaded that isn't in sight.

- A picture that it sends is as wide as the column, but no higher than 60 % of the screen and no larger than its own pixels. What the tool said about it is below, in the look of a reply. Several are
  squares: two or four in two columns, any other number in three. What has no room, there and in every small picture, is cut off on the right and at the bottom: a page says what it is at its top left.
- A film is a tile with a play sign in its middle, a triangle on a round ground of ink. Its name and "Film · 1.2 MB" are in a strip below that, inside the same edge, set like a file's row. Above the
  strip one sees how the film begins, or a quiet ground where the computer can't make a picture of that. Among several only its size is there, in the lower left corner.
- Any other file is a row: one sign for all of them, its name, and "PDF · 1.2 MB" below that. What can't be had stays in the soft colour, and says why. An artifact, or another page that the tool
  published, is a row as well: a window, its title, and "Artifact" or "Artifact, updated".
- At the end of a row stands what a tap does: a chevron where it opens here, an arrow down where it is saved, an arrow out where it opens outside.
  An artifact opens outside of the web app. In the iPhone app it opens here, in the system's own browser over the conversation, and so does a
  link to one in a reply. Any other page or link goes where it belongs.
- Films and files come only after a tap. Once that takes longer than a moment, "0.4 of 1.2 MB" and a line along the lower edge say how far it is, and the sign at the end, or in the middle of a film,
  becomes one to stop it. While the computer can't be reached it says "Waiting for your computer…", and goes on from there later. Then it opens by itself, but not over what somebody
  does by then, nor over a request that has come up: it says "PDF · 1.2 MB · loaded", and waits for the next tap.
- Pictures that steps looked at or made are one quiet row right under the line of those steps, 64 px high, whether that is open or shut. It runs on sideways, and the newest end shows. A step that is
  open has its picture as large as one that was sent, above its output.
- On the whole screen a picture is on a quiet ground and without a frame. Two fingers or a double tap make it larger, up to two pixels of the screen for each of its own. The next one of the same
  message or row is beside it. Below it stands "2 of 5", and "Loading… 0.4 of 1.2 MB" until all of it is here. The bar has its name, a way to pass it on or keep it, and the cross. A pull
  down, Escape and the way back close it, too. A tap doesn't.
- A text opens there as well: Markdown on paper, laid out like a reply, and any other on graphite, like what a command prints.

**States**, in these words everywhere: Needs you, Working, Ready, Asking at the computer, Running or asking there, Not reachable. Connected, Reconnecting…, Not connected.

The iPhone app can know several computers, and so can the web app through Cloud. The sessions of one that isn't connected say "Not connected" in place of their state, with neither sign nor colour,
and can still be opened to read. In the iPhone app one that turns this phone away is "Not let in": it was unpaired there, or another computer has that address on this network. It stays, with "Try again" and "Remove". Where two have the same name, a
second line says what tells them apart: home or Cloud, else the address, else the day of pairing.

**Connections** goes by computer: its name and how its connection stands, and below that a row for each phone and each chat app, with the sessions that it gets in a second line. "This one" is the
phone in one's hand. A row opens a sheet with what is known of it and one button, which ends it: "Remove iPad from studio", "Disconnect Slack from studio". The names of chat apps are words, without
their signs.

- Whatever ends something asks first, and the question says what follows: what closes with it, and what goes on elsewhere. What became of it is said where it was done, also if it didn't work.
- What this phone may not see is a number, "3 more sessions are shared, but not through slash-rc Cloud." Nothing is left out in silence.
- Of a computer that isn't connected, what it said last stays, and says from when it is. What couldn't be done just then has no button.
- A session's own sheet begins with what this phone can do with it, **Rename session** and **Model**, or why it can't. Then comes where it is open: your phones in one line, then each chat app, with **Disconnect** or **Connect**, and below them **Stop sharing it everywhere**.
- What only somebody at the computer can do has no button that looks as if. It says what to type there, on graphite.

**Sharing a session** is a sheet, from the button at the top. First what those who watch can do, then the switch "Include everything so far", which is off each time, then the people. Each has one
button: **Share**, **Stop**, or **Let in** if their phone hasn't been here yet. What somebody sees stands below their name: "Sees what comes since 9:41 AM". Without a name of its own the session is
"Claude Code session" to them, which the sheet says, and offers to give it one. Somebody new is added by the whole user name, because nobody can be searched for.

**A suggestion** is a card like a request, below it and never in its place: while a request is open, one quiet line says that somebody has suggested something. Its edge is ink, for it needs no answer.
Whose it is, then the text exactly as it is, then "From bob" or "From me", the chosen one light with a check mark, with what the tool is told, then **Dismiss** and **Send**. A command is asked about as one, "Run this in the session?", has
no such choice, and says that it runs as yours. Only a name alone is one. In the conversation a bubble with an ink edge and no ground is what somebody else wrote.

**Commands** stand above the box as soon as it begins with a slash: the name in bold, what it does in soft ink. The arrow keys go to them, Escape closes them. They run by their name alone; with more
behind it, it is a message. One that ends or empties something asks first, in the computer's words: the app knows no command by its name. What became of an order is one quiet line in the conversation, and what a command wrote stands below it in a frame.
After `/clear` the old conversation stays, with "Clearing…", until the new one is there, and then this phone is in that.

**Whoever watches** sees "Shared by ada · live" at the top, "You see the session from here on" before the first message, and "Suggest something to ada" in the box. Nothing there needs them, so there
is no vermilion: a request is one quiet line, "Claude asks for permission. ada decides." What can't be done as a guest isn't there.

**Letting a guest in** begins with the name, and only then comes the number: whoever types one knows whom it is from. The one who waits sees whose door it is above the number.

**One's own phone** is said with a number, never by a tap. The sheet says first what such a phone can do, in the words that the computer has as well, then what to type there, on graphite, and then
that it waits. Once the number is typed the sheet goes, and what was hidden is there.

**Away from home.** In the iPhone app one tap at home is enough, and from then on the computer can be reached through slash-rc Cloud as well. It stays one computer with two ways: one heading, one
place in Settings, each session once. Settings say what it is for before anybody taps, and what the phone can't do without it. The button is **Use it away from home**, and later **Turn off**, which
asks first only away from home, where nobody could turn it on again. Until it is on, one quiet line at the end of the list leads there. What it takes elsewhere is the same sentence everywhere, and
never promises that Cloud is there: "Away from home it takes slash-rc Cloud or your own VPN." Where nothing is wrong, "Not connected" is calm, without crimson and without the triangle: the phone has
only the mobile network and reaches the computer only at home, or the computer shares nothing right now, and so isn't connected to Cloud.

**What became of a request**, the same: Allowed, Allowed for the session, Denied, Answered, Stopped, Left for the computer, Only at the computer now, Closed at the computer, Still open when the
session ended. "Allowed" stands only where the call ran or a phone allowed it, and never as a guess. When nobody answered in time, a second sentence says what the tool did: "Nobody answered in time.
Hermes waited 5 minutes, then went on without an answer".

**Paths** are short in the conversation (`src/retry.js`) and whole in a request.

## Do's and Don'ts

- Do say what happens in plain words, and use the same words in the app, in chat apps, on the website and in the docs.
- Do write the name **slash-rc**, in lower case also at the start of a sentence, and **slash-rc Cloud** for the hosted service. `/slash-rc` is the command.
- Do show what is true. The website's phone is this app; what the page leaves out of it is what couldn't be pressed there. The page itself lies on a warmer paper than
  the phone, so that the phone stands out from it.
- Don't use a colour for a second meaning, or alone.
- Don't put anything before **Allow**: no button that has to be tapped first, no second tap, no warning in its place. Say how much more there is to read, and leave it to them.
- Don't add gradients, shadows, glass, pills, or icons that only fill a place.

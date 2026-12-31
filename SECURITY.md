# Reporting a security problem

Please report it privately, not in a public issue: on this repository's page on GitHub, choose **Security and quality**, then **Report a
vulnerability**, or write to hello@slash-rc.ai. Say what you found, how to see it, and which version you used. You'll get an answer.

Please don't try things on other people's computers, phones or relays. Everything can be run on your own machine: see
[self-hosting.md](docs/cloud/self-hosting.md) and the tests.

What we consider a problem, for example: reading or steering a session without being paired, getting in from outside the home
network in local mode, a relay or a listener on the network learning what is said, a phone being let in without a person confirming
it, or anything that turns `/slash-rc` into a way onto the computer.

What is known and written down: the [limits of local mode](README.md#security-model) and the [limits of
Cloud](docs/cloud/threat-model.md#known-limits). There has been no independent security review.

Another plugin in the same tool is one of those limits. From Claude Code 2.1.287 on, plugins can run commands, and `/slash-rc` refuses
all that a person didn't type. But a plugin runs with everything that you may do on this computer. One that means harm can start
programs, write into slash-rc's folder, and change what stands after `/slash-rc` in a line that you typed. Claude itself can write such a
plugin, called a mod, if you turn those on. Install only plugins you trust, and turn on only mods you want. The phones that manage your
computer hear who was let in, whoever did it.

Only the latest version gets fixes.

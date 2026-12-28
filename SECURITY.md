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

Only the latest version gets fixes.

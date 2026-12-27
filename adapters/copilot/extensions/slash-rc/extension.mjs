// slash-rc in GitHub Copilot CLI. extension.json keeps this asleep: Copilot starts it when somebody types /slash-rc in a session,
// and not before. `slash-rc install copilot` puts a copy into ~/.copilot/extensions, with the place of slash-rc's own files in it.
import { joinSession } from "@microsoft/copilot-sdk/extension";

const main = new URL("../../main.mjs", import.meta.url).href;

const { run } = await import(main).catch((e) => ({ run: (join) => missing(join, e) }));
await run(joinSession);

// They have been moved or deleted. The command says so.
async function missing(join, { message }) {
  const why = `slash-rc isn't where it was when it was put in here. Put it in again: slash-rc install copilot (${message})`;
  const session = await join({
    interaction: { commands: [{ name: "slash-rc", description: "Follow and steer this session from your phone", handler: () => session.log(why, { level: "error", ephemeral: true }) }] },
  });
}

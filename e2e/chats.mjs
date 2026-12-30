// Chat apps for the browser tests: stand-ins for Slack and Discord, a company's hub between each of them and the computer, and Ada, who is let in there.
import assert from "node:assert/strict";
import { ADA, numberIn, startHub } from "../test/support/hub.mjs";

export async function startChats(t) {
  const slack = await startHub(t), discord = await startHub(t, { app: "discord" });
  return {
    slack, discord, config: { chat: { hubs: { slack: slack.url, discord: discord.url } } },
    // Somebody types /slash-rc and the chat app's name on that computer, and there the number that the bot gives them.
    async letIn(daemon, ...ids) {
      for (const id of ids) {
        this[id].bot.asked.clear(); // a hub answers one person so often in a minute, and tests are quicker
        await daemon.call("POST", `/local/chat/${id}/pair`, { command: "/slash-rc" }, { timeoutMs: 20e3 });
        await daemon.call("POST", "/local/confirm", { code: numberIn((await this[id].app.write(ADA, "link"))[0]) });
        const r = await daemon.call("POST", "/local/confirm", { code: "yes" });
        assert.ok(r.ok, r.message);
      }
    },
  };
}

// OpenCode's terminal as far as the plugin can tell. It loads the plugin, types /slash-rc, and prints what the person gets to see, one
// thing a line. Then it stays open until it is killed.
//
//   terminal.mjs <plugin> <session, or "home"> <pid of the server> <words after /slash-rc>
const [plugin, session, server, ...words] = process.argv.slice(2);
const print = (what) => process.stdout.write(`${JSON.stringify(what)}\n`);

export function context({ session, server, width = 150, height = 50, show }) {
  const layers = [];
  return {
    layers,
    renderer: { width, height },
    theme: { text: { base: "#8a8a8a" } },
    keymap: { layer: (make) => layers.push(make()) },
    client: { server: { info: async () => ({ pid: server }) } },
    ui: {
      router: { current: () => (session === "home" ? { type: "home" } : { type: "session", sessionID: session }) },
      toast: { show: () => {} },
      dialog: { alert: async ({ message }) => show({ alert: message }), show: (render, then) => show({ drawn: render(), then }), set: () => {}, clear: () => {} },
    },
  };
}

if (plugin) {
  await import("./name.mjs");
  const at = context({ session, server: Number(server), show: print });
  print({ pid: process.pid });
  (await import(plugin)).default.setup(at);
  at.layers[0].commands[0].run(words.join(" "));
  setTimeout(() => process.exit(), 30e3); // or until then
}

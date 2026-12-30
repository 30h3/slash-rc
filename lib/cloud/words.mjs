// What people are told when somebody has to sign in before a session can be shared through slash-rc Cloud, in every tool and in the terminal.

// For status: in whose account this computer is, and what it is called there. account: what cloud.status() has.
export const inAccount = ({ url, words, whose }) => `In ${whose ? `the account of ${whose}` : "your account"} as ${words}: ${url}`;

// Beside every code for a phone through Cloud, in every answer to the cloud command, and on the page after a sign-in: so that whoever is at this
// computer sees it when somebody else has said yes to its link first. account: what cloud.pair() has. command: what
// they type for slash-rc, as in "/slash-rc".
export const inWhose = ({ whose }) => `This computer is in ${whose ? `the slash-rc account of ${whose}` : "a slash-rc account"} now.`;
export const whoseNow = (account, command) => `${inWhose(account)} Not you? ${command} cloud leave`;

// Whose a phone is that comes in through Cloud: one's own may see and end everything that is connected to this computer, a guest gets what is shared with it and
// nothing else (lib/whose.mjs). So that is said before the number is typed that lets it in, and after. command: what they type for slash-rc. call: what to type
// for that phone.
export const forWhom = (command) => `As your own phone it can then see and end everything that is connected to this computer. For somebody else's, type: ${command} confirm <number> guest`;
const sees = (command) => `It sees and steers what you share with ${command} cloud`;
export const letIn = ({ name, own }, command, call) => (own
  ? `Paired: ${name}, as your own phone. ${sees(command)}, and can see and end everything else that is connected to this computer. Somebody else's phone? Type ${command} guest ${call}.`
  : `Paired: ${name}, as a guest. ${sees(command)}, and nothing else. Is it yours? Type ${command} mine ${call}.`);
export const inAlready = ({ name, own }, command, call) => `${name} is let in already, as ${own ? "your own phone" : "a guest"}. Open slash-rc on it. ${own ? `Somebody else's phone? Type ${command} guest ${call}.` : `Is it yours? Type ${command} mine ${call}.`}`;

// said: what cloud.signIn() gives. name: what they type for it, as in "/slash-rc cloud".
export function howToSignIn({ link, words, until, opened, code }, name) {
  const minutes = Math.max(1, Math.round((until - Date.now()) / 60e3)), called = `there this computer is called ${words}`;
  if (opened) {
    return [
      `Sign in to use slash-rc Cloud. The page has opened in your browser; ${called}.`,
      `It didn't open? ${link}`,
      `After that it goes on by itself${code ? ": the code for your phone comes up in the same browser" : ""}.`,
    ];
  }
  return [
    `Sign in to use slash-rc Cloud, on any device: ${link}`,
    `The link is good for ${minutes === 1 ? "a minute" : `${minutes} minutes`}. T${called.slice(1)}.`,
    code ? `Then type ${name} again for your phone's code.` : "After that it goes on by itself.",
  ];
}

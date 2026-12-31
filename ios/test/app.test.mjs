// What can be checked of the iPhone app without a Mac: that it carries the same fonts, icon and colours as the rest, that nothing a
// computer sends is read as anything but text, and that nothing is written where others can read it.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLIC } from "../../lib/cloud/public.mjs";
import { SERVICES } from "../../lib/push.mjs";
import { FONTS, OUT, unpack } from "../tools/fonts.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), read = (...f) => fs.readFileSync(path.join(ROOT, ...f));
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith(".swift")).map((f) => [f, read(dir, f).toString()]);
const APP = files("ios/App"), KIT = files("ios/Kit/Sources/SlashRCKit");
const bare = (code) => code.replace(/^\s*\/\/.*$/gm, "");

test("the fonts, the icon and the mark are the ones of the web app and the website", () => {
  for (const [from, to] of Object.entries(FONTS)) assert.ok(unpack(from).equals(fs.readFileSync(path.join(OUT, to))), `${to}: run node ios/tools/fonts.mjs`);
  const assets = "ios/App/Assets.xcassets";
  assert.ok(read(assets, "AppIcon.appiconset/icon.png").equals(read(".claude-plugin/icon.png")));
  assert.ok(read(assets, "Mark.imageset/mark.png").equals(read("web/mark.png")));
  assert.ok(read("ios/App/Fonts/FONT-LICENSES.txt").equals(read("web/fonts/FONT-LICENSES.txt")));
  const paper = [...read("web/look.css").toString().matchAll(/--paper: #([0-9a-f]{6})/g)].map((m) => m[1]);
  const launch = JSON.parse(read(assets, "Paper.colorset/Contents.json")).colors.map(({ color: { components: c } }) => [c.red, c.green, c.blue].map((x) => x.slice(2)).join("").toLowerCase());
  assert.deepEqual(launch, paper, "the colour while the app opens");
});

test("colours, sizes and fonts come from Theme.swift", () => {
  for (const [file, code] of APP) if (file !== "Theme.swift") assert.doesNotMatch(bare(code), /0x[0-9A-Fa-f]{6}|UIColor\(|Color\((red|white|hue|\.sRGB)|\.custom\("|\.system\(/, file);
});

// While something moves, SwiftUI draws on a thread of its own, and the app ends if it finds something there that belongs to the main one.
test("colours, shapes and layouts can be used on any thread", () => {
  for (const [file, code] of APP) {
    for (const [line] of code.matchAll(/^.*\b(enum Theme|struct \w+: (Shape|Layout))\b.*$/gm)) assert.match(line, /\bnonisolated\b/, `${file}: ${line}`);
    if (file !== "Theme.swift") assert.doesNotMatch(bare(code), /UIColor/, file);
  }
});

// SwiftUI reads Markdown in a text that stands in the code, and what is put into it could bring its own.
test("words from a computer are shown as they are", () => {
  for (const [file, code] of APP) {
    assert.doesNotMatch(bare(code), /\b(Text|Button|Label|Toggle|Section|TextField|SecureField|LabeledContent|Link|Menu)\((?!verbatim:)[^"\n)]*"[^\n]*\\\(/, `${file}: Text(verbatim:) for anything with a name in it`);
    assert.doesNotMatch(bare(code), /\.(accessibility(Label|Hint|Value)|alert|confirmationDialog|navigationTitle)\((?!Text\(verbatim:)[^"\n)]*"[^\n]*\\\(/, file);
    assert.doesNotMatch(bare(code), /LocalizedStringKey\((?!")/, file);
    assert.doesNotMatch(bare(code), /AttributedString\((markdown|localized):|WKWebView|NSAttributedString\(data/, file);
  }
});

test("nothing is logged, copied or kept outside the Keychain", () => {
  for (const [file, code] of [...APP, ...KIT]) {
    assert.doesNotMatch(bare(code), /\b(print|debugPrint|dump|NSLog|os_log|Logger)\(/, `${file} writes to a log`);
    // But for the key that goes with the app, and without which the Keychain's entries are of no use: KeyStore.swift. And the message box asks whether
    // a picture is copied, without looking at it: Pasting.swift. Whoever reports somebody can copy our address: Reporting.swift. Files that somebody opens have to lie somewhere: Tray.swift.
    if (file !== "Model/Tray.swift") assert.doesNotMatch(bare(code).replace(/UIPasteboard\.general\.hasImages|UIPasteboard\.general\.string = Report\.address|FileManager\.default\.fileExists\(|\.write\(to: file, options: \[\.atomic, \.completeFileProtection\]\)/g, ""), /UIPasteboard|UserDefaults|AppStorage|SceneStorage|FileManager|FileHandle\(|\.write\(to(: (?!&)|File)/, `${file} keeps something`);
  }
  // They lie where iOS clears up by itself, locked with the phone, and go with the conversation.
  const tray = bare(read("ios/Kit/Sources/SlashRCKit/Model/Tray.swift").toString());
  assert.deepEqual(tray.match(/FileManager\.default\.\w+/g).map((x) => x.split(".").at(-1)).sort(), ["createDirectory", "createFile", "removeItem", "removeItem", "removeItem", "temporaryDirectory"]);
  assert.match(tray, /\.protectionKey: FileProtectionType\.completeUnlessOpen\b/);
  assert.match(tray, /deinit \{[^}]*removeItem\(at: folder\)/);
  assert.match(read("ios/Kit/Sources/SlashRCKit/Model/KeyStore.swift").toString(), /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/);
});

test("the app may speak in the clear only on a local network, and says what it asks for", () => {
  const info = read("ios/App/Info.plist").toString();
  assert.match(info, /<key>NSAppTransportSecurity<\/key>\s*<dict>\s*<key>NSAllowsLocalNetworking<\/key>\s*<true\/>\s*<\/dict>/);
  const asks = ["NSCameraUsageDescription", "NSLocalNetworkUsageDescription", "NSPhotoLibraryAddUsageDescription"]; // the last one: to put a picture there, not to look at what is there
  assert.deepEqual([...info.matchAll(/<key>(NS\w+UsageDescription)<\/key>/g)].map((m) => m[1]), asks);
  for (const key of asks) assert.match(info, new RegExp(`<key>${key}</key>\\s*<string>To [^<]{20,}\\.</string>`));
  for (const f of Object.values(FONTS)) assert.ok(info.includes(`<string>${f}</string>`), f);
  assert.match(info, /<key>CFBundleDisplayName<\/key>\s*<string>slash-rc<\/string>/);
});

// Apple wants a reason for each use of some of its interfaces, and refuses an app that uses one without. This app uses none.
test("what the app tells the App Store about itself is so", () => {
  const manifest = read("ios/App/PrivacyInfo.xcprivacy").toString();
  assert.match(manifest, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  for (const key of ["TrackingDomains", "AccessedAPITypes"]) assert.match(manifest, new RegExp(`<key>NSPrivacy${key}</key>\\s*<array/>`));
  // Two things are kept somewhere, once somebody signs in to an account: who they are, and whom they are connected with.
  assert.deepEqual([...manifest.matchAll(/<string>NSPrivacyCollectedDataType(\w+)<\/string>/g)].map((m) => m[1]), ["UserID", "PurposeAppFunctionality", "Contacts", "PurposeAppFunctionality"]);
  assert.equal(manifest.match(/<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>/g).length, 2);
  assert.match(read("ios/STORE.md").toString(), /^\| Privacy \| \| \*\*User ID\*\* and \*\*Contacts\*\*, linked to the person, for "App Functionality", not for tracking\./m);
  const needsReason = /\b(UserDefaults|AppStorage|SceneStorage|systemUptime|mach_absolute_time|clock_gettime|attributesOfItem|attributesOfFileSystem|(creation|modification)Date|contentModificationDateKey|creationDateKey|volume\w*Capacity\w*|activeInputModes)\b|\b(f|l)?stat(v?fs)?\(|\bgetattrlist/;
  for (const [file, code] of [...APP, ...KIT]) assert.doesNotMatch(bare(code), needsReason, `${file} uses something that PrivacyInfo.xcprivacy has to name`);
  assert.match(read("ios/App/Info.plist").toString(), /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  assert.ok(APP.some(([, code]) => code.includes('"https://slash-rc.ai/privacy"')), "the store wants the privacy policy in the app, too");
});

// The store takes no more than that, and a name that belongs to somebody else is a reason to refuse the app.
test("the texts for the App Store fit, and name nobody else where they mustn't", () => {
  const store = read("ios/STORE.md").toString(), part = (name) => store.match(new RegExp(`^\`\`\`${name}\\n([^]+?)\\n\`\`\`$`, "m"))[1];
  const field = (name) => store.match(new RegExp(`^\\| ${name} \\| 30 characters \\| \`(.+)\` \\|$`, "m"))[1];
  for (const x of ["Name", "Subtitle"]) assert.ok(field(x).length <= 30, x);
  for (const [x, most] of [["keywords", 100], ["promotion", 170], ["description", 4000], ["notes", 4000]]) assert.ok(Buffer.byteLength(part(x)) <= most, `${x}: ${Buffer.byteLength(part(x))} of ${most}`);
  // What the notes tell a reviewer to look for is there, in these words.
  const said = [...APP, ...KIT].map(([, code]) => code).join("\n");
  for (const words of ["Try it without a computer", "Put the new checkout online", "Build an app for my notes", "Bring order to my photos", "Write the release notes", "Fix the test that fails sometimes", "Plan the summer trip", "hello@slash-rc.ai", "Someone shared a session with you.", "Someone suggested something for a session."]) assert.ok(part("notes").includes(words) && said.includes(words), words);
  assert.doesNotMatch(`${field("Name")} ${field("Subtitle")} ${part("keywords")}`, /claude|codex|opencode|copilot|gemini|antigravity|hermes|openclaw|chatgpt|iphone|apple/i);
});

test("notifications are explained in the web app's words", () => {
  const web = read("web/app.js").toString(), bell = read("ios/Kit/Sources/SlashRCKit/Model/Bell.swift").toString(), iPhone = (s) => s.replace("this phone's settings", "this iPhone's Settings").replaceAll("this phone", "this iPhone");
  // The web app has one sentence for all of them, and this one three, as the push service writes them.
  const sentences = [...read("lib/push.mjs").toString().matchAll(/\b(shared|suggested): "([^"]+)"/g)].map((m) => m.slice(1));
  assert.deepEqual(sentences.map(([news, says]) => bell.includes(`case "${says}": .${news}`)), [true, true]);
  for (const is of ["denied"]) assert.ok(bell.includes(`case .${is}: "${iPhone(new RegExp(`^  ${is}: \\["([^"]+)"`, "m").exec(web)[1])}`), is);
  assert.ok(bell.includes(iPhone(/toast\("Sent", "([^"]+)"/.exec(web)[1])));
});

test("how far a message has got is said in the web app's words", () => {
  const web = /^const WAITING = \{$(.*?)^\};$/ms.exec(read("web/thread.js").toString())[1], iPhone = read("ios/Kit/Sources/SlashRCKit/Model/Message.swift").toString();
  const said = [...web.matchAll(/^  (\w+): "(.+)",$/gm)].map(([, state, words]) => [state, words.replace("%app", "\\(tool.app)").replace("%who", "\\(tool.who)")]);
  assert.equal(said.length, web.trim().split("\n").length);
  for (const [state, words] of said) assert.ok(new RegExp(`^    case [^"]*\\.${state}\\b.*$`, "m").exec(iPhone)[0].endsWith(`"${words}"`), state);
});

// Whoever opens the app signs in at the service that it was built with, whatever a computer says. So that one has to be the right one.
test("the app signs in at slash-rc's own account service, and is called back where that one calls", () => {
  const project = read("ios/SlashRC.xcodeproj/project.pbxproj").toString(), store = read("ios/Store.xcconfig").toString(), info = read("ios/App/Info.plist").toString();
  assert.deepEqual([...project.matchAll(/ACCOUNT_SERVICE = (.*);/g)].map((m) => m[1]), [`"${PUBLIC.account}"`, `"${PUBLIC.account}"`]);
  const home = JSON.stringify(new URL(PUBLIC.app).origin);
  assert.deepEqual([...project.matchAll(/CLOUD_APP = (.*);/g)].map((m) => m[1]), [home, home], "or a code that comes at the account's door would lead nowhere");
  assert.doesNotMatch(store, /^(ACCOUNT_SERVICE|CLOUD_APP) = ?\S/m, "in such a file // begins a comment, so an address would end there");
  // Apple's sign-in shows only in an app for the store, which has the right to it, and only once somebody turns it on.
  assert.deepEqual([...project.matchAll(/APPLE_SIGN_IN = (.*);/g)].map((m) => m[1]), ['""', '""']);
  assert.match(/^APPLE_SIGN_IN = ?(.*)$/m.exec(store)[1], /^(YES)?$/);
  assert.match(read("ios/Store.entitlements").toString(), /<key>com\.apple\.developer\.applesignin<\/key>/);
  assert.match(read("ios/STORE.md").toString().split("## What only the owner can do")[1], /`APPLE_SIGN_IN = YES`/);
  for (const [key, set] of [["AccountService", "ACCOUNT_SERVICE"], ["CloudApp", "CLOUD_APP"], ["AppleSignIn", "APPLE_SIGN_IN"]]) assert.match(info, new RegExp(`<key>${key}</key>\\s*<string>\\$\\(${set}\\)</string>`));
  const back = /static let back = URL\(string: "([^"]+)"\)!/.exec(read("ios/Kit/Sources/SlashRCKit/Model/Account.swift"))[1], calls = /"ios": "([^"]*)"/.exec(read("accounts/wrangler.jsonc"))[1];
  assert.ok(["", back].includes(calls), `the service calls ${calls} back, and the app waits at ${back}`);
});

test("what follows from deleting the account is said in the words of the account's own page", () => {
  const pages = read("accounts/src/pages.mjs").toString(), app = read("ios/App/SignIn.swift").toString(), plain = (s) => s.replace(/<[^>]+>/g, "").replaceAll("’", "'");
  const [asks, after] = [/export const remove = [^]*?^\}\);/m, /export const removed = [^]*?^\}\);/m].map((re) => [...re.exec(pages)[0].matchAll(/<(p|h1|a|button)\b[^>]*>(.+?)<\/\1>/g)].map((m) => plain(m[2])));
  const lists = [.../^const LISTS = [^]*?^\};/m.exec(pages)[0].matchAll(/<p>(.+?)<a href="([^"]+)">(.+?)<\/a>/g)].flatMap((m) => m.slice(1));
  assert.deepEqual([asks.length, lists.length], [5, 6]);
  for (const words of [...asks, after[0], after[2], ...lists]) assert.ok(app.includes(words.trim()), words);
});

// An identifier can stay with the Apple Account that first signs an app with it. If somebody tried the app under the store's, the store might not get it.
test("whoever builds the app gets an identifier for trying it, and nothing that a Personal Team can't have", () => {
  const project = read("ios/SlashRC.xcodeproj/project.pbxproj").toString(), store = /ai\.slash-rc\.app(?![\w.-])/;
  assert.doesNotMatch(project, store);
  assert.match(read("ios/Store.xcconfig").toString(), /^APP_ID = ai\.slash-rc\.app$/m);
  assert.doesNotMatch(project, /DEVELOPMENT_TEAM/, "whose app it is isn't for the repository to say");
  assert.doesNotMatch(project, /ENTITLEMENTS|SystemCapabilities/);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "ios/App")).filter((f) => f.endsWith(".entitlements")), []);
});

// An app without a push service offers no notifications. The one for the store needs all three, and whoever builds it has to hear which is missing.
test("notifications are in the app for the store only, and what they still need is on the owner's list", () => {
  const project = read("ios/SlashRC.xcodeproj/project.pbxproj").toString(), store = read("ios/Store.xcconfig").toString(), set = (name) => new RegExp(`^${name} = ?(.*)$`, "m").exec(store)[1];
  for (const name of ["PUSH_HOST", "PUSH_KEY"]) assert.deepEqual([...project.matchAll(new RegExp(`${name} = (.*);`, "g"))].map((m) => m[1]), ['""', '""'], `${name} is empty in the project`);
  assert.equal(set("PUSH_HOST"), "push.slash-rc.ai");
  assert.ok(SERVICES.some((re) => re.test(set("PUSH_HOST"))), "a computer takes that address");
  assert.match(set("PUSH_KEY") || "1.B".padEnd(89, "A"), /^\d{1,3}\.B[\w-]{86}$/);
  assert.match(read("ios/STORE.md").toString().split("## What only the owner can do")[1], /`ios\/Store\.xcconfig`, as `PUSH_KEY`/);
  assert.match(read("ios", set("CODE_SIGN_ENTITLEMENTS")).toString(), /<key>aps-environment<\/key>/);
  assert.match(read("ios/App/Info.plist").toString(), /<key>PushHost<\/key>\s*<string>\$\(PUSH_HOST\)<\/string>\s*<key>PushKey<\/key>\s*<string>\$\(PUSH_KEY\)<\/string>/);
});

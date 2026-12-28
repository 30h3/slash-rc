// What this one says about files and pictures in a chat app has to hold as well when a company's hub is in between.
import "./support/home.mjs";
import { between } from "./support/chat.mjs";
import { through } from "./support/hub.mjs";

between.hub = through;
await import("./chat-files.test.mjs");

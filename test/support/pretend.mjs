// Loaded into a process before everything else (NODE_OPTIONS=--import=…): it then is on another computer, one with the network interfaces and files that
// PRETEND names, so that a test can have a real daemon on a rented server, in a container or with its VPN down. What else tells a computer apart isn't
// there: the tests may well run in a container or a virtual machine themselves. See pretend() in test/where.test.mjs.
import fs from "node:fs";
import os from "node:os";

const TELLS = /^(\/sys\/class\/dmi\/id\/.*|\/proc\/net\/(route|fib_trie)|\/proc\/cpuinfo|\/etc\/hosts|\/\.dockerenv|\/run\/\.containerenv)$/;
const { nets, files = {} } = JSON.parse(process.env.PRETEND || "{}"), { readFileSync: read, existsSync: exists } = fs;
if (nets) os.networkInterfaces = () => nets;
os.release = () => "0.0.0";
fs.existsSync = (file) => Object.hasOwn(files, file) || (!TELLS.test(file) && exists(file));
fs.readFileSync = (file, ...more) => {
  if (Object.hasOwn(files, file)) return files[file];
  if (TELLS.test(file)) throw Object.assign(new Error("ENOENT: it isn't there on that computer"), { code: "ENOENT" });
  return read(file, ...more);
};

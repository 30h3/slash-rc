// Loaded into a process before everything else (NODE_OPTIONS=--import=…): it then has the network interfaces and files that PRETEND names, so that a
// test can have a real daemon on a rented server, in a container or with its VPN down. See pretend() in test/where.test.mjs.
import fs from "node:fs";
import os from "node:os";

const { nets, files = {} } = JSON.parse(process.env.PRETEND || "{}"), read = fs.readFileSync;
if (nets) os.networkInterfaces = () => nets;
fs.readFileSync = (file, ...more) => (Object.hasOwn(files, file) ? files[file] : read(file, ...more));

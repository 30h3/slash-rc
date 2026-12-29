// Files on their way to a chat app: what all of the modules need for that.
import fs from "node:fs";

// A file as the body of a request, or a part of one. As a body it is read while it's sent, so a film doesn't fill up the memory, and how long it is is
// known. As a part of a form Node has all of it in memory, one more reason for sending only so many at once (files.mjs).
// At a company's hub it was never on a disk: it comes with the card.
export const bytesOf = ({ blob, path, type }) => blob || fs.openAsBlob(path, { type });

// How long these may take to get there, in milliseconds: half a megabit a second is slow even for somebody's line at home.
export const timeFor = (files) => files.reduce((n, f) => n + f.size, 0) / 64;

// A name that can stand between quotation marks, as it does in a form.
export const named = (name) => name.replace(/"/g, "'").replace(/[\0-\x1f\x7f]/g, " ");

// Values and files as a form: lists and the like as JSON. files: { field: file }.
export async function formOf(values, files) {
  const form = new FormData();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) form.set(k, typeof v === "string" ? v : JSON.stringify(v));
  for (const [k, f] of Object.entries(files)) form.set(k, await bytesOf(f), named(f.name));
  return form;
}

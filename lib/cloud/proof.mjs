// What a computer signs when it asks slash-rc's account service for something. The computer (lib/cloud/account.mjs) and the service
// (accounts/) both take it from here, so it has to run in Node and in Cloudflare's Workers alike. docs/accounts.md describes it.
import { toB64u } from "../../web/encode.js";

const utf8 = (text) => new TextEncoder().encode(text);

// What is kept of a secret, and what is said of one where the secret itself has no place.
export const fingerprint = async (text) => toB64u(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text))));

// what: "asks", "computers", "pass", "leave", "look" or "visits", as in the address. host: the service that this is meant for, so that nobody can
// take it to another one. key: the computer's own. at: the second. claim: the fingerprint of what else counts in the request, if there is
// anything: of the claim that it brings along, or for "visits" of all that it says and has.
// None of these can have a zero byte in it, so they can't be read in two ways.
export const proofOf = ({ what, host, key, at, claim }) => utf8(["slash-rc account v1", what, host, key, String(at), ...(claim ? [claim] : [])].join("\0"));

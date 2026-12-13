"use strict";
// Run for a linked Mac's chat, the asking side (SPEC "Run over the link"): the calls the app window and the phone
// make to run a command block they see in a linked agent's chat. The command runs on the Mac that OWNS the agent
// (door.js takeRun → its own run engine); this Mac only asks, and asks only after the user confirmed HERE:
// - the app window: Touch ID on this Mac (linkRunStart awaits it before anything is sent). A Mac that cannot ask for
//   Touch ID refuses in words; there is no weaker confirm.
// - the phone: Face ID, as its own Run (phoneLinkRunPrepare brings a WebAuthn challenge bound to this side's token;
//   phoneLinkRunStart must carry the assertion over it).
// Two tokens: the owning Mac's (its prepare's, never handed to a page) and this side's (what the page holds). Both
// last 2 minutes, both are spent on the first start, and this side's works only at the door that prepared it.
// The start is ONE request, never retried (client.js run). Logged here by size and hash, never a word.
// deps: { client (client.js: run), log, now?, touchId? { can() → bool, prompt(reason) → Promise } (the Mac's Touch ID;
//         none: no Touch ID), phoneAuth?() → phone/auth.js or null, startMs? }

const crypto = require("crypto");
const L = require("./lib");

const TTL = 2 * 60 * 1000;
const NOT_LINK = "That can't be run over the link.";
const EXPIRED = "That confirm expired. Press Run on the block again.";

function createLinkRuns({ client, log = () => {}, now = Date.now, touchId = null, phoneAuth = () => null, startMs = 45 * 1000 }) {
  const pending = new Map(); // this side's token → { mac, key, linked, token (the owning Mac's), mark, at, door: "mac" | "phone" }
  const prune = () => { for (const [t, p] of pending) if (now() - p.at > TTL) pending.delete(t); };
  const auth = () => { try { return phoneAuth() || null; } catch { return null; } };
  // A run as this Mac draws it: its key is the linked one (lib/runcard.js compares it with the chat's).
  const rekey = (run, linked) => (run && typeof run === "object" && !Array.isArray(run) ? { ...run, key: linked } : run);
  // The owning Mac's unused token is given back, so nothing waits there. Best effort.
  const giveBack = (p) => { client.run(p.mac, "runCancel", [p.token]).catch(() => {}); };

  async function prepare(linked, text, door) {
    const k = L.splitKey(linked);
    if (!k || !L.runArgs("runPrepare", [k.key, text])) return { ok: false, error: NOT_LINK };
    const r = await client.run(k.mac, "runPrepare", [k.key, text], { words: "run" });
    if (!r.ok) return r;
    if (typeof r.token !== "string" || !r.token || typeof r.command !== "string") return { ok: false, error: `${k.mac} could not answer.` };
    prune();
    const token = crypto.randomBytes(18).toString("hex");
    pending.set(token, { mac: k.mac, key: k.key, linked, token: r.token, mark: L.sendMark(r.command), at: now(), door });
    return { ...r, token, mac: k.mac };
  }
  // Single use: spent on the first look.
  function take(token, door) {
    const p = pending.get(String(token));
    pending.delete(String(token));
    return p && p.door === door && now() - p.at <= TTL ? p : null;
  }
  async function start(p) {
    const r = await client.run(p.mac, "runStart", [p.token], { start: true, words: "run", ms: startMs });
    log(`run on ${p.mac}: ${r.ok ? "started" : r.unsure ? "no answer" : r.away ? "offline" : "refused"}, ${p.mark}, for ${p.key}`);
    return r.ok ? { ...r, run: rekey(r.run, p.linked) } : r;
  }
  const canTouch = () => { try { return !!touchId && touchId.can() === true; } catch { return false; } };
  const refuse = (p, error) => { giveBack(p); log(`run on ${p.mac}: not confirmed, ${p.mark}, for ${p.key}`); return { ok: false, error }; };

  const api = {
    // The app window's Run on a linked agent's block.
    // Refused before anything is asked of the other Mac when this one has no Touch ID to confirm with.
    linkRunPrepare: async (linked, text) => {
      const k = L.splitKey(linked);
      if (k && !canTouch()) return { ok: false, error: L.runNoTouch(k.mac) };
      return prepare(linked, text, "mac");
    },
    linkRunStart: async (token) => {
      const p = take(token, "mac");
      if (!p) return { ok: false, error: EXPIRED };
      if (!canTouch()) return refuse(p, L.runNoTouch(p.mac));
      try { await touchId.prompt(`run a command on ${p.mac}`); } catch { return refuse(p, "Touch ID did not confirm this run, so nothing ran. Press Run on the block again."); }
      if (now() - p.at > TTL) return refuse(p, EXPIRED);
      return start(p);
    },
    // The phone's: the same, with Face ID made for this token only.
    phoneLinkRunPrepare: async (linked, text) => {
      const a = auth();
      if (!a) return { ok: false, error: "Phone access is off." };
      const r = await prepare(linked, text, "phone");
      if (!r.ok) return r;
      try { return { ...r, webauthn: await a.runOptions(r.token) }; } catch (e) {
        const p = pending.get(r.token); pending.delete(r.token);
        if (p) giveBack(p);
        return { ok: false, error: String((e && e.message) || e) };
      }
    },
    phoneLinkRunStart: async (token, assertion) => {
      const p = take(token, "phone");
      if (!p) return { ok: false, error: EXPIRED };
      const a = auth();
      let ok = false;
      try { ok = !!a && !!assertion && typeof assertion === "object" && (await a.runVerify(String(token), assertion)) === true; } catch { ok = false; }
      if (!ok) return refuse(p, "Face ID did not confirm this run, so nothing ran. Press Run on the block again.");
      return start(p);
    },
    linkRunCancel: async (token) => {
      const p = pending.get(String(token));
      pending.delete(String(token));
      if (p) giveBack(p);
      return { ok: true };
    },
    // A linked agent's runs, as its own Mac lists them.
    linkRuns: async (linked) => {
      const k = L.splitKey(linked);
      if (!k) return { ok: false, error: NOT_LINK };
      const r = await client.run(k.mac, "runs", [k.key]);
      return r.ok ? { ...r, runs: (Array.isArray(r.runs) ? r.runs : []).map((x) => rekey(x, linked)) } : r;
    },
    linkRunOutput: async (linked, id) => {
      const k = L.splitKey(linked);
      if (!k) return { ok: false, error: NOT_LINK };
      const r = await client.run(k.mac, "runOutput", [id]);
      return r.ok ? { ...r, run: rekey(r.run, linked) } : r;
    },
    linkRunStop: async (linked, id) => {
      const k = L.splitKey(linked);
      return k ? client.run(k.mac, "runStop", [id]) : { ok: false, error: NOT_LINK };
    },
    linkRunReply: async (linked, id, text, secret) => {
      const k = L.splitKey(linked);
      return k ? client.run(k.mac, "runReply", secret === true ? [id, text, true] : [id, text]) : { ok: false, error: NOT_LINK };
    },
  };
  return { api, pending };
}

module.exports = { createLinkRuns, TTL };

"use strict";
// Outside messages, main's side (SPEC "Outside messages"): every 60 s, and when the window gains focus (at most every
// 10 s then), each connector in config `messageServices` is read once; its messages are sorted to the user's agents
// (lib.js routeOf) and counted per sending person. READ ONLY: no connector marks, posts or deletes anything.
// 🚨 A connector's key moves keychain → this function's scope → the request header (or a command's MESSAGES_KEY) and
// nowhere else: never config, a log line, the store or the renderer. The renderer gets counts and names only (viewOf).
// The button sends the agent the ask (lib.js askFor) through the composer's own send without opening anything; on a
// send that went (or is held for a busy agent), that agent's mark moves to its newest counted message, kept in the
// store (`outsideSeen`), so its count falls to 0 until something newer comes.

const { execFile } = require("child_process");
const L = require("./lib");
const Button = require("../../lib/buttontag");

const EVERY_MS = 60 * 1000, FOCUS_GAP_MS = 10 * 1000, TIMEOUT_MS = 15 * 1000;
const FAKE = { A: { n: 3, parts: [{ name: "Sam", n: 3 }], who: "Sam on Partner board" } }; // the dev snapshot's view

// deps: { config() → the config object, keys() → roster keys, keychain: { read(service, account) }, store, lanes: { send },
//   fetch, exec(cmd, args, env) → Promise<stdout>, log(line), onChange(), now(), fake }
function createOutside(d) {
  const now = d.now || Date.now;
  let msgs = [], view = d.fake ? { ...FAKE } : {}, at = 0, busy = false, lastErr = "", lastOk = null;
  const errs = {}; // service id → its last failure (one log line per new failure)

  const setup = () => {
    const c = d.config() || {};
    const { services, bad } = L.servicesFrom(c);
    return { services, bad, routing: L.routesFrom(c, d.keys()) };
  };
  const seen = () => ({ ...((d.store && d.store.get("outsideSeen")) || {}) });
  const targets = (routing) => [...new Set([routing.default, ...routing.routes.map((r) => r.agent)].filter(Boolean))];

  async function readOne(svc, sinceMs) {
    const key = svc.keychain ? await d.keychain.read(svc.keychain, L.KEY_ACCOUNT) : null;
    if (svc.keychain && !key) throw new Error("no key in the keychain");
    const since = new Date(sinceMs).toISOString();
    if (svc.kind === "command") {
      const out = await d.exec(svc.command, [since], key ? { MESSAGES_KEY: key } : {});
      return L.messagesOf(svc, JSON.parse(out));
    }
    const u = new URL(svc.url);
    u.searchParams.set(svc.since, since);
    const headers = { Accept: "application/json" };
    if (key) headers[svc.header] = /^authorization$/i.test(svc.header) ? `Bearer ${key}` : key;
    const res = await d.fetch(u.href, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return L.messagesOf(svc, await res.json());
  }

  function recount() {
    const { services, routing } = setup();
    const by = L.unreadByAgent(msgs, routing, seen(), now() - L.FIRST_LOOK_MS);
    const next = L.viewOf(by, services);
    const changed = JSON.stringify(next) !== JSON.stringify(view);
    view = next;
    if (changed && d.onChange) d.onChange();
    return by;
  }

  async function poll(force = false) {
    if (d.fake || busy) return;
    const t = now();
    if (t - at < (force ? FOCUS_GAP_MS : EVERY_MS)) return;
    at = t;
    busy = true;
    try {
      const { services, bad, routing } = setup();
      const err = bad.length ? `config entries that cannot run: ${bad.join(", ")}` : "";
      if (err !== lastErr) { if (err) d.log(`outside messages: ${err}`); lastErr = err; }
      if (!services.length) { msgs = []; recount(); return; }
      const since = L.sinceFor(seen(), targets(routing), t - L.FIRST_LOOK_MS);
      const all = [];
      let okAny = false;
      for (const svc of services) {
        try { all.push(...await readOne(svc, since)); okAny = true; if (errs[svc.id]) { delete errs[svc.id]; } }
        catch (e) {
          const m = String((e && e.message) || e).slice(0, 200);
          if (errs[svc.id] !== m) d.log(`outside messages: ${svc.id}: ${m}`);
          errs[svc.id] = m;
          all.push(...msgs.filter((x) => x.service === svc.id)); // a failed read keeps that service's last messages
        }
      }
      if (okAny) lastOk = t;
      msgs = all;
      recount();
    } finally { busy = false; }
  }

  // The button: send `key`'s ask and, when it went or is held, move that agent's mark past what it counted.
  async function ask(key) {
    const by = recount(), list = by[key] || [];
    if (!list.length) return { ok: false, error: "No unread messages." };
    const text = L.askFor(list, setup().services);
    let r;
    try { r = d.lanes ? await d.lanes.send(key, text, Button.of("outside")) : { ok: false, error: "Sending is off." }; }
    catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "Not sent." };
    const s = seen();
    s[key] = Math.max(Number.isFinite(s[key]) ? s[key] : 0, list[list.length - 1].at);
    if (d.store) d.store.set("outsideSeen", s);
    recount();
    return { ok: true };
  }

  // For Settings and the keeper: when a read last worked, and what is failing now. Never a key, a URL or a message.
  const status = () => ({ lastOk, failing: Object.keys(errs), configErrors: setup().bad });

  return { poll, ask, view: () => view, status };
}

function execJson(cmd, args, env) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: TIMEOUT_MS, maxBuffer: 4 << 20, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME, ...env } },
      (err, stdout) => (err ? reject(new Error(`command failed (${err.code ?? "unknown"})`)) : resolve(String(stdout))));
  });
}

module.exports = { createOutside, execJson, EVERY_MS, FAKE };

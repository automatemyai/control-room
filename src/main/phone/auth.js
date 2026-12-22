"use strict";
// Who may use the phone door (SPEC "Phone"): a passkey (WebAuthn, Face ID) made on the user's phone during a pairing
// window that only the user's click in the desktop window opens. Sign-in replaces "only the user's window" for this door.
// - Pairing: a one-time 8-character code, 5 minutes, memory only (never logged, never written). A wrong code
//   counts; the 5th wrong one closes the window until the user clicks "Pair phone" again. Compared in constant time.
// - Credentials: public key + counter in the store (`phoneCredentials`), each with the kind of device that made it
//   (`device`: "iPhone", from the pairing request; a word, never the whole user agent). "Forget phones" removes them
//   all; forget(id) removes one and ends its sessions (the menu bar's Paired Devices › Remove…).
// - Sessions: a random 256-bit id handed to the phone in its cookie (set by server.js: HttpOnly, Secure,
//   SameSite=Strict). Ends at the next 3:00 AM on the Mac's clock after sign-in (lib/central.js TZ, DST-correct; never
//   refreshed; ruled 2026-11-04), or after 2 hours with no request the user made
//   (touch(); the event stream and automatic reads never touch). The table survives an app restart: the file
//   (sessionsFile, 0600 in the app's data dir) holds only a SHA-256 of each id, its expiry, its last activity and
//   the passkey's id, never the id itself. Sign-out (signOutAll) and Forget phones empty it.
// - A run from the phone (SPEC "Run and Copy"): a fresh Face ID assertion bound to that run's one-time token
//   (runOptions / runVerify): user verification required, single use, 2 minutes. A sign-in challenge never
//   confirms a run, a run challenge never signs in, and one token's challenge never confirms another's.
// - Direct mode (deps.direct; SPEC "One phone, every Mac directly", off unless config phoneDirect): a NEW pairing makes
//   its passkey under the tailnet's name (saved with rp: "tailnet"), so the page another linked Mac served can ask for
//   it; one saved before keeps this Mac's host name and works on this Mac's own page only. Every check uses the
//   credential's own rpID; a tailnet passkey's origin may be any trusted one, a host passkey's only this Mac's.
//   Without deps.direct a tailnet passkey is never offered or accepted.
//   The neutral page (deps.pages; config phonePages, off until the switch-over; pages.js): a pairing asked by
//   https://automatemyai.github.io makes its passkey under that name (saved with rp: "pages"), checked against that
//   origin only, and its sign-in is a token the page keeps (server.js reads it from that origin only). A pages passkey
//   never signs in from a Mac's own page, nor a Mac's passkey from the neutral page. Off: a pages passkey is never
//   offered or accepted.
//   Pairing is the trust (his 2026-12-20 12:28 PM CST: one phone app reaching each Mac directly is the default, no link
//   between Macs needed): a pairing whose page came from another Mac of this tailnet (`from`, checked by server.js
//   while the pairing the user's click opened is live) saves that origin on the passkey (`home`), and while that
//   passkey stays paired its page is trusted here. Remove or Forget phones ends it.
// Nothing here logs a code, a cookie, a session id or a request body.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { AsyncLocalStorage } = require("async_hooks");
const Direct = require("./direct");
const Pages = require("./pages");

const IDLE_MS = 2 * 60 * 60 * 1000;
const TOUCH_SAVE_MS = 60 * 1000; // last activity is written at most once a minute per session
const PAIR_MS = 5 * 60 * 1000;
const CHALLENGE_MS = 2 * 60 * 1000;
const MAX_BAD_CODES = 5;
const CODE_LEN = 8;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const STORE_KEY = "phoneCredentials";

class AuthError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const normCode = (s) => String(s ?? "").toUpperCase().replace(/[\s-]/g, "");
// The next 3:00 AM on the Mac's clock strictly after t (ms). In a US zone 3:00 always exists and is never doubled (the
// spring jump is 2:00 → 3:00, the fall-back repeats 1:00–2:00). The wall time is guessed as UTC, then corrected by the
// zone's offset there; a day whose 3:00 does not exist is skipped.
const CUTOFF_HOUR = 3, TZ = require("../../lib/central.js").TZ; // the Mac's zone
const chicagoParts = (t) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric",
    day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return p;
};
function nextCutoff(t) {
  const d = chicagoParts(t);
  for (let add = 0; add < 3; add++) {
    const want = Date.UTC(d.year, d.month - 1, d.day + add, CUTOFF_HOUR);
    let at = want;
    for (let i = 0; i < 3; i++) { const q = chicagoParts(at); at += want - Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute); }
    const q = chicagoParts(at);
    if (q.hour === CUTOFF_HOUR && q.minute === 0 && at > t) return at;
  }
  return t + 24 * 3600000; // never reached
}

// The kind of device a pairing came from, for the list of paired devices: one fixed word, never the header itself.
function deviceWord(ua) {
  const s = String(ua || "");
  if (/iPhone/.test(s)) return "iPhone";
  if (/iPad/.test(s)) return "iPad";
  if (/Android/.test(s)) return "Android phone";
  if (/Macintosh/.test(s)) return "Mac browser";
  return "Phone";
}

const hashOf = (id) => crypto.createHash("sha256").update(String(id)).digest("hex");

// The session table on disk: [{ h (sha256 of the id), exp, seenAt, cred }], file 0600, temp file + rename.
function readSessions(file, now) {
  const out = new Map();
  if (!file) return out;
  try {
    const list = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const s of Array.isArray(list) ? list : []) {
      if (!s || !/^[0-9a-f]{64}$/.test(String(s.h)) || !Number.isFinite(s.exp) || !Number.isFinite(s.seenAt)) continue;
      if (now >= s.exp || now - s.seenAt >= IDLE_MS) continue; // expired while the app was closed
      out.set(s.h, { exp: s.exp, seenAt: s.seenAt, savedAt: s.seenAt, cred: typeof s.cred === "string" ? s.cred : null });
    }
  } catch { /* none yet, or unreadable: every phone signs in again */ }
  return out;
}
function writeSessions(file, map) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify([...map].map(([h, s]) => ({ h, exp: s.exp, seenAt: s.seenAt, cred: s.cred }))), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (e) { console.error("phone: could not save sessions:", e.code || e.name); }
}

// deps: { store, rpID (the phone door's host, config phoneHost; required), origin? (default https://<rpID>), now?, webauthn? (the @simplewebauthn/server module; tests pass a stub), log?,
//         sessionsFile? (where the hashed session table lives; none = memory only),
//         direct? ({ tailnet, others() → the linked Macs' origins, read live }; none = direct mode off),
//         pages? (true: the neutral page may pair and sign in, config phonePages) }
function createAuth(deps) {
  const rpID = deps.rpID;
  const who = deps.userName || "Control Room"; // the passkey's account name (config userName)
  if (!rpID) throw new Error("no phone host (config phoneHost)");
  const origin = deps.origin || "https://" + rpID;
  const now = deps.now || Date.now;
  const wa = deps.webauthn || require("@simplewebauthn/server");
  const log = deps.log || ((msg) => console.log("phone: " + msg));
  const file = deps.sessionsFile || null;
  const sessions = readSessions(file, now()); // sha256(id) -> { exp, seenAt, savedAt, cred }
  const save = () => writeSessions(file, sessions);
  const challenges = new Map(); // challenge -> { kind, exp }
  const signOutListeners = new Set();
  const phoneListeners = new Set(); // told when the list of paired phones moved (a pairing, a removal)
  const phonesMoved = () => { for (const fn of phoneListeners) { try { fn(); } catch { /* a listener never breaks a pairing */ } } };
  const MAX_CHALLENGES = 64;
  let pairing = null;           // { code, until, bad }
  const direct = deps.direct && deps.direct.tailnet && typeof deps.direct.others === "function" ? deps.direct : null;
  const pages = deps.pages === true;
  const asking = new AsyncLocalStorage(); // the session a phone call runs under (during): its passkey picks a Face ID check's rpID

  // A credential's own rpID and the origins its assertion may come from.
  const isTail = (c) => !!c && c.rp === "tailnet";
  const isPages = (c) => !!c && c.rp === "pages";
  const kindOf = (c) => (isPages(c) ? "pages" : isTail(c) ? "tailnet" : "host");
  const usable = (c) => (isPages(c) ? pages : !isTail(c) || !!direct);
  const rpFor = (scope) => (scope === "pages" ? Pages.RP_ID : scope === "tailnet" && direct ? direct.tailnet : rpID);
  const rpOf = (c) => rpFor(kindOf(c));
  // The phone apps' own Macs (each tailnet passkey's `home`, same tailnet only): trusted while that passkey stays.
  const homes = () => { const out = []; if (!direct) return out;
    for (const c of creds()) { const h = isTail(c) && typeof c.home === "string" ? c.home : "";
      if (h && h !== origin && Direct.tailnetOf(h.replace(/^https:\/\//, "")) === direct.tailnet && !out.includes(h)) out.push(h); }
    return out; };
  const trusted = () => (direct ? [...new Set([origin, ...direct.others(), ...homes()])] : [origin]);
  const originsOf = (c) => (isPages(c) ? Pages.ORIGIN : isTail(c) && direct ? trusted() : origin);

  const creds = () => (Array.isArray(deps.store.get(STORE_KEY)) ? deps.store.get(STORE_KEY) : []);
  const saveCreds = (list) => deps.store.set(STORE_KEY, list);

  // ---------- pairing ----------

  function openPairing() {
    let code = "";
    for (let i = 0; i < CODE_LEN; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    pairing = { code, until: now() + PAIR_MS, bad: 0 };
    for (const [c, v] of challenges) if (v.kind === "register") challenges.delete(c); // a new click starts over
    // qr (the neutral page on): the address the Pair panels draw as a QR, this Mac's host and the code in its #fragment.
    return { code, url: origin + "/", expiresAt: pairing.until, ...(pages ? { qr: Pages.pairUrl(rpID, code) } : {}) };
  }
  const pairingOpen = () => !!pairing && now() < pairing.until;
  // One opener's own code (the pairing panel, the Terminal command): is it still the open one; close it and no other.
  const pairingHolds = (code) => pairingOpen() && typeof code === "string" && pairing.code === code;
  function closePairing(code) {
    if (!pairing || (code !== undefined && pairing.code !== code)) return;
    pairing = null;
    for (const [c, v] of challenges) if (v.kind === "register") challenges.delete(c);
  }

  // Constant time over equal lengths; a wrong length still does one compare. The 5th miss closes the window.
  function codeMatches(input) {
    if (!pairingOpen()) { pairing = null; return false; }
    const want = Buffer.from(pairing.code), got = Buffer.from(normCode(input));
    const same = got.length === want.length ? crypto.timingSafeEqual(got, want) : (crypto.timingSafeEqual(want, want), false);
    if (same) return true;
    pairing.bad++;
    if (pairing.bad >= MAX_BAD_CODES) { pairing = null; log("pairing closed after 5 wrong codes; click Pair phone to try again"); }
    return false;
  }

  // ---------- challenges ----------

  function remember(challenge, kind, exp, token = null) {
    for (const [c, v] of challenges) if (v.exp <= now()) challenges.delete(c);
    // Sign-in options need no session: cap the table so a looping caller cannot grow it (oldest go first).
    while (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value);
    challenges.set(challenge, { kind, exp, token });
  }
  // Single use: a known, unexpired challenge of this kind, spent on the first look.
  // A pairing's challenge also says which page asked (token "pages" or null), so one page's never completes the other's.
  const spend = (kind, token) => (challenge) => {
    const v = challenges.get(challenge);
    challenges.delete(challenge);
    return !!v && v.kind === kind && v.exp > now() && (token === undefined || v.token === token);
  };

  // ---------- registration (pairing only) ----------

  // A new pairing's rpID: the tailnet's name in direct mode, else this Mac's host.
  const newRp = () => (direct ? direct.tailnet : rpID);
  // viaPages: the neutral page asked (server.js, from that origin only).
  async function registerOptions(body, { pages: viaPages = false } = {}) {
    if (viaPages && !pages) throw new AuthError(403, "This Mac doesn't take the phone app's page yet. Update Control Room.");
    if (!pairingOpen()) { pairing = null; throw new AuthError(403, "Pairing is closed. Click Pair phone on the Mac first."); }
    if (!codeMatches(body && body.code)) throw new AuthError(403, pairing ? "That code is wrong." : "Pairing is closed. Click Pair phone on the Mac first.");
    const opened = pairing; // the await below may see it closed (5 wrong codes, Forget, a paired phone) or replaced (a new click)
    let user = deps.store.get("phoneUserId");
    if (typeof user !== "string" || !user) { user = b64u(crypto.randomBytes(16)); deps.store.set("phoneUserId", user); }
    const opts = await wa.generateRegistrationOptions({
      rpName: "Control Room", rpID: viaPages ? Pages.RP_ID : newRp(), userName: who, userDisplayName: who,
      userID: Buffer.from(user, "base64url"), attestationType: "none",
      excludeCredentials: creds().map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    });
    if (pairing !== opened || !pairingOpen()) throw new AuthError(403, "Pairing is closed. Click Pair phone on the Mac first.");
    remember(opts.challenge, "register", Math.min(opened.until, now() + CHALLENGE_MS), viaPages ? "pages" : null);
    return opts;
  }

  // The neutral page's pairing (viaPages): its own origin and name only, saved rp "pages", no home. The answer's session
  // id is the page's token for this Mac, and the pairing is its first sign-in (the page never asks for the passkey right
  // after making it: a passkey just saved to a password manager may not be offered yet, measured 2026-12-22).
  async function registerVerify(body, { device = null, from = null, pages: viaPages = false } = {}) {
    if (viaPages && !pages) throw new AuthError(403, "This Mac doesn't take the phone app's page yet. Update Control Room.");
    // from: another Mac of this tailnet whose page asked for this pairing (server.js pairFrom); null = this Mac's page.
    const fromOk = !viaPages && !!direct && typeof from === "string" && from !== origin && Direct.tailnetOf(from.replace(/^https:\/\//, "")) === direct.tailnet;
    if (!pairingOpen()) { pairing = null; throw new AuthError(403, "Pairing is closed. Click Pair phone on the Mac first."); }
    let v;
    try {
      v = await wa.verifyRegistrationResponse({ response: body && body.response, expectedChallenge: spend("register", viaPages ? "pages" : null),
        expectedOrigin: viaPages ? Pages.ORIGIN : direct ? [...new Set([...trusted(), ...(fromOk ? [from] : [])])] : origin,
        expectedRPID: viaPages ? Pages.RP_ID : newRp(), requireUserVerification: true });
    } catch { v = null; }
    if (!v || !v.verified || !v.registrationInfo) throw new AuthError(403, "The passkey could not be checked. Try again.");
    const c = v.registrationInfo.credential;
    saveCreds([...creds().filter((x) => x.id !== c.id),
      { id: c.id, publicKey: b64u(c.publicKey), counter: c.counter || 0, transports: c.transports || [], addedAt: now(), ...(viaPages ? { rp: "pages" } : direct ? { rp: "tailnet" } : {}), ...(fromOk ? { home: from } : {}),
        ...(typeof device === "string" && device ? { device: device.slice(0, 24) } : {}) }]);
    pairing = null; // one phone per click
    log("a phone was paired");
    phonesMoved();
    return newSession(c.id);
  }

  // ---------- sign-in ----------

  // The passkeys of one kind ("tailnet" | "host"); without direct mode only host ones exist to this door.
  const ofScope = (scope) => creds().filter((c) => usable(c) && kindOf(c) === scope);
  const mineAll = () => creds().filter((c) => usable(c) && !isPages(c)); // a Mac's own page's passkeys (never a pages one)
  // asked: the page's `scope` ("tailnet" | "host" | none); cross: the request came from another Mac's page (server.js).
  // The answer names the scope used (direct mode only), so the phone can keep it per Mac.
  // viaPages: the neutral page asks, and only its own passkeys are offered.
  async function loginOptions({ scope: asked = null, cross = false, pages: viaPages = false } = {}) {
    const all = mineAll();
    const scope = viaPages ? "pages" : direct ? Direct.scopeOf({ asked, cross, hasHost: all.some((c) => !isTail(c)), hasTailnet: all.some(isTail) }) : "host";
    const list = ofScope(scope);
    if (!list.length) return { none: true };
    const opts = await wa.generateAuthenticationOptions({ rpID: rpFor(scope), userVerification: "required",
      allowCredentials: list.map((c) => ({ id: c.id, transports: c.transports })) });
    remember(opts.challenge, "login", now() + CHALLENGE_MS);
    return direct || viaPages ? { ...opts, scope } : opts;
  }

  async function loginVerify(body, { cross = false, pages: viaPages = false } = {}) {
    const response = body && body.response;
    const cred = creds().find((c) => response && c.id === response.id && usable(c) && isPages(c) === !!viaPages && (viaPages || !cross || isTail(c)));
    if (!cred) throw new AuthError(403, "This phone's passkey is not known here. Pair it from the Mac.");
    let v;
    try {
      v = await wa.verifyAuthenticationResponse({ response, expectedChallenge: spend("login"), expectedOrigin: originsOf(cred),
        expectedRPID: rpOf(cred), requireUserVerification: true,
        credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey, "base64url"), counter: cred.counter, transports: cred.transports } });
    } catch { v = null; }
    if (!v || !v.verified) throw new AuthError(403, "Sign-in failed. Try again.");
    saveCreds(creds().map((c) => (c.id === cred.id ? { ...c, counter: v.authenticationInfo.newCounter, usedAt: now() } : c)));
    return newSession(cred.id);
  }

  // ---------- a run from the phone ----------

  // The options for one run's Face ID check, its challenge bound to that run's token.
  async function runOptions(token) {
    if (typeof token !== "string" || !token) throw new AuthError(400, "No run to confirm.");
    // The passkeys of the kind the calling session signed in with (its page can use no other); no session known → as a sign-in.
    const mine = creds().find((c) => c.id === (asking.getStore() || {}).cred && usable(c));
    const all = mineAll();
    const scope = mine ? kindOf(mine) : direct ? Direct.scopeOf({ hasHost: all.some((c) => !isTail(c)), hasTailnet: all.some(isTail) }) : "host";
    const list = ofScope(scope);
    if (!list.length) throw new AuthError(403, "This phone is no longer paired. Pair it again from the Mac's Settings.");
    const opts = await wa.generateAuthenticationOptions({ rpID: rpFor(scope), userVerification: "required",
      allowCredentials: list.map((c) => ({ id: c.id, transports: c.transports })) });
    remember(opts.challenge, "run", now() + CHALLENGE_MS, token);
    return opts;
  }

  // True only for a known passkey's assertion, user verified (Face ID), over an unexpired challenge made for this
  // very token. Every challenge of the token is spent whatever the answer: one try per Run.
  async function runVerify(token, response) {
    const cred = creds().find((c) => response && typeof response === "object" && c.id === response.id && usable(c));
    let v = null;
    try {
      if (cred && typeof token === "string" && token) {
        v = await wa.verifyAuthenticationResponse({ response, expectedOrigin: originsOf(cred), expectedRPID: rpOf(cred), requireUserVerification: true,
          expectedChallenge: (challenge) => {
            const c = challenges.get(challenge);
            challenges.delete(challenge);
            return !!c && c.kind === "run" && c.token === token && c.exp > now();
          },
          credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey, "base64url"), counter: cred.counter, transports: cred.transports } });
      }
    } catch { v = null; }
    for (const [c, x] of challenges) if (x.kind === "run" && x.token === token) challenges.delete(c);
    if (!v || !v.verified || !v.authenticationInfo || v.authenticationInfo.userVerified !== true) return false;
    saveCreds(creds().map((c) => (c.id === cred.id ? { ...c, counter: v.authenticationInfo.newCounter, usedAt: now() } : c)));
    return true;
  }

  // ---------- sessions ----------

  function newSession(cred) {
    const id = crypto.randomBytes(32).toString("hex"), t = now();
    for (const [h, s] of sessions) if (t >= s.exp || t - s.seenAt >= IDLE_MS) sessions.delete(h);
    const exp = nextCutoff(t);
    sessions.set(hashOf(id), { exp, seenAt: t, savedAt: t, cred: typeof cred === "string" ? cred : null });
    save();
    return { id, maxAge: Math.max(1, Math.floor((exp - t) / 1000)), exp };
  }

  function live(id) {
    if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) return null;
    const h = hashOf(id), s = sessions.get(h);
    if (!s) return null;
    const t = now();
    if (t >= s.exp || t - s.seenAt >= IDLE_MS) { sessions.delete(h); save(); return null; }
    return s;
  }

  // The session for this id, or null (unknown, past its 3 AM, or 2 hours without the user's activity). Reading it
  // never extends it: the event stream and automatic reads call only this.
  function session(id) {
    const s = live(id);
    return s ? { exp: s.exp, idleExp: Math.min(s.exp, s.seenAt + IDLE_MS) } : null;
  }

  // A request the user made (a tap, opening a view, a send): the user's 2-hour idle clock starts over. The 3 AM end never moves.
  function touch(id) {
    const s = live(id);
    if (!s) return null;
    s.seenAt = now();
    if (s.seenAt - s.savedAt >= TOUCH_SAVE_MS) { s.savedAt = s.seenAt; save(); }
    return { exp: s.exp, idleExp: Math.min(s.exp, s.seenAt + IDLE_MS) };
  }

  // Runs a phone call under its session (server.js call), so a Face ID check it asks for (runOptions) offers the
  // passkeys of the kind that session signed in with.
  function during(id, fn) {
    const s = live(id);
    return asking.run({ cred: s ? s.cred : null }, fn);
  }

  function signOutAll() {
    sessions.clear();
    save();
    for (const fn of signOutListeners) { try { fn(); } catch { /* a listener never breaks sign-out */ } }
  }

  function forgetAll() {
    const n = creds().length;
    saveCreds([]);
    pairing = null;
    challenges.clear();
    signOutAll();
    if (n) log(`forgot ${n} phone${n > 1 ? "s" : ""}`);
    if (n) phonesMoved();
    return n;
  }

  // The paired phones, oldest first: what the list of paired devices shows. Never a key.
  const phones = () => creds().map((c) => ({ id: c.id, device: typeof c.device === "string" && c.device ? c.device : "Phone",
    addedAt: Number.isFinite(c.addedAt) ? c.addedAt : null, usedAt: Number.isFinite(c.usedAt) ? c.usedAt : null }));

  // One phone removed: its passkey, its sessions, its open streams and its lock-screen alerts (the sign-out listeners
  // are handed its id). Every other phone stays signed in. → was it there
  function forget(id) {
    const list = creds();
    if (typeof id !== "string" || !list.some((c) => c.id === id)) return false;
    saveCreds(list.filter((c) => c.id !== id));
    for (const [h, s] of sessions) if (s.cred === id) sessions.delete(h);
    save();
    challenges.clear(); // a sign-in or run check under way starts over
    for (const fn of signOutListeners) { try { fn(id); } catch { /* a listener never breaks a removal */ } }
    log("forgot 1 phone");
    phonesMoved();
    return true;
  }
  // One session ended from the phone itself (POST /auth/logout: the phone removed this Mac from its list). Its streams
  // close and the lock-screen alerts its passkey asked for stop; the phone's passkey stays paired. The listeners get
  // the passkey id, or false for a session from before passkeys were kept (never undefined: that means everyone).
  // → was there a session
  function endSession(id) {
    const h = hashOf(id), s = id ? sessions.get(h) : null;
    if (!s) return false;
    sessions.delete(h);
    save();
    const one = typeof s.cred === "string" ? s.cred : false;
    for (const fn of signOutListeners) { try { fn(one); } catch { /* a listener never breaks a sign-out */ } }
    log("signed out 1 phone session");
    return true;
  }
  // The passkey the phone call being answered signed in with (during), or null.
  const currentCred = () => (asking.getStore() || {}).cred || null;

  return {
    rpID, origin, trusted, homes, during, direct: !!direct, pages, openPairing, pairingOpen, registerOptions, registerVerify, loginOptions, loginVerify, runOptions, runVerify, session, touch,
    pairingHolds, closePairing, phones, forget, endSession, currentCred, onPhones: (fn) => { phoneListeners.add(fn); return () => phoneListeners.delete(fn); },
    signOutAll, forgetAll, onSignOut: (fn) => { signOutListeners.add(fn); return () => signOutListeners.delete(fn); }, count: () => creds().length,
  };
}

module.exports = { createAuth, IDLE_MS, nextCutoff, PAIR_MS, hashOf, deviceWord };

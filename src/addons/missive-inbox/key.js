"use strict";
// The missive-inbox add-on's main half, step (2): the user's own Missive API token,
// pasted once in Settings › Missive and kept by core tokenfile.js in its own 0600 file. It fills core's `desk` calls
// (state-api deskStatus / deskSetLink / deskClear, both doors) the way desk's desk.js does; the two add-ons never
// run together (manifest `conflicts`).
// 🚨 The token is a secret: it leaves main only in an `Authorization: Bearer` header to Missive's API (step 3). Never
// logged, in the snapshot, an error, or returned to a page: Settings sees dots only.

const { createTokenFile } = require("../../main/tokenfile");

const FILE = "missive-api.token";
const TOKEN_RE = /^[A-Za-z0-9._~-]{16,512}$/;
const MASK = "••••••••••••";
const WHY = {
  invalid: "That doesn't look like a Missive API token. Copy it again from Missive: Settings → API.",
  unsaved: "Could not save the token.",
  unremoved: "Could not remove the token.",
  "not-private": "The saved token file isn't private to your account, so it wasn't read. Paste the token again.",
  unreadable: "Could not read the saved token. Paste it again.",
};

// What was pasted → the bare token: spaces trimmed and a leading "Bearer " dropped. Never quoted back in an error.
function parseToken(text) {
  const t = String(text ?? "").trim().replace(/^bearer\s+/i, "");
  return TOKEN_RE.test(t) ? { ok: true, token: t } : { ok: false, error: WHY.invalid };
}

// deps: { dir (the app's data dir), log(line), onChange() } → { tokens, desk }
function createMissiveKey({ dir, log = (m) => console.error("missive-inbox: " + m), onChange = () => {} }) {
  const tokens = createTokenFile({ dir, name: FILE, valid: (t) => TOKEN_RE.test(t), log, onChange });
  const desk = {
    view: () => ({ set: tokens.exists() }),
    status() { const set = tokens.exists(); return { set, masked: set ? MASK : null, kind: "missive-api" }; },
    async setLink(text) {
      const p = parseToken(text);
      if (!p.ok) return p;
      const r = tokens.set(p.token);
      return r.ok ? { ok: true, masked: MASK } : { ok: false, error: WHY[r.why] || WHY.unsaved };
    },
    clear() { const r = tokens.clear(); return r.ok ? r : { ok: false, error: WHY[r.why] || WHY.unremoved }; },
  };
  return { tokens, desk };
}

module.exports = { FILE, TOKEN_RE, MASK, parseToken, createMissiveKey };

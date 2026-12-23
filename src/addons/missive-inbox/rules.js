"use strict";
// The missive-inbox add-on's Clear and Snooze, step (6). Missive's
// REST API has no per-user archive or snooze, so the setup guide has the user make one Missive rule per action that fires
// on a post whose text is that action's code word (the `missive-inbox-actions` §3 pattern). A tap here posts the code word
// under the rules' username, waits for the rule, deletes the post, re-closes a thread that was closed, and re-reads the Inbox.
// The username is what the user's rules match on ("Username is …"): "Control Room" unless config `missiveRuleName` is
// exactly "Switchboard" (ruleName). A user edits that one word in each rule, then sets the key; never the other order.
// Config `missiveRules` names the rules the user made; an action gets a button only when it is named there AND its code
// word is saved. Only from a click on the Mac window or a tap on the paired phone (core inboxAct); the `/missive/` door has
// no route to it. ⛔ Never sends mail, never deletes anything but its own code post.
// 🚨 Code words and the token are secrets: each code word in its own 0600 file (core tokenfile.js), pasted in Settings ›
// Inbox; never logged, in the snapshot, an error, or returned to a page. Failures log a status or an error's name.

const { createTokenFile } = require("../../main/tokenfile");

const API = "https://public.missiveapp.com/v1";
const ACTIONS = Object.freeze({ // action → [button label, done line]
  clear: ["Clear", "Cleared."],
  "snooze-mon": ["Monday", "Snoozed to Monday."],
  "snooze-tue": ["Tuesday", "Snoozed to Tuesday."],
  "snooze-wed": ["Wednesday", "Snoozed to Wednesday."],
  "snooze-thu": ["Thursday", "Snoozed to Thursday."],
  "snooze-fri": ["Friday", "Snoozed to Friday."],
  "snooze-month": ["A month", "Snoozed for a month."],
});
const CODE_RE = /^\S[^\r\n]{2,62}\S$/; // 4–64 characters on one line, no space at either end
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAIT_MS = 6000;     // the rule fires within a few seconds of the post
const TIMEOUT_MS = 10 * 1000;
const DELETE_TRIES = 3;
const MASK = "••••••••";
const WHY = {
  invalid: "A code word is 4 to 64 characters on one line.",
  unsaved: "Could not save the code word.",
  unremoved: "Could not remove the code word.",
  notToken: "Add your Missive API token in Settings › Missive first.",
  busy: "Another Clear or Snooze is still running. Try again in a moment.",
  off: "That button isn't set up. See Settings › Missive › Missive rules.",
  unreadable: "Couldn't read that thread in Missive.",
  guest: "You're a guest on that thread, so your rules can't act on it.",
  refused: "Missive refused the token. Paste a new one in Settings › Missive.",
  slow: "Missive asked us to slow down. Try again in a minute.",
  failed: "Couldn't reach Missive.",
  stuck: "The code word is still on that thread in Missive: open it and delete the code word's post by hand.",
};

const fileOf = (action) => `missive-rule-${action}.code`;
const isAction = (a) => typeof a === "string" && Object.prototype.hasOwnProperty.call(ACTIONS, a);

// Config `missiveRules` → the action names it lists, each once, in ACTIONS order; anything else dropped. Unset → [].
function namedRules(v) {
  const want = new Set(Array.isArray(v) ? v.filter(isAction) : []);
  return Object.keys(ACTIONS).filter((a) => want.has(a));
}

// What was pasted → { ok, code } | { ok: false, error }. Never quoted back.
function parseCode(text) {
  const t = String(text ?? "").trim();
  return CODE_RE.test(t) ? { ok: true, code: t } : { ok: false, error: WHY.invalid };
}

// The thread's `users` entry for the token's owner: by id when known, else the only entry on a private thread.
function meOf(conv, meId) {
  const users = Array.isArray(conv && conv.users) ? conv.users : [];
  if (meId) return users.find((u) => u && u.id === meId) || null;
  return users.length === 1 ? users[0] : null;
}

// Config `missiveRuleName` → the username the code-word post carries. Only the two names the app has had; anything
// else, or unset, is the old one, so a rule made before the rename keeps firing untouched.
const RULE_NAMES = Object.freeze(["Control Room", "Switchboard"]);
const ruleName = (v) => (v === RULE_NAMES[1] ? RULE_NAMES[1] : RULE_NAMES[0]);

// The POST body: the code word under the rules' username; `organization` only on a shared thread (passing it on a
// private one would share it). Missive requires `notification` (no rule reads it: it says the app's name of today).
function postBody(id, org, code, name) {
  return { posts: { conversation: id, ...(org ? { organization: org } : {}), username: ruleName(name), text: code,
    notification: { title: "Switchboard", body: "Inbox update" } } };
}

// deps: { dir, token (core tokenfile of the API token: peek()), names() (config missiveRules → namedRules),
// name() (config missiveRuleName → ruleName, read at each tap), fetch,
// reread() (a forced Inbox read; resolves when done), inInbox(id) (after that read), onChange(), sleep(ms), log, fake }
function createMissiveRules({ dir, token, names = () => [], name = () => undefined, fetch, reread = async () => {}, inInbox = () => false,
  onChange = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = (m) => console.error("missive-inbox: " + m), fake = false }) {
  const codes = {};
  for (const a of Object.keys(ACTIONS)) codes[a] = createTokenFile({ dir, name: fileOf(a), valid: (t) => CODE_RE.test(t), log, onChange });
  let busy = false;
  let meId = null;

  // The buttons the page may show: named in config with a code word saved (the dev snapshot: every named one).
  const ready = () => namedRules(names()).filter((a) => fake || codes[a].exists());

  async function call(method, pathname, tok, body) {
    const res = await fetch(API + pathname, { method, headers: { accept: "application/json", authorization: `Bearer ${tok}`,
      ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    let json = null;
    if (res.ok && res.status !== 204) { try { json = await res.json(); } catch { json = null; } }
    return { status: res.status, ok: res.ok, json };
  }
  const whyOf = (s) => (s === 401 || s === 403 ? WHY.refused : s === 429 ? WHY.slow : WHY.failed);

  // The token owner's Missive user id, once per token (GET /users: `me: true`); null when the list doesn't say.
  async function whoAmI(tok) {
    if (meId) return meId;
    const r = await call("GET", "/users?limit=200", tok).catch(() => null);
    const u = r && r.json && Array.isArray(r.json.users) ? r.json.users.find((x) => x && x.me === true) : null;
    meId = u && typeof u.id === "string" ? u.id : null;
    return meId;
  }

  async function run(id, action, tok, code) {
    const got = await call("GET", `/conversations/${id}`, tok);
    if (!got.ok) { log(`act: thread read answered ${got.status}`); return { ok: false, error: got.status === 404 ? WHY.unreadable : whyOf(got.status) }; }
    const conv = got.json && Array.isArray(got.json.conversations) ? got.json.conversations[0] : null;
    if (!conv) return { ok: false, error: WHY.unreadable };
    if (!Array.isArray(conv.users)) return { ok: false, error: WHY.guest };
    const org = conv.organization && typeof conv.organization.id === "string" ? conv.organization.id : null;
    const me = meOf(conv, await whoAmI(tok));
    const wasClosed = !!(me && me.closed === true);

    const post = await call("POST", "/posts", tok, postBody(conv.id || id, org, code, name()));
    const postId = post.json && post.json.posts && typeof post.json.posts.id === "string" ? post.json.posts.id : null;
    if (!postId) { // taken but no id to delete it by: the code word may be on the thread
      log(`act: post answered ${post.status}`);
      return post.ok ? { ok: false, error: WHY.stuck, stuck: true } : { ok: false, error: whyOf(post.status) };
    }

    let deleted = false;
    try { await sleep(WAIT_MS); } finally {
      // whatever the wait did: re-close a thread that was closed, then delete the code post (a 429 waits and tries again)
      if (wasClosed) {
        const body = { conversations: [{ id: conv.id || id, ...(org ? { organization: org } : {}), close: true }] };
        await call("PATCH", `/conversations/${conv.id || id}`, tok, body).catch(() => null);
      }
      for (let i = 0; i < DELETE_TRIES && !deleted; i++) {
        const d = await call("DELETE", `/posts/${postId}`, tok).catch(() => null);
        if (d && d.ok) deleted = true;
        else { log(`act: code post delete answered ${d ? d.status : "nothing"}`); if (i < DELETE_TRIES - 1) await sleep(2000); }
      }
    }
    if (!deleted) return { ok: false, error: WHY.stuck, stuck: true };
    await Promise.resolve(reread()).catch(() => {});
    const landed = !inInbox(id);
    return { ok: true, instant: { ran: true, landed,
      line: landed ? ACTIONS[action][1] : "Sent, but the thread is still in your Inbox. Check that rule's code word in Missive." } };
  }

  return {
    ready,
    // Settings › Missive › Missive rules (the Mac only): every action, whether config names it, whether its code word is saved.
    status: () => ({ ok: true, name: ruleName(name()), rules: Object.keys(ACTIONS).map((a) => ({ action: a, label: ACTIONS[a][0], named: namedRules(names()).includes(a), set: codes[a].exists() })), masked: MASK }),
    set(action, text) {
      if (!isAction(action)) return { ok: false, error: WHY.off };
      const p = parseCode(text);
      if (!p.ok) return p;
      const r = codes[action].set(p.code);
      return r.ok ? { ok: true, masked: MASK } : { ok: false, error: WHY.unsaved };
    },
    clear(action) {
      if (!isAction(action)) return { ok: false, error: WHY.off };
      return codes[action].clear().ok ? { ok: true } : { ok: false, error: WHY.unremoved };
    },
    // A token saved or removed: the owner's id is read again.
    tokenChanged() { meId = null; },
    // One tap: { ok, instant: { ran, landed, line } } | { ok: false, error[, stuck] }.
    async act(id, action) {
      if (typeof id !== "string" || !(UUID_RE.test(id) || (fake && /^fake-\d+$/.test(id))) || !isAction(action) || !ready().includes(action)) return { ok: false, error: WHY.off };
      if (busy) return { ok: false, error: WHY.busy };
      busy = true;
      try {
        if (fake) { await sleep(600); return { ok: true, instant: { ran: true, landed: true, line: ACTIONS[action][1] } }; }
        const tok = token.peek();
        if (!tok) return { ok: false, error: WHY.notToken };
        const code = codes[action].peek();
        if (!code) return { ok: false, error: WHY.off };
        return await run(id, action, tok, code);
      } catch (e) {
        log(`act failed (${(e && e.name) || "error"})`);
        return { ok: false, error: WHY.failed };
      } finally { busy = false; }
    },
  };
}

module.exports = { ACTIONS, CODE_RE, WAIT_MS, WHY, MASK, RULE_NAMES, ruleName, fileOf, isAction, namedRules, parseCode, meOf, postBody, createMissiveRules };

"use strict";
// The Claude Code signals check (SPEC "Self-check", Claude Code signals), the pure half: what each mock-API scenario
// must leave in its events file, the field shapes the newest live events must carry, when a new Claude Code version
// is due a test, and the row the result shows as (Settings › Self-check and Robots). No file, process or clock here:
// main's runner (src/main/signalcheck-run.mjs, a child process) gathers the facts and src/main/signalcheck.js keeps
// the result. Every hook signal this app and the Integrator rely on was measured on 2.1.285; this re-measures them.

const ID = "control-room.signals";

// One scenario per throwaway claude: what the mock answers, and the StopFailure it must produce.
const SCENARIOS = {
  plan: { error: "rate_limit", plan: true, what: "plan limit" },
  r429: { error: "rate_limit", plan: false, what: "per-minute 429" },
  r529: { error: "server_error", plan: null, what: "529 overloaded" },
  r402: { error: "billing_error", plan: null, what: "402 billing" },
};
const SCENARIO_ORDER = Object.keys(SCENARIOS);
const SIGNED_OUT = "authentication_failed";
// Claude Code asked "Do you trust this folder?" where the throwaway sessions start (a Mac with no source folder and no
// keeper folder: field report 2026-12-29, every scenario "no SessionStart; no StopFailure; no SessionEnd"). No session
// ran, so nothing was measured: not a verdict on the signals, and never a red card the user has no button for.
const UNTRUSTED_NOTE = "Not measured on this Mac yet";
const UNTRUSTED_WORDS = "Claude Code asked whether to trust the folder the check starts in, so no test session ran and its signals were not measured";
// Where the throwaway sessions start. A folder Claude Code already trusts comes first (the source folder, then the
// keeper's). A Mac with neither gets a folder of the app's own that is EMPTY, and only there may the run answer the
// trust question itself (ruled 2026-12-29 9:36 AM CST: "yes let app trust empty folders if safe"): an empty folder
// holds no settings, hooks or code for the trust to let run. Measured 2026-12-29 on 2.1.352 with a scratch home: the
// answer stored trust for that one folder, a second start asked nothing, the folder stayed empty. Not empty, a link,
// or not creatable → the app's folder as before, never answered.
// deps: { exists(p), ownEmpty() → true only when the app's folder is a real, empty directory (made if missing) }.
function startFolder({ src, keeper, own, app }, deps) {
  if (src && deps.exists(src)) return { dir: src, mayTrust: false };
  if (keeper && deps.exists(keeper)) return { dir: keeper, mayTrust: false };
  if (own && deps.ownEmpty()) return { dir: own, mayTrust: true };
  return { dir: app, mayTrust: false };
}
const untrustedVerdict = (name) => ({ scenario: name, ok: false, untrusted: true, problems: [UNTRUSTED_WORDS] });
const SIGNED_OUT_WORDS = "Claude Code was not signed in when the check ran, so its signals were not measured; it tries again within the hour";

function parseEvents(text) {
  const out = [];
  for (const line of String(text || "").split("\n")) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o && typeof o === "object" && !Array.isArray(o)) out.push(o); } catch { /* a cut line */ }
  }
  return out;
}

const extraOf = (e) => (e && e.extra && typeof e.extra === "object" ? e.extra : {});
const errorOf = (e) => { const x = extraOf(e); return typeof x.error === "string" ? x.error : typeof x.error_type === "string" ? x.error_type : null; };

// One scenario's events file → { scenario, ok, problems: [short words] }. Main-thread events only (no agent_id).
function scenarioVerdict(name, events) {
  const want = SCENARIOS[name];
  if (!want) return { scenario: name, ok: false, problems: ["unknown scenario"] };
  const main = (events || []).filter((e) => !e.agent_id);
  const problems = [];
  const starts = main.filter((e) => e.event === "SessionStart");
  if (!starts.some((e) => extraOf(e).source === "startup"))
    problems.push(starts.length ? `SessionStart source ${extraOf(starts[0]).source ?? "missing"} (want startup)` : "no SessionStart");
  const fails = main.filter((e) => e.event === "StopFailure");
  // "Not logged in" is claude's own answer before any request leaves: the mock was never asked, so nothing was
  // measured (2026-11-30 3:30 AM CST: all four said it, and the row blamed the signals). Not a verdict on the signals.
  if (fails.some((f) => errorOf(f) === SIGNED_OUT)) return { scenario: name, ok: false, signedOut: true, problems: [SIGNED_OUT_WORDS] };
  if (fails.length !== 1) problems.push(fails.length ? `${fails.length} StopFailures (want 1)` : "no StopFailure");
  if (fails.length) {
    const f = fails[0], err = errorOf(f);
    if (err !== want.error) problems.push(`StopFailure error ${err === null ? "missing" : err} (want ${want.error})`);
    if (want.plan !== null && f.plan_limit !== want.plan)
      problems.push(`plan_limit ${typeof f.plan_limit === "boolean" ? f.plan_limit : "missing"} (want ${want.plan})`);
  }
  const ends = main.filter((e) => e.event === "SessionEnd");
  if (!ends.some((e) => extraOf(e).reason === "prompt_input_exit"))
    problems.push(ends.length ? `SessionEnd reason ${extraOf(ends[0]).reason ?? "missing"} (want prompt_input_exit)` : "no SessionEnd");
  return { scenario: name, ok: problems.length === 0, problems };
}

// The live log's newest event of each kind must carry the fields the app reads. A kind with no event yet is "not
// seen", never a failure. → { ok, failed: ["Stop.signoff", …], notSeen: ["StopFailure", …] }
const isStr = (v) => typeof v === "string" && v.length > 0;
const strOrNull = (v) => v === null || typeof v === "string";
const FIELDS = {
  Stop: [["signoff", (e) => "signoff" in e && strOrNull(e.signoff)], ["hook_active", (e) => typeof e.hook_active === "boolean"],
    ["session_id", (e) => isStr(e.session_id)], ["pane", (e) => "pane" in e && strOrNull(e.pane)]],
  PostCompact: [["extra.trigger", (e) => isStr(extraOf(e).trigger) || isStr(extraOf(e).reason)]],
  UserPromptSubmit: [["session_id", (e) => isStr(e.session_id)], ["pane", (e) => "pane" in e && strOrNull(e.pane)]],
  StopFailure: [["extra.error", (e) => isStr(errorOf(e))], ["plan_limit", (e) => typeof e.plan_limit === "boolean"]],
};
function fieldShapeCheck(events) {
  const newest = {};
  for (const e of events || []) if (e && FIELDS[e.event] && !e.agent_id) newest[e.event] = e; // file order: the last wins
  const failed = [], notSeen = [];
  for (const [kind, checks] of Object.entries(FIELDS)) {
    const e = newest[kind];
    if (!e) { notSeen.push(kind); continue; }
    for (const [field, ok] of checks) if (!ok(e)) failed.push(`${kind}.${field}`);
  }
  return { ok: failed.length === 0, failed, notSeen };
}

// ~/.claude/settings.json runs cr-hook.mjs on PermissionDenied.
function permissionDeniedWired(settings) {
  const list = settings && settings.hooks && Array.isArray(settings.hooks.PermissionDenied) ? settings.hooks.PermissionDenied : [];
  return list.some((m) => m && Array.isArray(m.hooks) && m.hooks.some((h) => h && typeof h.command === "string" && h.command.includes("hooks/cr-hook.mjs")));
}

// A version change is due a test: a known current version that is not the last tested one.
const versionDue = (lastTested, current) => !!current && current !== lastTested;

// The stored result is stale and the check should run again (ruled 2026-11-06 8:34 AM CST: the panel showed a fail
// recorded before a fix was installed; a fresh run passed): it was recorded by other signal-check code than this app
// runs now (`codeId`, main/signalcheck.js CODE_ID: an install changed it), or a Claude Code version is not yet tested.
// A run that measured nothing because its sessions were not signed in (`signedOut`) is stale too: the hourly tick tries
// again, so one bad moment never stays red until the next Monday.
const staleResult = (r, codeId, lastTested, current) => (!!r && !!codeId && r.codeId !== codeId) || (!!r && r.signedOut === true) || versionDue(lastTested, current);

// Everything gathered → the stored result. parts: { version, scenarios: [verdict], fields, selfTests: [{ name, code }],
// permissionDenied (bool), error? (the run itself broke: timeout, no tmux, no claude) }.
function combine(parts, at) {
  const failures = [];
  if (parts.error) failures.push(parts.error);
  const signedOut = (parts.scenarios || []).some((s) => s.signedOut);
  if (signedOut) failures.push(SIGNED_OUT_WORDS); // once, not per scenario
  const untrusted = (parts.scenarios || []).some((s) => s.untrusted);
  if (untrusted) failures.push(UNTRUSTED_WORDS); // once, not per scenario
  for (const s of parts.scenarios || []) if (!s.ok && !s.signedOut && !s.untrusted) failures.push(`${s.scenario}: ${s.problems.join("; ")}`);
  if (parts.fields && parts.fields.failed.length) failures.push(`live log missing ${parts.fields.failed.join(", ")}`);
  for (const t of parts.selfTests || []) if (t.code !== 0) failures.push(`${t.name} --self-test exit ${t.code === null ? "none" : t.code}`);
  if (parts.permissionDenied === false) failures.push("PermissionDenied hook not wired to cr-hook.mjs");
  return { at, version: parts.version || null, ok: failures.length === 0, failures, ...(signedOut ? { signedOut: true } : {}), ...(untrusted ? { untrusted: true } : {}),
    notSeen: parts.fields ? parts.fields.notSeen : [], scenarios: (parts.scenarios || []).map((s) => ({ scenario: s.scenario, ok: s.ok })) };
}

// `claude auth status --json` → true (signed in) | false (it says it is not) | null (no answer to read: an older Claude
// Code, a broken print). It exits 1 when signed out and still prints the JSON (measured 2026-12-02, 2.1.322).
function loggedInOf(stdout) {
  try { const j = JSON.parse(String(stdout)); return j && typeof j.loggedIn === "boolean" ? j.loggedIn : null; } catch { return null; }
}
const SIGN_IN_WORDS = "Sign in to Claude Code first";
const SIGN_IN_REASON = "Claude Code is not signed in on this Mac, so the check did not start (it would only open the sign-in page). Run claude in Terminal and sign in; the check runs within the hour after.";

// Nothing but the trust question stood in the way: not measured, never a fail.
const onlyUntrusted = (r) => !!r && r.untrusted === true && Array.isArray(r.failures) && r.failures.length === 1;

const titleOf = (r) => `Claude Code signals (version ${(r && r.version) || "unknown"})`;

// The Self-check list's line: { id, name, result: pass | fail | unknown, reason }.
// needsSignIn (main: the last ask found Claude Code signed out, so no run started): not checked, and the row says why.
function checkRow(r, running, needsSignIn) {
  if (needsSignIn && !running) return { id: "signals", name: "Claude Code signals", result: "unknown", note: SIGN_IN_WORDS, reason: SIGN_IN_REASON };
  if (!r) return { id: "signals", name: "Claude Code signals", result: "unknown", reason: running ? "Running now" : "Not run yet" };
  if (onlyUntrusted(r)) return { id: "signals", name: titleOf(r), result: "unknown", note: UNTRUSTED_NOTE, reason: UNTRUSTED_WORDS };
  const n = (r.scenarios || []).length;
  const seen = r.notSeen && r.notSeen.length ? ` · not seen yet: ${r.notSeen.join(", ")}` : "";
  return { id: "signals", name: titleOf(r), result: r.ok ? "pass" : "fail",
    reason: r.ok ? `${n} of ${n} mock scenarios, live fields, Integrator self-tests and PermissionDenied wiring OK${seen}`
      : `Version ${r.version || "unknown"}: ${r.failures.join(" · ")}${seen}` };
}

// The Robots row (app: true, owned by config keeper via addons/robots/lib.js OWN_IDS). A failing check reads like a failing robot.
function robotRow(r, running, needsSignIn) {
  const base = { id: ID, name: titleOf(r), schedule: "After each Claude Code update, Mon 3:30 AM, and by hand", lastRun: r ? r.at : null,
    exit: null, runs: null, app: true, runningSince: null };
  if (running) return { ...base, health: "running", why: "" };
  if (needsSignIn) return { ...base, health: "ok", why: SIGN_IN_WORDS };
  if (onlyUntrusted(r)) return { ...base, health: "ok", why: UNTRUSTED_NOTE };
  if (r && !r.ok) return { ...base, health: "failed", why: `Version ${r.version || "unknown"}: ${r.failures.join(" · ")}` };
  return { ...base, health: "ok", why: "" };
}

// Where a program is: the first of the usual folders that holds it, else the first folder on PATH that does, else null.
// deps: { isFile(p), env? }. The usual folders stay first so a Mac that has them finds what it always did.
function findBin(fixed, name, deps) {
  const dirs = String((deps.env || {}).PATH || "").split(":").filter((d) => d.startsWith("/"));
  return [...fixed, ...dirs.map((d) => d.replace(/\/+$/, "") + "/" + name)].find((p) => deps.isFile(p)) || null;
}

module.exports = { ID, SCENARIO_ORDER, findBin, parseEvents, scenarioVerdict, fieldShapeCheck, permissionDeniedWired, versionDue, staleResult,
  SIGNED_OUT_WORDS, UNTRUSTED_WORDS, UNTRUSTED_NOTE, untrustedVerdict, startFolder, SIGN_IN_WORDS, loggedInOf, combine, checkRow, robotRow };

"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The release update source (SPEC "Updates" › From a release): a copy installed from the disk image knows its version
// and where releases are listed (build.json `release: { version, feed }`, written by scripts/build-app.mjs --release;
// config `updateFeed` overrides the feed). About a minute after start, then hourly, it reads the feed (GitHub's
// "latest release" JSON); a newer version with one .dmg asset shows "Update available". The user's click (Mac or
// phone) downloads that disk image, checks its SHA-256 against the release's digest, opens it read-only, checks the
// app inside (signature, the same bundle id, the version the release names), swaps it in for the running app (the
// old one is kept if the copy fails) and closes the image; the stamp watch (updates.js) then offers "New version
// ready". No git, no npm, no build on the user's Mac. Same states and view as source.js, so the bar is the same.
// A failed CHECK (offline, no feed) shows nothing; it is only logged. Log: ~/.control-room/update-source.log.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { swapInstall } = require("../lib/swapinstall");
const { lastLine } = require("./source");

const FIRST_MS = 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;
const FEED_MS = 30 * 1000;
const DOWNLOAD_MS = 20 * 60 * 1000;
const TOOL_MS = 5 * 60 * 1000;
const MAX_BYTES = 1024 * 1024 * 1024;
const { ofBundle } = require("../lib/identity"); // the disk image must hold THIS app's own name (either identity updates only itself)

// "1.2.3" or "v1.2.3" → [1, 2, 3]; anything else → null.
function parseVersion(v) {
  const m = typeof v === "string" && /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function newerVersion(a, b) { // a newer than b?
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
function httpsOnly(u) {
  try { const p = new URL(u); return p.protocol === "https:" && !p.username && !p.password ? p.toString() : ""; } catch { return ""; }
}

// A stamp's release, or null: { version, feed } (feed "" when the build named none; config may still give one).
function parseRelease(stamp) {
  const r = stamp && stamp.release;
  if (!r || !parseVersion(r.version)) return null;
  return { version: String(r.version).replace(/^v/, ""), feed: httpsOnly(r.feed) };
}

// The feed's latest release → { version, tag, asset: { name, url, size, sha256 } } or a reason it is not one.
function pickRelease(json) {
  if (!json || typeof json !== "object") return { why: "the feed is not a release" };
  if (json.draft || json.prerelease) return { why: "the latest is a draft or pre-release" };
  const version = parseVersion(json.tag_name) ? String(json.tag_name).trim().replace(/^v/, "") : null;
  if (!version) return { why: "its tag is not a version: " + String(json.tag_name).slice(0, 40) };
  const dmgs = (Array.isArray(json.assets) ? json.assets : []).filter((a) => a && typeof a.name === "string" && /\.dmg$/i.test(a.name));
  if (dmgs.length !== 1) return { why: `it has ${dmgs.length} disk images, not one` };
  const a = dmgs[0], url = httpsOnly(a.browser_download_url);
  const sha = typeof a.digest === "string" && /^sha256:([0-9a-f]{64})$/.exec(a.digest);
  if (!url) return { why: "its download link is not https" };
  if (!sha) return { why: "its disk image has no SHA-256 digest" };
  if (!Number.isFinite(a.size) || a.size <= 0 || a.size > MAX_BYTES) return { why: "its disk image size is wrong" };
  return { version, tag: String(json.tag_name), asset: { name: a.name, url, size: a.size, sha256: sha[1] } };
}

async function defaultFetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Control-Room-updater" }, signal: AbortSignal.timeout(FEED_MS) });
  if (!res.ok) throw new Error(`the feed answered ${res.status}`);
  return res.json();
}
// Streams url into file, never past maxBytes; resolves the SHA-256 (hex) of what was written.
// onBytes(n): how much has arrived so far (the page's percent).
async function defaultDownload(url, file, { maxBytes, onBytes = () => {} }) {
  const res = await fetch(url, { headers: { "User-Agent": "Control-Room-updater" }, signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
  const hash = crypto.createHash("sha256");
  let n = 0;
  const body = Readable.fromWeb(res.body);
  body.on("data", (c) => { n += c.length; if (n > maxBytes) body.destroy(new Error("the download is larger than the release says")); hash.update(c); onBytes(n); });
  await pipeline(body, fs.createWriteStream(file, { mode: 0o600 }));
  return hash.digest("hex");
}
function defaultExec(cmd, args, { timeout = TOOL_MS } = {}) {
  const cp = require("child_process");
  return new Promise((resolve, reject) => {
    cp.execFile(cmd, args, { timeout, maxBuffer: 1 << 22 }, (err, stdout, stderr) => {
      if (err) { err.stdout = String(stdout || ""); err.stderr = String(stderr || ""); reject(err); return; }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}
const LOG_FILE = path.join(crHome(os.homedir()), "update-source.log");
function defaultLog(line) {
  try { fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} release ${line}\n`, { mode: 0o600 }); } catch { /* not logged */ }
}

// deps: stamp (the running build.json), bundle (the running app's .app folder), feed? (config updateFeed: wins over the
// stamp's), workDir (where the image is downloaded and opened; emptied after), fetchJson, download, exec, swap, log,
// onChange, timers, firstMs, everyMs.
function createRelease({ stamp, bundle, feed = "", workDir = path.join(crHome(os.homedir()), "update-download"),
  fetchJson = defaultFetchJson, download = defaultDownload, exec = defaultExec, swap = swapInstall, log = defaultLog,
  onChange = () => {}, timers = globalThis, firstMs = FIRST_MS, everyMs = EVERY_MS }) {
  const rel = parseRelease(stamp);
  const feedUrl = rel ? (httpsOnly(feed) || rel.feed) : "";
  const on = !!(rel && feedUrl && bundle);
  let state = "none", latest = null, error = null, dismissed = null, first = null, every = null, checking = null;
  // While working: step "download" (pct 0-100) | "check" | "install" (his 2026-12-19 report: the page must say what
  // is happening, so an Update tap never looks like nothing happened).
  let step = null, pct = null;
  const set = (s, e = null) => { state = s; error = e; if (s !== "working") { step = null; pct = null; } onChange(); };
  const stepTo = (st, p = null) => { if (st === step && p === pct) return; step = st; pct = p; onChange(); };

  // manual: the user's "Check for updates" (a hidden version shows again). Answers { ok, state } or { ok: false, error }.
  // One read of the feed at a time: a second caller (a linked Mac's tap during the timed check) gets that same
  // read's answer, never the state from before it.
  async function check(manual = false) {
    if (!on) return { ok: true, state: "none" };
    if (manual === true && dismissed) { dismissed = null; onChange(); }
    if (state === "working" || state === "done") return { ok: true, state };
    if (!checking) checking = readFeed().finally(() => { checking = null; });
    return checking;
  }
  async function readFeed() {
    try {
      const pick = pickRelease(await fetchJson(feedUrl));
      if (state === "working" || state === "done") return { ok: true, state };
      if (!pick.version) { log("check: no update: " + pick.why); if (state !== "failed" && state !== "none") { latest = null; set("none"); } return { ok: true, state }; }
      if (newerVersion(pick.version, rel.version)) {
        if (state !== "available" || !latest || latest.version !== pick.version) { latest = pick; set(state === "failed" ? "failed" : "available", error); }
        else latest = pick;
      } else if (state !== "none") { latest = null; set("none"); }
      return { ok: true, state };
    } catch (e) {
      log("check failed: " + lastLine(e));
      return { ok: false, error: lastLine(e) };
    }
  }

  async function run(opts = {}) {
    const want = latest;
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    const dmg = path.join(workDir, "update.dmg"), mount = path.join(workDir, "mnt");
    let attached = false;
    try {
      stepTo("download", 0);
      const sha = await download(want.asset.url, dmg, { maxBytes: want.asset.size,
        onBytes: (n) => { const p = Math.min(100, Math.floor((n / want.asset.size) * 100)); if (p >= pct + 5 || p === 100) stepTo("download", p); } });
      stepTo("check");
      if (sha !== want.asset.sha256) throw new Error("the download's checksum does not match the release");
      fs.mkdirSync(mount);
      await exec("hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg]);
      attached = true;
      const appName = ofBundle(bundle).app, app = path.join(mount, appName);
      if (!fs.existsSync(app)) throw new Error("the disk image holds no " + appName);
      await exec("codesign", ["--verify", "--deep", "--strict", app]);
      const idOf = async (b) => (await exec("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", path.join(b, "Contents", "Info.plist")])).stdout.trim();
      const [newId, oldId] = [await idOf(app), await idOf(bundle)];
      if (!newId || newId !== oldId) throw new Error("the new app is not this app (" + (newId || "no id") + ")");
      const got = parseRelease(JSON.parse(fs.readFileSync(path.join(app, "Contents", "Resources", "app", "build.json"), "utf8")));
      if (!got || got.version !== want.version) throw new Error("the new app's version is not " + want.version);
      const keepOld = !!(opts && opts.keepOld === true);
      stepTo("install");
      swap(app, bundle, (from, to) => require("child_process").execFileSync("ditto", [from, to], { timeout: TOOL_MS }), log, undefined, { keepOld });
      // Asked for from a linked Mac: the old app stays beside the new one, and this note lets the next start (or the
      // comeback shell) tell which one came up.
      if (keepOld && opts.comebackFile) writeComeback(opts.comebackFile, { from: rel.version, to: want.version, at: Date.now() });
      log(`ok: ${want.version} installed over ${rel.version}`);
    } finally {
      if (attached) await exec("hdiutil", ["detach", "-force", mount]).catch((e) => log("detach failed: " + lastLine(e)));
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  return {
    on,
    start() {
      if (!on || first) return;
      first = timers.setTimeout(() => { check(); every = timers.setInterval(() => check(), everyMs); }, firstMs);
    },
    stop() { timers.clearTimeout(first); timers.clearInterval(every); first = every = null; },
    check,
    view: () => (on ? { state, id: latest ? latest.version : null, error, dismissed: state === "available" && !!latest && dismissed === latest.version,
      ...(state === "working" && step ? { step, ...(step === "download" ? { pct } : {}) } : {}) } : null),
    dismiss(id) { if (latest && typeof id === "string" && id === latest.version) { dismissed = id; onChange(); } },
    // opts (only an update asked for from a linked Mac passes any): { keepOld, comebackFile }.
    fetch(opts = {}) {
      if (!on) return { ok: false, error: "This copy has no update source." };
      if (state === "working") return { ok: true, already: true };
      if ((state !== "available" && state !== "failed") || !latest) return { ok: false, error: "Nothing new to get." };
      set("working");
      run(opts || {}).then(() => set("done"), (e) => { const why = lastLine(e); log("failed: " + why); set("failed", why); });
      return { ok: true };
    },
  };
}

// ---------- coming back on the old version (SPEC "Linked Switchboards" › Update a linked Mac) ----------
// An update asked for from a linked Mac has nobody at that Mac to notice a new app that never starts. Its swap keeps
// the old bundle at <bundle>.old and writes this note: { from, to, at }. The next start settles it.
const COMEBACK_MAX_MS = 24 * 60 * 60 * 1000;
function writeComeback(file, { from, to, at }) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".tmp", JSON.stringify({ from, to, at }), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
    return true;
  } catch { return false; }
}
function readComeback(file) {
  if (!file) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!j || !parseVersion(j.from) || !parseVersion(j.to) || !Number.isFinite(j.at)) return null;
    return { from: String(j.from).replace(/^v/, ""), to: String(j.to).replace(/^v/, ""), at: j.at };
  } catch { return null; }
}
// At start: running `to` → the update took: the old copy and the note go. Running `from` → the new one never
// started and the comeback shell put this one back: the set-aside copy and the note go, and the answer says so.
// Neither version, or a note older than a day: only the note goes. Nothing outside a .app's own two leftovers is removed.
function settleComeback({ file, bundle, version, now = Date.now() }) {
  if (!file || !fs.existsSync(file)) return null;
  const c = readComeback(file);
  const drop = (suffix) => { if (bundle && bundle.endsWith(".app")) { try { fs.rmSync(bundle + suffix, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* the next install clears it */ } } };
  try { fs.rmSync(file, { force: true }); } catch { /* read again next start */ }
  if (!c || now - c.at > COMEBACK_MAX_MS || now < c.at - 60000) return null;
  if (version === c.to) { drop(".old"); return null; }
  if (version === c.from) { drop(".failed"); return { failed: `${c.to} didn't start. Back on ${c.from}.`, to: c.to }; }
  return null;
}

module.exports = { createRelease, parseRelease, pickRelease, newerVersion, parseVersion, defaultFetchJson, defaultDownload, defaultExec, writeComeback, readComeback, settleComeback };

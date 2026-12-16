"use strict";
// Dev snapshot of the run strips (CR_SNAPSHOT_STRIPS=1 with CR_SNAPSHOT; SPEC "Run strips"): the flush tracker and three
// made-up workflow runs (a long one, one that needs the user with a long name, a stale one), then the flush done, on
// the Mac and on the REAL phone page (a phone server on a free port, a stand-in sign-in, read-only calls), light and
// dark. Faked in the page only: main, tmux and git never see it. Each shot is cut to the strips.

const fs = require("fs");
const path = require("path");
const { fakeFlush } = require("./snapshot-flush");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts", "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch", "setSetting"]);
const RUNS = [
  { name: "Weekly report · Dec 15 run", pos: "Step 11 of 23", line: "Transfer owner funds", segs: "d".repeat(10) + "c" + "t".repeat(12), lead: "Lead", stepFor: "12m", total: "1h 48m" },
  { name: "Month-end close · November books, second pass", pos: "Step 3 of 6", line: "Reconcile the bank · 5 of 7 · retry 2", needs: true, what: "Approve the journal", segs: "dsctbt", lead: "Lead", stepFor: "2h 5m", total: "1d 3h", wait: "47m" },
  { name: "Release · 4.2", pos: "", line: "No update in 3 days", stale: true, segs: "dct", lead: "Lead" },
];
// Runs inside the page: the made-up runs stay through every later push.
const FAKE_RUNS = `{ if (typeof workflowsTake === "function") { workflowsTake = () => {}; wfRows = ${JSON.stringify(RUNS)}; wfDraw(); } }`;
// The strips' rectangle (the flush box through the workflows' box), with a margin.
const RECT = (ids) => `(() => { const r = ${JSON.stringify(ids)}.map((i) => document.getElementById(i)).filter((e) => e && !e.hidden).map((e) => e.getBoundingClientRect()).filter((b) => b.height);
  if (!r.length) return null; const t = Math.min(...r.map((b) => b.top)), b = Math.max(...r.map((b) => b.bottom));
  return { x: 0, y: Math.max(0, Math.round(t - 16)), width: Math.min(innerWidth, ${ids[0] === "flush" ? 340 : 390}), height: Math.round(b - t + 32) }; })()`;

async function runStripsSteps({ win, wait, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const shoot = async (w, ids, name) => {
    w.webContents.invalidate(); await wait(500);
    const rect = await w.webContents.executeJavaScript(RECT(ids));
    fs.writeFileSync(path.join(dir, name), (await w.webContents.capturePage(rect || undefined)).toPNG());
  };
  const door = async (w, ids, tag) => {
    const js = (code) => w.webContents.executeJavaScript(code + "; true");
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode;
      try {
        await js(`(${fakeFlush})("waiting"); ${FAKE_RUNS}`); await wait(1200); await shoot(w, ids, `strips-${tag}-${mode}.png`);
        await js(`(${fakeFlush})("done")`); await wait(1900); await shoot(w, ids, `strips-${tag}-done-${mode}.png`);
        await js(`(${fakeFlush})(null)`); await wait(300);
      } catch (e) { errors.push(`strips ${tag}: ` + e.message); }
    }
  };
  await win.webContents.executeJavaScript(`document.documentElement.style.background = "var(--side)"; true`); // capturePage can't see vibrancy
  await door(win, ["flush", "wf"], "mac");

  const { createPhoneServer } = require("./phone/server");
  const real = global.__crSnapshotApi || {};
  const api = new Proxy({}, { get: (_, name) => {
    if (name === "phoneUpdateStatus") return () => ({ run: "snap", page: "snap" });
    if (READS.has(name) && typeof real[name] === "function") return real[name];
    if (QUIET.has(name)) return () => undefined;
    return () => ({ ok: false, error: "Not in the snapshot." });
  } });
  let origin = "";
  const auth = { session: () => ({}), touch() {}, onSignOut() {}, get origin() { return origin; } };
  const srv = createPhoneServer({ api, auth, port: 0, log: () => {} });
  const a = await srv.listen(); origin = `http://127.0.0.1:${a.port}`;
  const pw = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { contextIsolation: true, sandbox: true } });
  pw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  pw.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === 3) errors.push("phone: " + String(e.message).slice(0, 300)); });
  try {
    const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); });
    pw.loadURL(origin + "/").catch(() => {}); await done; await wait(3500);
    await door(pw, ["pflush", "wf"], "phone");
  } catch (e) { errors.push("strips phone: " + e.message); }
  pw.destroy(); srv.close();
}

module.exports = { runStripsSteps };

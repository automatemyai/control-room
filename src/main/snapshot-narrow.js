"use strict";
// Dev snapshot of chat widgets in narrow panes (CR_SNAPSHOT_NARROW=1 with CR_SNAPSHOT and three lanes in CR_SNAPSHOT_OPEN):
// the three panes forced to 300, 420 and 700 px side by side (a three-split Mac), each with the same fakes: long shell
// blocks with Run / Run all / Copy, email draft cards (the desk add-on's fakes, when it is there), held bubbles with their ×, a dropped
// compact's note, the Run card (open, folded, a Run all), each block's newest-run chip (its list, a card reopened from it) and a
// permission card. Light and dark, then one pane at phone width
// with the phone's class (an approximation). Renderer state only: flushHeld is stubbed, nothing is clicked that sends.
// narrow-check.json lists, per shot, any log that scrolls sideways and any button outside its pane.

const fs = require("fs");
const path = require("path");
// The email-draft fakes belong to a private add-on: a copy without it skips the two email shots.
let fakeDrafts = function () {}, FAKE_IDS = null;
try { ({ fakeDrafts, FAKE_IDS } = require("../addons/desk/snapshot-email")); } catch { /* no desk add-on in this copy */ }

const WIDTHS = [300, 420, 700];

async function runNarrowSteps({ win, wait, errors, dir, keys }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  const checks = {};
  const shotStage = async (name) => {
    try {
      const r = await js(`(() => { const b = document.querySelector(".stage").getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) }; })()`);
      await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch { a.cancel(); } }); true`); // a hidden window never ticks them
      win.webContents.invalidate(); await wait(700); win.webContents.invalidate(); await wait(400);
      fs.writeFileSync(path.join(dir, name + ".png"), (await win.webContents.capturePage(r)).toPNG());
      await require("./snapshot-audit").record(win.webContents, dir, name + ".png");
      checks[name] = await js(`(${measure})()`);
    } catch (e) { errors.push(name + ": " + e.message); }
  };
  const K = JSON.stringify(keys);
  try {
    win.setSize(1720, 900); await wait(400);
    await js(`flushHeld = async function () {}; document.documentElement.style.setProperty("--rail-w", "220px");
      { const st = document.createElement("style"); st.id = "snap-narrow"; st.textContent = ${K}.map((k, i) => '[data-pane="' + k + '"] { flex: 0 0 ' + [${WIDTHS}][i] + 'px !important; }').join("\\n"); document.head.appendChild(st); }
      for (const k of ${K}) { (${fakeDrafts})(k); (${fakeChat})(k); } true`);
    await wait(1500);
    checks.window = win.getSize();
  } catch (e) { errors.push("narrow fake: " + e.message); return; }
  const at = (sel) => `for (const k of ${K}) { const l = document.querySelector('[data-log="' + k + '"]'); const el = l && l.querySelector(${JSON.stringify(sel)}); if (el) el.scrollIntoView({ block: "start" }); } true`;
  const each = (fn) => `for (const k of ${K}) { (${fn})(k); } true`;
  const parts = async (mode, prefix = "narrow") => {
    await js(at(".turn.claude:has(.cb-all)")); await wait(300); await shotStage(`${prefix}-code-${mode}`);
    await js(at(".turn.claude:has(.cv)") + `; for (const k of ${K}) { const l = document.querySelector('[data-log="' + k + '"]'); const b = l && l.querySelector(".cv-copy"); if (b) flashCopied(b);
      if (k === ${K}[2]) { const c = l && l.querySelector(".turn.claude:has(.cv) p code"); if (c) { copiedTip(c); const t = document.querySelector(".ci-tip"); if (t) document.body.appendChild(t.cloneNode(true)); } } } true`); await wait(300); // the tip's clone outlives its timer
    await shotStage(`${prefix}-values-${mode}`);
    await js(each(fakeBlockRuns) + ";" + at(".turn.claude:has(.cb-all)")); await wait(400); await shotStage(`${prefix}-ran-lines-${mode}`);
    await js(`for (const k of ${K}) { document.querySelectorAll('[data-log="' + k + '"] [data-cbr-det]').forEach((b) => b.click()); } true`); await wait(400);
    await shotStage(`${prefix}-ran-details-${mode}`);
    await js(each(fakeAsking) + ";" + at(".cb-run.asking")); await wait(400); await shotStage(`${prefix}-ran-asking-${mode}`);
    await js(each((k) => { /* global ui, syncRunLines */ Object.assign(ui(k), { runs: [], outs: {}, open: {}, other: {} }); syncRunLines(k); })); await wait(200);
    if (FAKE_IDS) {
      await js(at(`[data-ed="${FAKE_IDS.draft}"]`)); await wait(300); await shotStage(`${prefix}-email-${mode}`);
      await js(at(`[data-ed="${FAKE_IDS.atts}"]`)); await wait(300); await shotStage(`${prefix}-email-atts-${mode}`);
    }
    await js(each(fakeAskCard)); await wait(500); await shotStage(`${prefix}-ask-${mode}`);
    await js(each(clearAsk)); await wait(300);
  };
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode; await wait(500);
    await js(`document.documentElement.style.background = "var(--bg)"; true`);
    await parts(mode);
  }
  try {
    nativeTheme.themeSource = "light";
    const one = JSON.stringify(keys[0]);
    await js(`document.getElementById("snap-narrow").remove(); for (const k of ${K}.slice(1)) closeSplit(k); true`); await wait(900);
    win.setMinimumSize(320, 400); win.setSize(390, 844); await wait(400);
    await js(`document.documentElement.classList.add("phone"); document.body.classList.add("phone");
      document.querySelector(".rail").style.display = "none"; document.querySelector(".app").style.gridTemplateColumns = "minmax(0,1fr)"; openHere(${one}); true`);
    await wait(900);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode; await wait(500);
      await parts(mode, "phone");
    }
  } catch (e) { errors.push("narrow phone: " + e.message); }
  fs.writeFileSync(path.join(dir, "narrow-check.json"), JSON.stringify(checks, null, 1));
}

// Runs inside the renderer (stringified): sideways scroll in a log, and buttons whose box leaves their pane.
function measure() {
  return [...document.querySelectorAll(".pane")].map((p) => {
    const pr = p.getBoundingClientRect(), log = p.querySelector(".log");
    const out = [...p.querySelectorAll("button")].filter((b) => {
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height || b.closest(".pane-head")) return false;
      const sc = b.closest(".log, .ask");
      const box = sc ? sc.getBoundingClientRect() : pr;
      if (r.bottom < box.top || r.top > box.bottom) return false; // scrolled out of view vertically: fine
      return r.left < pr.left - 1 || r.right > pr.right + 1;
    }).map((b) => (b.textContent.trim() || b.className).slice(0, 30));
    const lr = log && log.getBoundingClientRect();
    // What sticks out past the log's right edge (pseudo-elements count as their element), when it scrolls sideways.
    const clipped = (el) => { for (let x = el.parentElement; x && x !== log; x = x.parentElement) if (getComputedStyle(x).overflowX !== "visible") return true; return false; };
    const wide = log && log.scrollWidth > log.clientWidth + 1 ? [...log.querySelectorAll("*")].filter((el) => {
      if (clipped(el)) return false;
      const r = el.getBoundingClientRect(), a = getComputedStyle(el, "::after");
      return r.right > lr.right + 1 || (a.content !== "none" && a.position === "absolute" && r.right - parseFloat(a.right || "0") > lr.right + 1);
    }).map((el) => (el.getAttribute("class") || el.tagName) + "@" + Math.round(el.getBoundingClientRect().right)).slice(0, 8) : [];
    return { pane: p.dataset.pane, w: Math.round(pr.width), logSideways: log ? getComputedStyle(log).overflowX !== "hidden" && log.scrollWidth > log.clientWidth + 1 : null, out, wide };
  });
}

// Runs inside the renderer (stringified): a reply with the long command from his 3:28 PM screenshot, a Run all pair,
// SQL (Copy only); then a held message and a held compact (flushHeld is stubbed), and a dropped compact's note.
function fakeChat(k) {
  /* global items, held, renderLog, say, COMPACT_NOTE */
  const long = 'cd "/Users/jane/Developer/Work/Acme Maintenance V2/web" && node --env-file=.env.local scripts/query.mjs "select id, status, scheduled_date from jobs where property_id = \'8c1f\' order by scheduled_date desc limit 20"';
  const t = "Run this one in your terminal, my safety check refused it:\n\n```bash\n" + long + "\n```\n\n" +
    "Then these two, in order:\n\n```bash\ngit -C \"/Users/jane/Developer/Work/Acme Maintenance V2\" log --oneline -20 -- web/src/app/t/actions.ts\n```\n\n```bash\nnpx tsc --noEmit -p \"/Users/jane/Developer/Work/Acme Maintenance V2/web/tsconfig.json\"\n```\n\n" +
    "The query itself:\n\n```sql\nselect id, status, scheduled_date from jobs where property_id = '8c1f' order by scheduled_date desc limit 20;\n```";
  const now = Date.now();
  (items[k] ||= []).push({ kind: "assistant", text: t, id: "snap-nc-" + k, ts: now - 30000 });
  // Values to copy: a lone inline code paragraph, list items (one value, one mixed), a long unbroken key, inline code.
  const vals = "Share the folder with this address as a Viewer:\n\n`acme-website@acme-maintenance-123456.iam.gserviceaccount.com`\n\n" +
    "Then paste these into `Settings → Keys`:\n\n- `AF_CLIENT_ID`\n- the token: `4f9c2e7a1b8d3f6e0a5c9b2d7e4f1a8c3b6d9e2f5a8c1b4d7e0f3a6c9b2e5d8f1a4c7`\n- `4f9c2e7a1b8d3f6e0a5c9b2d7e4f1a8c3b6d9e2f5a8c1b4d7e0f3a6c9b2e5d8f1a4c7`";
  items[k].push({ kind: "assistant", text: vals, id: "snap-cv-" + k, ts: now - 20000 });
  held[k] = [
    { text: "Also check the vendor sync for 4471 Sandhurst Cove before the morning run", after: 0, whenFree: true },
    { text: "/compact", after: now, note: COMPACT_NOTE },
  ];
  renderLog(k, { forceBottom: true });
  const turn = document.querySelector(`[data-log="${CSS.escape(k)}"] [data-bid*="snap-nc"]`) || [...document.querySelectorAll(`[data-log="${CSS.escape(k)}"] .turn.claude`)].find((el) => el.textContent.includes("my safety check refused"));
  if (turn) turn.classList.add("snap-code");
  say(k, "Didn't compact: C Mail isn't ready. Mid-import of 40 Ledgerly rows; 2 minutes.");
}

// Runs inside the renderer (stringified): the fake reply's three shell blocks ran from the app: the long one three
// times (newest Done), the first of the pair Running, the second Failed. Their lines, then Details, then the running
// one asking (fakeAsking).
function fakeBlockRuns(k) {
  /* global ui, syncRunLines, CRShell, refreshRuns:writable */
  refreshRuns = async function () {}; // the 5 s re-read would swap these fakes for the lane's real runs
  const cbs = [...document.querySelectorAll(`[data-log="${CSS.escape(k)}"] .turn.claude:has(.cb-all) .cb`)].filter((cb) => cb.querySelector("[data-cb-run]"));
  const cmds = cbs.map((cb) => CRShell.commandFromBlock(cb.querySelector(":scope > pre").textContent));
  const ts = Number(cbs[0]?.closest("[data-ts]")?.dataset.ts) || 0, now = Math.max(Date.now(), ts + 100 * 60000); // every run after its message
  const base = { key: k, lane: k, cwd: "/Users/jane/Developer/Work/Acme Maintenance V2", window: false };
  const ran = (id, i, ago, exit, note) => ({ ...base, id, command: cmds[i], head: cmds[i], startedAt: now - ago * 60000, endedAt: now - ago * 60000 + 42000, status: "done", exit, note });
  const runs = [
    ran("snapran1", 0, 8, 0, { phase: "sent", sentAt: now }),
    ran("snapran2", 0, 40, 1, { phase: "sent", sentAt: now }),
    ran("snapran3", 0, 95, 0, { phase: "sent", sentAt: now }),
    { ...base, id: "snapran4", command: cmds[1], head: cmds[1], startedAt: now - 60000, status: "running", exit: null, window: true },
    ran("snapran5", 2, 20, 2, { phase: "dropped", why: "its window closed" }),
  ];
  const out = "Checked /Users/jane/Developer/Work/Acme Maintenance V2/web/src/app/t/actions.ts\n".repeat(12);
  Object.assign(ui(k), { runs, outs: Object.fromEntries(runs.map((r) => [r.id, { ...r, text: out }])), seen: {}, open: {}, pick: {}, other: {}, msg: {},
    busy: Object.fromEntries(runs.map((r) => [r.id, true])) }); // busy: no poll replaces the fakes
  syncRunLines(k);
}
function fakeAsking(k) {
  /* global ui, syncRunLines */
  const u = ui(k), r = u.runs.find((x) => x.status === "running");
  if (!r) return;
  r.waiting = true; u.open = {};
  u.outs[r.id] = { ...r, text: "Found 12 files that would be replaced in web/src/app/t\nOverwrite the 12 files and continue? [y/N]" };
  syncRunLines(k);
}
function fakeAskCard(k) {
  /* global takeState:writable, agents, refreshPanes */
  const P = { kind: "permission", fp: "pn", answerable: true, title: "Bash command",
    body: ['cd "/Users/jane/Developer/Work/Acme Maintenance V2/web" && npm run build -- --no-lint --experimental-build-mode=compile', "Build the web app"],
    prompt: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "Yes, and don't ask again for npm run build commands in /Users/jane/Developer/Work/Acme Maintenance V2" }, { n: 3, label: "No" }] };
  const fake = { status: "needs", needsKind: "permission", running: true, dialog: P };
  if (!takeState.snapNarrow) { const orig = takeState; takeState = (s) => { orig(s); for (const x of Object.keys(window.snapAsk || {})) agents[x] = { ...agents[x], ...window.snapAsk[x] }; }; takeState.snapNarrow = true; }
  (window.snapAsk ||= {})[k] = fake;
  agents[k] = { ...agents[k], ...fake };
  refreshPanes();
}
function clearAsk(k) {
  /* global agents, refreshPanes */
  if (window.snapAsk) delete window.snapAsk[k];
  agents[k] = { ...agents[k], status: "read", needsKind: null, dialog: null };
  refreshPanes();
}

module.exports = { runNarrowSteps };

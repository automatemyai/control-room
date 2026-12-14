"use strict";
// Dev snapshot of what an agent does on its own (CR_SNAPSHOT_OWN=1 with CR_SNAPSHOT and CR_SNAPSHOT_OPEN=<lane>): made-up
// transcript items in that lane's chat (page only, nothing on disk): a short notification and a long one, a code review of
// seven findings (every severity and tag, one row open), a review with none, one cut at its cap, a proposed plan of about
// 6,000 characters (shut, then open), a published page beside a reply's words and one alone. Light and dark, then phone
// width. Nothing is clicked that opens a link or copies.

function runOwnSteps({ win, wait, shot, errors, dir, k }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  // The lane's real chat goes on arriving under the made-up items: the log is unpinned so the view stays where it is put.
  const at = (id) => `pinned[${JSON.stringify(k)}] = false; (() => { const e = document.querySelector('[data-own="${id}"]'), log = document.querySelector("[data-log]"); if (e && log) log.scrollTop += e.getBoundingClientRect().top - log.getBoundingClientRect().top - 16; })(); true`;
  const tagBlocks = `(() => { shownBlocks[${JSON.stringify(k)}] = 999; pinned[${JSON.stringify(k)}] = false; renderLog(${JSON.stringify(k)}, { quiet: true }); // every block drawn, not the last page
    const log = document.querySelector("[data-log]"); if (!log) return;
    const mark = (sel, id) => { const e = [...log.querySelectorAll(sel)]; return (n) => e[n] && e[n].setAttribute("data-own", id + n); };
    const n = mark(".ow-notice", "notice"), f = mark(".ow-find", "find"), p = mark(".ow-page", "page");
    [0, 1].forEach(n); [0, 1, 2].forEach(f); [0, 1].forEach(p);
    [...log.querySelectorAll(".note")].filter((e) => /^Plan /.test(e.textContent.trim())).forEach((e, i) => e.setAttribute("data-own", "plan" + i)); })(); true`;
  const views = async (tag, mode) => {
    const go = async (id, name) => {
      await js(tagBlocks); await js(at(id)); win.webContents.invalidate(); await wait(500);
      await shot(`own-${name}${tag}-${mode}.png`);
    };
    await go("notice0", "notice");
    await go("find0", "findings");
    await go("find1", "findings-none");
    await go("plan0", "plan");
    await go("page0", "pages");
  };
  return (async () => {
    try { await js("flushHeld = async function () {}; true"); } catch (e) { errors.push("stub: " + e.message); return; }
    try { await js(`(${fakeOwn})(${JSON.stringify(k)}); true`); } catch (e) { errors.push("own fake: " + e.message); return; }
    await wait(1500);
    try {
      const check = await js(`(() => { const log = document.querySelector("[data-log]"), mine = (items[${JSON.stringify(k)}] || []).filter((x) => String(x.id || "").startsWith("snap-ow-")).length;
        return { items: mine, notices: log.querySelectorAll(".ow-notice").length, reviews: log.querySelectorAll(".ow-find").length, rows: log.querySelectorAll(".ow-row").length,
          pages: log.querySelectorAll(".ow-page").length, plans: [...log.querySelectorAll(".note")].filter((e) => /^Plan /.test(e.textContent.trim())).length,
          noRawUrl: !log.textContent.includes("claude.ai/artifact/") }; })()`);
      require("fs").writeFileSync(require("path").join(dir, "own-check.json"), JSON.stringify(check, null, 1));
    } catch (e) { errors.push("own check: " + e.message); }
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode; await wait(500);
      try { await js(`document.documentElement.style.background = "var(--bg)"; true`); await views("", mode); } catch (e) { errors.push("own " + mode + ": " + e.message); }
    }
    try {
      nativeTheme.themeSource = "light";
      win.setMinimumSize(320, 400); win.setSize(390, 844); await wait(400);
      await js(`window.CR_PHONE = true; document.documentElement.classList.add("phone"); document.body.classList.add("phone");
        document.querySelector(".rail").style.display = "none"; document.querySelector(".app").style.gridTemplateColumns = "minmax(0,1fr)"; renderLog(${JSON.stringify(k)}, { forceBottom: true }); true`);
      win.webContents.invalidate(); await wait(1200);
      for (const mode of ["light", "dark"]) { nativeTheme.themeSource = mode; await wait(500); await views("-phone", mode); }
    } catch (e) { errors.push("own phone: " + e.message); }
  })();
}

// Runs inside the renderer (stringified).
function fakeOwn(k) {
  /* global items:writable, renderLog, expanded */
  const now = Date.now(); let n = 0;
  const it = (o) => ({ ...o, id: "snap-ow-" + (++n), ts: now - (200 - n) * 30000 });
  const tool = (name, summary) => { const toolId = "snap-ow-t" + (++n); return { toolId, rows: (mid, res = {}) => [it({ kind: "tool", name, summary, toolId }), ...(mid ? [it({ ...mid, toolId })] : []), { kind: "result", toolId, ...res }] }; };
  const F = (file, line, title, text, why, extra = {}) => ({ file, line, title, text, why, severity: "", outcome: "", verdict: "", category: "", ...extra });
  const list = [
    F("src/lib/billing/proration.js", 88, "Proration divides by a zero-day month span", "When a lease starts and ends on the same day the span is zero days and the daily rate becomes Infinity.", "A lease dated Mar 3 to Mar 3 → span 0 → rate Infinity → the charge row saves as null and the statement total is short by the whole month.", { severity: "important", verdict: "CONFIRMED", category: "correctness" }),
    F("src/lib/billing/proration.js", 131, "Rounding happens before the split, not after", "Each share is rounded on its own, so three shares of $100.00 add to $99.99.", "Split 100.00 three ways → 33.33 × 3 → the ledger is a cent short and the reconcile flags the batch.", { severity: "important", outcome: "fixed", category: "correctness" }),
    F("src/server/routes/statements/export-with-a-very-long-file-name-for-wrapping.js", 412, "", "The export reads every row of the period into memory before it writes the first line of the file, which was already slow for the largest owners and is unchanged here.", "An owner with 40,000 lines → about 600 MB held → the worker is killed and the download never starts.", { severity: "pre_existing", verdict: "PLAUSIBLE", category: "efficiency" }),
    F("src/lib/dates.js", 20, "Month names are built on every call", "", "", { severity: "nit", outcome: "skipped", category: "simplification" }),
    F("test/proration.test.js", 0, "No test covers a lease that ends mid-month", "The new branch for a mid-month end has no case.", "A later change to the span maths passes the suite while breaking the commonest real lease.", { severity: "nit", outcome: "no_change_needed", category: "test-coverage" }),
    F("src/lib/billing/late-fee.js", 57, "Late fee compares a date to a string", "The due date arrives as text from the form and is compared with < against a Date.", "Due '2026-12-01' vs new Date() → always false → no late fee is ever charged.", { verdict: "CONFIRMED" }),
    F("", 0, "The change log entry names the wrong version", "It says 2.4.0; the package is 2.5.0.", "", {}),
  ];
  const many = Array.from({ length: 4 }, (_, i) => F("src/lib/a" + i + ".js", 10 + i, "A finding kept short, number " + (i + 1), "Its summary.", "How it goes wrong.", { severity: i % 2 ? "nit" : "important" }));
  const plan = "# Move the nightly export to a queue\n\n## Why\nThe export runs in the web worker and is killed on the largest owners.\n\n## Steps\n" +
    Array.from({ length: 28 }, (_, i) => `${i + 1}. **Step ${i + 1}.** Move part ${i + 1} of the export behind the queue, keep the old path until the new one has run clean for a week, and compare both outputs row for row before the switch.`).join("\n") +
    "\n\n## Checks\n- The file for the largest owner matches the old one byte for byte.\n- A killed worker resumes from its last page.\n\n```js\nawait queue.add('export', { owner, period });\n```\n";
  const U1 = "https://claude.ai/artifact/snapOwnPage01", U2 = "https://claude.ai/artifact/snapOwnPage02", U3 = "https://claude.ai/artifact/snapOwnPage03";
  const mine = [];
  mine.push(
    it({ kind: "user", text: "Review the proration change, plan the export move, and tell me when the build is done." }),
    ...tool("PushNotification", "Build is done").rows({ kind: "notice", text: "Build is done: 412 tests pass." }),
    it({ kind: "assistant", text: "The build finished clean." }),
    ...tool("PushNotification", "The import").rows({ kind: "notice", text: "The import stopped on row 1,204 of 3,870: the owner's tax form is missing for 88 Belvedere, so nothing after it was written. I kept the first 1,203 rows and left the rest untouched. It needs the form, or your word to skip that owner, before I can carry on with the other 2,666." }),
    ...tool("ReportFindings", "7 findings").rows({ kind: "findings", level: "high", list, more: 0 }),
    it({ kind: "assistant", text: "Two of the seven matter before this ships; the first is the zero-day span." }),
    ...tool("ReportFindings", "0 findings").rows({ kind: "findings", level: "medium", list: [], more: 0 }),
    ...tool("ReportFindings", "36 findings").rows({ kind: "findings", level: "", list: many, more: 32 }),
    it({ kind: "user", text: "Now plan the export move." }),
    ...tool("ExitPlanMode", "").rows({ kind: "plan", text: plan }),
    ...tool("ExitPlanMode", "").rows({ kind: "plan", text: "1. Rename the flag.\n2. Ship." }, { error: true }),
    it({ kind: "user", text: "Make me a mockup of the turn board." }),
    ...tool("Artifact", "publish: Turn board mockup").rows(null, { page: { url: U1, title: "Turn board mockup" } }),
    it({ kind: "assistant", text: "The mockup is up, with made-up houses." }),
    ...tool("Artifact", "publish: A").rows(null, { page: { url: U2, title: "Owner statement redesign, second pass with the longer title an agent might give it" } }),
    ...tool("Artifact", "publish: B").rows(null, { page: { url: U3, title: "" } }),
    it({ kind: "assistant", text: "Two more, side by side:" }),
    it({ kind: "user", text: "And one more." }),
    ...tool("Artifact", "publish: Alone").rows(null, { page: { url: "https://claude.ai/artifact/snapOwnPage04", title: "A page no reply carried" } }));
  // The made-up chat alone, whatever the lane's real transcript sends after (a reset, new rows): every read is a copy of it.
  Object.defineProperty(items, k, { configurable: true, get: () => mine.slice(), set() {} });
  const fi = mine.find((x) => x.kind === "findings");
  expanded.add(fi.id + ":f0");
  renderLog(k, { forceBottom: true });
}

module.exports = { runOwnSteps, fakeOwn };

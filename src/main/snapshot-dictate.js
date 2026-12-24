"use strict";
// Dev snapshot of voice dictation's mic (CR_SNAPSHOT_DICTATE=1 with CR_SNAPSHOT and one lane in CR_SNAPSHOT_OPEN):
// the composer with the mic idle, recording and transcribing, in every theme (dark, and light where the theme has it)
// on the Mac, a linked chat's composer (its class and its "On <Mac>" word on this Mac's box), then the REAL phone page in a hidden 390×844 window (a phone server on a free
// port, a stand-in sign-in, read-only calls), aquarium and studio. The states are faked in the page: no microphone is
// ever opened and nothing is transcribed or sent. Each shot is the composer alone; dictate-check.json has, per shot,
// the mic's and Send's boxes and whether they overlap or leave the composer.

const fs = require("fs");
const path = require("path");
const { THEMES } = require("../lib/themes");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch", "setSetting"]);

// Runs inside the page (stringified): the mic on, the open chat's composer drawn again in the asked state.
function fakeMic(k, phase, text, linked) {
  /* global dictTake:writable, dictHas:writable, dictRec:writable, draft, composerHtml */
  dictTake = function () { dictHas = true; }; dictHas = true;
  dictRec = phase === "idle" ? null : { k, phase, t0: Date.now() - 83000, chunks: [] };
  draft(k).text = text || "";
  const c = document.querySelector(".pane .composer") || document.querySelector(".composer");
  if (!c) return "no composer";
  // A linked chat's box (addons/link/renderer.js lkFootInner) is this one with its class and the "On <Mac>" word before the mic.
  c.outerHTML = linked ? composerHtml(k).replace('class="composer"', 'class="composer lk-comp"').replace(/(<button class="mic)/, '<span class="lk-on">On Other Mac</span>$1') : composerHtml(k);
  return document.querySelector(".composer .mic") ? null : "no mic drawn";
}
// Runs inside the page (stringified): where the mic and Send sit.
function measure() {
  const c = document.querySelector(".pane .composer") || document.querySelector(".composer"); if (!c) return null;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const m = box(c.querySelector(".mic")), s = box(c.querySelector(".send")), t = box(c.querySelector("textarea")), o = box(c);
  const hit = (a, b) => !!(a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
  const inside = (a) => !a || (a.x >= o.x && a.y >= o.y && a.x + a.w <= o.x + o.w + 1 && a.y + a.h <= o.y + o.h + 1);
  return { composer: o, mic: m, send: s, draft: t, micOverSend: hit(m, s), micOverDraft: hit(m, t), micInside: inside(m), sendInside: inside(s),
    gapToSend: m && s ? s.x - (m.x + m.w) : null, color: m ? getComputedStyle(c.querySelector(".mic")).color : null };
}

async function shoot(wc, dir, name, wait) {
  await wc.executeJavaScript(`document.getAnimations().forEach((a) => { try { a.finish(); } catch { a.cancel(); } }); true`);
  wc.invalidate(); await wait(500);
  const m = await wc.executeJavaScript(`(${measure})()`);
  const o = m && m.composer, size = await wc.executeJavaScript("({ w: innerWidth, h: innerHeight })");
  const rect = o ? { x: 0, y: Math.max(0, o.y - 40), width: size.w, height: Math.min(size.h - Math.max(0, o.y - 40), o.h + 80) } : undefined;
  fs.writeFileSync(path.join(dir, name + ".png"), (await wc.capturePage(rect)).toPNG());
  return m;
}

const STATES = [["idle", ""], ["idle-draft", "Tell Robin the water heater is fixed, then check the invoice."], ["rec", "Tell Robin"], ["busy", "Tell Robin"]];

async function runDictateSteps({ win, wait, errors, dir, k }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const check = {}, K = JSON.stringify(k);
  const wc = win.webContents;
  const one = async (w, name, phase, text, linked) => {
    try {
      const err = await w.executeJavaScript(`(${fakeMic})(${K}, ${JSON.stringify(phase.replace("-draft", ""))}, ${JSON.stringify(text)}, ${!!linked})`);
      if (err) errors.push(name + ": " + err);
      check[name] = await shoot(w, dir, name, wait);
    } catch (e) { errors.push(name + ": " + e.message); }
  };
  try { await wc.executeJavaScript(`closeMenu(); openHere(${K}); true`); await wait(1200); } catch (e) { errors.push("open: " + e.message); }
  for (const t of THEMES) {
    for (const mode of t.modes) {
      nativeTheme.themeSource = mode;
      try { await wc.executeJavaScript(`Themer.apply(${JSON.stringify(t.id)}); true`); await wait(700); } catch (e) { errors.push(t.id + ": " + e.message); continue; }
      for (const [phase, text] of (t.id === "studio" ? STATES : [["idle", ""], ["rec", "Tell Robin"]])) await one(wc, `mac-${t.id}-${mode}-${phase}`, phase, text);
    }
  }
  nativeTheme.themeSource = "dark";
  try { await wc.executeJavaScript(`Themer.apply("studio"); true`); await wait(500); } catch { /* shot anyway */ }
  await one(wc, "mac-linked-idle", "idle", "", true);
  await one(wc, "mac-linked-rec", "rec", "Tell Robin", true);

  // The phone: the real page; transcribe and send answer "Not in the snapshot."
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
    for (const look of ["aquarium", "studio"]) {
      for (const mode of ["dark", "light"]) {
        nativeTheme.themeSource = mode;
        await pw.webContents.executeJavaScript(`localStorage.setItem("cr.phone.theme", ${JSON.stringify(look)}); Themer.apply(${JSON.stringify(look)}); openHere(${K}); true`); await wait(1200);
        for (const [phase, text] of STATES) await one(pw.webContents, `phone-${look}-${mode}-${phase}`, phase, text);
        await one(pw.webContents, `phone-${look}-${mode}-long`, "idle", "Tell Robin the water heater is fixed, then check the invoice for the house on Main Street and see whether the build went green before the push tonight.");
      }
    }
    await one(pw.webContents, "phone-linked-idle", "idle", "", true);
    await one(pw.webContents, "phone-linked-rec", "rec", "Tell Robin", true);
  } catch (e) { errors.push("dictate phone: " + e.message); }
  pw.destroy(); srv.close();
  fs.writeFileSync(path.join(dir, "dictate-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runDictateSteps };

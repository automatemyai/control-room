// Detached CSS-only holder. It owns Missive's debugging pipe so a Control Room update cannot close Missive.
// This module deliberately exports the complete command gate; tests assert every send crosses it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const MA = require("./lib-aquarium.js");
export const ALLOW = Object.freeze(["Target.setDiscoverTargets", "Target.attachToTarget", "Page.enable", "Page.getFrameTree",
  "DOM.enable", "CSS.enable", "CSS.createStyleSheet", "CSS.setStyleSheetText"]);
const ALLOWED = new Set(ALLOW);
export function command(method, params = {}, sessionId, id = 1) {
  if (!ALLOWED.has(method)) throw new Error("CDP method refused: " + method);
  return sessionId ? { id, method, params, sessionId } : { id, method, params };
}
export function start({ dir, executable = "/Applications/Missive.app/Contents/MacOS/Missive", spawnImpl = spawn } = {}) {
  if (!dir) throw new Error("data directory required");
  const sheetFile = path.join(dir, "missive-aquarium.css"), logFile = path.join(dir, "missive-aquarium.log");
  const log = (s) => { try { fs.appendFileSync(logFile, new Date().toISOString() + " " + s + "\n", { mode: 0o600 }); } catch {} };
  const child = spawnImpl(executable, ["--remote-debugging-pipe"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: true });
  // Control Room reads this to know the tank is open (missive-aquarium.js holderUp); gone when Missive quits.
  const pidFile = path.join(dir, "missive-aquarium.pid");
  try { fs.writeFileSync(pidFile, String(process.pid), { mode: 0o600 }); } catch {}
  const output = child.stdio[3], input = child.stdio[4]; let buf = "", seq = 1, sheet = "", stamp = 0;
  const waits = new Map(), attached = new Map(), targets = new Set();
  function readSheet() { try { const st = fs.statSync(sheetFile); if (st.mtimeMs !== stamp) { const s = fs.readFileSync(sheetFile, "utf8"); if (MA.safeCss(s)) { sheet = s; stamp = st.mtimeMs; return true; } log("sheet refused"); } } catch {} return false; }
  function send(method, params = {}, sessionId) { const msg = command(method, params, sessionId, seq++); output.write(JSON.stringify(msg) + "\0"); return new Promise((resolve) => waits.set(msg.id, resolve)); }
  // One stylesheet per page, its text replaced on each change; after a reload the old id is refused and a new one is made.
  async function apply(sessionId, fresh = false) { readSheet(); if (!sheet) return;
    let styleSheetId = fresh ? null : attached.get(sessionId);
    if (styleSheetId) { const r = await send("CSS.setStyleSheetText", { styleSheetId, text: sheet }, sessionId); if (!r.error) return; }
    const t = await send("Page.getFrameTree", {}, sessionId), frameId = t.result?.frameTree?.frame?.id; if (!frameId) return;
    const c = await send("CSS.createStyleSheet", { frameId }, sessionId); styleSheetId = c.result?.styleSheetId; if (!styleSheetId) return;
    const r = await send("CSS.setStyleSheetText", { styleSheetId, text: sheet }, sessionId); if (!r.error) attached.set(sessionId, styleSheetId); }
  // Once per page: Missive's title changes (its unread count) fire targetInfoChanged again and again.
  async function attach(info) { if (!info || info.type !== "page" || !/^https:\/\/mail\./.test(info.url || "") || targets.has(info.targetId)) return;
    targets.add(info.targetId);
    const a = await send("Target.attachToTarget", { targetId: info.targetId, flatten: true }), s = a.result?.sessionId; if (!s) return;
    await send("Page.enable", {}, s); await send("DOM.enable", {}, s); await send("CSS.enable", {}, s); await apply(s, true); }
  input.on("data", (d) => { buf += d.toString(); let p; while ((p = buf.indexOf("\0")) >= 0) { let m; try { m = JSON.parse(buf.slice(0, p)); } catch { m = null; } buf = buf.slice(p + 1); if (!m) continue;
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } else if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") attach(m.params?.targetInfo).catch((e) => log(e.message));
    else if (m.method === "Page.loadEventFired" && m.sessionId) apply(m.sessionId).catch((e) => log(e.message)); } });
  // Every 100 ms (one statSync unless the file changed): main freezes each animation's delay for this lag (APPLY_LEAD_S).
  const refresh = setInterval(() => { if (readSheet()) for (const s of attached.keys()) apply(s).catch((e) => log(e.message)); }, 100); refresh.unref?.();
  child.on("exit", () => { clearInterval(refresh); try { fs.unlinkSync(pidFile); } catch {} process.exit(0); }); send("Target.setDiscoverTargets", { discover: true }); return child;
}
export function isEntry(argv1, url = import.meta.url) {
  return !!argv1 && path.resolve(argv1) === path.resolve(fileURLToPath(url));
}
if (isEntry(process.argv[1])) start({ dir: process.argv[2] });

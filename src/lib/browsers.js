"use strict";
// Browser live view (SPEC "Browser live view"), the pure half: the registry entries a held login's Chrome writes to
// <browsersDir>/<pid>-<login>.json (the project's live-view.ts, docs/crawler-standard.md § Live view), the DevTools
// port, page targets and what a page may see of them.
// Main's src/main/browsers.js reads the files and the ports; src/main/cdp.js is the only thing that talks to Chrome.
// 🚨 A page sees a host, never a URL with its path or query, and never page text.

const LANE_RE = /^[A-Za-z0-9]{1,3}$/; // a roster letter's shape (lib/agents.js LETTER_RE)
const ROLE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const ROBOT_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,80}$/; // a launchd label's shape; robotPrefix narrows it
const AGENT_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const FILE_RE = /^([1-9][0-9]{0,9})-([A-Za-z0-9][A-Za-z0-9._-]{0,63})\.json$/;
const TARGET_RE = /^[A-Za-z0-9_-]{1,64}$/;

const isPid = (v) => Number.isInteger(v) && v > 0 && v < 2 ** 31;
const isPort = (v) => Number.isInteger(v) && v > 0 && v < 65536;

// The lane key the app knows for a registry `lane` (a roster letter, or a role key such as "integrator"), or null.
function laneKeyOf(lane, keys) {
  if (typeof lane !== "string") return null;
  if (keys.includes(lane)) return lane;
  if (!ROLE_RE.test(lane)) return null;
  return keys.find((k) => k.toLowerCase() === lane.toLowerCase()) || null;
}

// startedAt: ms, or an ISO time (what live-view.ts writes); anything else null.
function timeOf(v) {
  if (Number.isFinite(v)) return v;
  if (typeof v === "string" && v.length <= 40) { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  return null;
}

// One registry file → { id, lane, robot, agent, login, profileDir, pid, startedAt, viewOff } or null when it is not a
// well-formed entry. Exactly one owner: `lane` (a letter), `robot` (a launchd label) or `agent` (any other runner;
// "terminal" is the user's own terminal). viewOff must be a real false to show anything (entries start true; anything else
// reads as off). id is the file name without ".json" ("<pid>-<login>"). robotPrefix: config robots.prefix; when set, a
// `robot` must start with it.
function parseEntry(text, fileName, robotPrefix = "") {
  const m = FILE_RE.exec(String(fileName || ""));
  if (!m) return null;
  let e;
  try { e = JSON.parse(text); } catch { return null; }
  if (!e || typeof e !== "object" || Array.isArray(e)) return null;
  const has = (k) => e[k] !== undefined && e[k] !== null;
  if ([has("lane"), has("robot"), has("agent")].filter(Boolean).length !== 1) return null;
  if (has("lane") && !(typeof e.lane === "string" && LANE_RE.test(e.lane))) return null;
  if (has("robot") && !(typeof e.robot === "string" && ROBOT_RE.test(e.robot) && e.robot.startsWith(robotPrefix))) return null;
  if (has("agent") && !(typeof e.agent === "string" && AGENT_RE.test(e.agent))) return null;
  const pid = isPid(e.pid) ? e.pid : Number(m[1]);
  if (typeof e.profileDir !== "string" || !e.profileDir.startsWith("/") || e.profileDir.length > 1024) return null;
  return {
    id: `${m[1]}-${m[2]}`, lane: has("lane") ? e.lane : null, robot: has("robot") ? e.robot : null, agent: has("agent") ? e.agent : null,
    login: typeof e.login === "string" ? e.login.slice(0, 60) : m[2],
    profileDir: e.profileDir, pid, startedAt: timeOf(e.startedAt),
    viewOff: e.viewOff !== false,
    // A launch that pins its port (assistant-browser.mts, e.g. 9433) writes it here and no DevToolsActivePort.
    port: Number.isInteger(e.port) && e.port >= 1024 && e.port <= 65535 ? e.port : null,
    // Waiting on the user to type (live-view.ts waitingOnHim): the time it started, else null. Never while the view is off.
    waiting: e.viewOff === false ? timeOf(e.waitingSince) : null,
    // A visible window on purpose (keeper/browsers.md): "asked" (the user asked for one) or "site" (a site refuses headless).
    // Either one: no visible-window note. Anything else reads as not said.
    window: e.window === "asked" || e.window === "site" ? e.window : null,
  };
}

// The user's clicks and keys, while a browser waits on the user (SPEC "Browser live view › Waiting on you"). ev from a page:
//   { kind: "click", x, y }, { kind: "move", x, y } and { kind: "wheel", x, y, dy }: x, y a fraction (0..1) of the picture the user sees;
//   { kind: "text", text }: up to 256 characters, no control characters;
//   { kind: "key", key }: one of KEYS.
// meta: the last frame's page size in CSS pixels { w, h }. → [[method, params], ...] for cdp.js input(), or null.
const KEYS = Object.freeze({
  Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 }, Escape: { code: "Escape", vk: 27 }, ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowUp: { code: "ArrowUp", vk: 38 }, ArrowRight: { code: "ArrowRight", vk: 39 }, ArrowDown: { code: "ArrowDown", vk: 40 },
});
const frac = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
function inputEvents(ev, meta) {
  if (!ev || typeof ev !== "object" || Array.isArray(ev)) return null;
  if (ev.kind === "click" || ev.kind === "wheel" || ev.kind === "move") {
    if (!meta || !(meta.w > 0) || !(meta.h > 0) || !frac(ev.x) || !frac(ev.y)) return null;
    const x = Math.round(ev.x * meta.w), y = Math.round(ev.y * meta.h);
    // The user's pointer over the picture (the Mac): a menu or button that only shows on hover opens before the user clicks.
    if (ev.kind === "move") return [["Input.dispatchMouseEvent", { type: "mouseMoved", x, y }]];
    if (ev.kind === "wheel") {
      if (typeof ev.dy !== "number" || !Number.isFinite(ev.dy)) return null;
      return [["Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: Math.max(-2000, Math.min(2000, Math.round(ev.dy))) }]];
    }
    return [
      ["Input.dispatchMouseEvent", { type: "mouseMoved", x, y }],
      ["Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }],
      ["Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }],
    ];
  }
  if (ev.kind === "text") {
    if (typeof ev.text !== "string" || !ev.text.length || ev.text.length > 256 || /[\u0000-\u001f\u007f]/.test(ev.text)) return null;
    return [["Input.insertText", { text: ev.text }]];
  }
  if (ev.kind === "key") {
    const k = typeof ev.key === "string" && Object.prototype.hasOwnProperty.call(KEYS, ev.key) ? KEYS[ev.key] : null;
    if (!k) return null;
    const base = { key: ev.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    return [
      ["Input.dispatchKeyEvent", k.text ? { type: "keyDown", ...base, text: k.text, unmodifiedText: k.text } : { type: "rawKeyDown", ...base }],
      ["Input.dispatchKeyEvent", { type: "keyUp", ...base }],
    ];
  }
  return null;
}

// Which chat shows a browser: a lane's letter, or an agent that is one of the app's own (a role key such as
// "Integrator"); null for a robot, "terminal" or any other runner.
function chatKeyOf(entry, keys) {
  if (!entry) return null;
  if (entry.lane) return laneKeyOf(entry.lane, keys);
  if (entry.agent && entry.agent.toLowerCase() !== "terminal") return laneKeyOf(entry.agent, keys);
  return null;
}

// The owner in words, for a browser not shown in a chat: "Your terminal", or the agent's or robot's name as given.
function ownerWords(entry) {
  if (!entry) return "";
  if (entry.agent) return entry.agent.toLowerCase() === "terminal" ? "Your terminal" : entry.agent;
  if (entry.robot) return entry.robot;
  return entry.lane ? `Lane ${entry.lane}` : "";
}

// A frame far taller than the page's window: an agent's full-page screenshot stretches the page for a moment, and the
// screencast catches it (measured 2026-11-13: 1400×6300 on a 1400×1000 page). prev: the last shown frame's size; with
// none yet, only a shape no window has (over three times as tall as wide).
function oddShape(meta, prev) {
  if (!meta || !(meta.w > 0) || !(meta.h > 0)) return false;
  if (prev && prev.h > 0) return meta.h > prev.h * 1.5;
  return meta.h > meta.w * 3;
}

// What to ask the screencast for. Chrome fits the whole page inside maxWidth × maxHeight, so a page far taller than it is
// wide (an agent set its window to 1500×30000) came back 32 px wide in a 640×640 box and the tile stretched it to a blur
// (measured 2026-12-10 on a headless Chrome). Over TALL times as tall as wide, the height is opened up so the width is
// kept, and the width comes down only as far as `pixels` (the picture's whole size) needs. Measured the same day:
// 640×12800 and 894×17880 arrive as asked, 1.2 MB and 2.5 MB of base64.
const TALL = 2;
const tallShape = (w, h) => w > 0 && h > 0 && h > w * TALL;
function castSize(base, meta, pixels) {
  if (!meta || !tallShape(meta.w, meta.h) || !(pixels > 0)) return base;
  const ratio = meta.h / meta.w;
  const w = Math.max(1, Math.min(base.maxWidth, Math.round(meta.w), Math.floor(Math.sqrt(pixels / ratio))));
  return { ...base, maxWidth: w, maxHeight: Math.ceil(w * ratio) };
}

// DevToolsActivePort's first line, or null.
function portFrom(text) {
  const first = String(text || "").split(/\r?\n/)[0].trim();
  if (!/^[0-9]{1,5}$/.test(first)) return null;
  const n = Number(first);
  return isPort(n) ? n : null;
}

// What a page may show for a URL: its host for http(s), a plain word for Chrome's own pages, else "".
function hostOf(url) {
  const s = String(url || "");
  if (/^about:blank/i.test(s)) return "Blank page";
  if (/^chrome:\/\/(newtab|new-tab-page)/i.test(s)) return "New tab";
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname : "";
  } catch { return ""; }
}

// /json/list → the page targets, in Chrome's order (the most recently active first): [{ id, host }]. Chrome's own
// DevTools and extension pages are left out; a malformed id is never used.
function pageTargets(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((t) => t && t.type === "page" && typeof t.id === "string" && TARGET_RE.test(t.id) &&
    !/^(devtools|chrome-extension):/i.test(String(t.url || ""))).map((t) => ({ id: t.id, host: hostOf(t.url) }));
}

const validTarget = (id) => typeof id === "string" && TARGET_RE.test(id);

const ID_RE = /^[1-9][0-9]{0,9}-[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const validId = (id) => typeof id === "string" && ID_RE.test(id);

// The user's ⌘V in the enlarged view (Mac door only; main reads the Mac's clipboard itself, the renderer never sees it):
// the clipboard's text as one "text" event, its ends' line breaks and spaces trimmed (a copied password often carries
// a newline). Empty, longer than 256, or a line break inside → an error in words, never a partial paste.
function pasteEvent(raw) {
  const text = typeof raw === "string" ? raw.replace(/^[\s]+|[\s]+$/g, "") : "";
  if (!text) return { error: "Nothing to paste: the clipboard has no text." };
  if (text.length > 256) return { error: "Too long to paste here (256 characters at most)." };
  if (/[\u0000-\u001f\u007f]/.test(text)) return { error: "Can't paste more than one line here." };
  return { ev: { kind: "text", text } };
}

// Main's read for that ⌘V. Electron 45's clipboard.readText() answers a Promise (older ones a string): passing it on
// unawaited read as "no text" every time (the user's screenshot 3:43 PM CST 2026-11-20). A read that throws is an error in
// words too, and says so rather than blaming the clipboard.
async function pasteFrom(clipboard) {
  let raw = "";
  try { raw = clipboard ? await clipboard.readText() : ""; } catch { return { error: "Couldn't read the clipboard." }; }
  return pasteEvent(raw);
}

module.exports = { parseEntry, inputEvents, oddShape, castSize, tallShape, TALL, pasteEvent, pasteFrom, KEYS, portFrom, hostOf, pageTargets, chatKeyOf, ownerWords, validTarget, validId, FILE_RE, isPort };

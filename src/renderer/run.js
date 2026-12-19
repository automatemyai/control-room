"use strict";
// Run and Copy, part 1: Copy and Run on chat code blocks (md.js adds the buttons), the Run confirm ("Run command?": what
// it does, the command, its folder, Cancel / Run) and the "Send to <lane>" preview (the lane already gets a short note
// by itself: main/runnotes.js). 🚨 Every run needs the user's pointer click (or tap) on Run in the confirm: Enter never
// runs, Space never runs, Esc cancels. Main stores the command at prepare and the click sends only its token. On the
// phone the same tap also asks Face ID for that token (shim.js runStart). Terminal is the run line's Details (runpanel.js).

// ---------- overlay (the confirm and the send preview) ----------

let ovl = null; // { el, onCancel, back, from, embed } — from: the Settings page it was opened from (settings-menu.js smTake)
// embed: opened from a Settings row while Settings shows that page, the dialog is a screen INSIDE Settings (ruled
// 2026-12-10: "all settings should be within the same settings modal"): el sits in the page's place, the header names it
// with a Back to the page, and closing it draws the page again (settings-menu.js smScreen / smScreenEnd).

// Focus (a11y and stray typing): the dialog takes focus as it opens (a caller may then focus one of its controls), Tab
// stays inside it, and closing hands focus back to what had it, so keys never land in the composer behind the dialog.
// One dialog replacing another keeps the first one's place to return to.
function openOverlay(html, onCancel, label) {
  const back = ovl ? ovl.back : document.activeElement;
  const from = ovl ? ovl.from : typeof smTake === "function" ? smTake() : null; // a dialog that replaces another keeps its way back
  closeOverlay(false);
  const inside = from && typeof smScreen === "function" ? smScreen(from, `<div class="run-dlg" role="group" aria-label="${esc(label)}" tabindex="-1">${html}</div>`, label) : null;
  if (inside) { ovl = { el: inside, onCancel, back, from, embed: true }; inside.firstElementChild.focus({ preventScroll: true }); return inside; }
  closeMenu();
  const el = document.createElement("div");
  el.className = "run-wrap";
  el.innerHTML = `<div class="run-dlg" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div>`;
  document.body.appendChild(el);
  ovl = { el, onCancel, back, from };
  el.firstElementChild.focus({ preventScroll: true });
  Motion.play(el.firstElementChild, [{ opacity: 0, transform: "translateY(8px) scale(.98)" }, { opacity: 1, transform: "none" }], { dur: 180 });
  el.addEventListener("mousedown", (e) => { if (e.target === el) cancelOverlay(); });
  return el;
}
// resume: a dialog opened from Settings brings Settings back on its page (false when the close leads somewhere else).
function closeOverlay(restore = true, resume = restore) {
  const o = ovl; if (!o) return;
  if (o.embed) { ovl = null; smScreenEnd(o.el, restore, resume); return; }
  const had = o.el.contains(document.activeElement);
  o.el.remove(); ovl = null;
  if (resume && o.from && typeof smResume === "function") { smResume(o.from); return; }
  if (restore && had && o.back && o.back.isConnected && typeof o.back.focus === "function") o.back.focus({ preventScroll: true });
}
function cancelOverlay() { const o = ovl; closeOverlay(); o?.onCancel?.(); }
// Settings closed, or went to another page, under a screen inside it: the screen ends with it (closeMenu, smGo).
function dropInsideOverlay() { const o = ovl; if (!o || !o.embed) return; ovl = null; o.el.remove(); o.onCancel?.(); }
const OVL_FOCUSABLE = "button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])";

// While a dialog is up: Esc cancels; Enter and Space never press a button (only a typed newline in the
// preview's text box passes); Tab cycles inside the dialog.
document.addEventListener("keydown", (e) => {
  if (!ovl) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancelOverlay(); return; }
  if (ovl.embed && !ovl.el.contains(e.target)) return; // a screen inside Settings: the window's own keys (its search box) stay theirs
  if (e.key === "Tab") {
    if (ovl.embed) return; // a screen inside Settings: Tab moves through the window as on any page
    const dlg = ovl.el.firstElementChild;
    const f = [...dlg.querySelectorAll(OVL_FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (!f.length) { e.preventDefault(); dlg.focus({ preventScroll: true }); return; }
    const i = f.indexOf(document.activeElement);
    if (i < 0 || (e.shiftKey && i === 0) || (!e.shiftKey && i === f.length - 1)) {
      e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus({ preventScroll: true });
    }
    return;
  }
  const inText = e.target.matches?.("textarea");
  if ((e.key === "Enter" && !inText) || (e.key === " " && e.target.matches?.("button"))) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

// ---------- code blocks ----------

// After a copy: a Copy button (code block or value box) swaps its icon for a check and its word for "Copied" for 1.5 s,
// popping in (fade + scale, none under reduced motion: lib/codecopy.js copiedFeedback); its box's border flashes
// the accent color. Copying again while it shows "Copied" copies again without restarting it.
function flashCopied(btn) {
  if (!btn) return;
  const fb = CRCodeCopy.copiedFeedback(Motion.reduced());
  if (btn.classList.contains("lk-copy") || btn.classList.contains("ci-ic")) { // an icon-only Copy: a check, then the icon again
    if (btn.classList.contains("done")) return;
    const icon = btn.innerHTML; if (btn.classList.contains("ci-ic")) btn.innerHTML = CV_CHECK; else btn.textContent = "✓"; btn.classList.add("done");
    setTimeout(() => { btn.innerHTML = icon; btn.classList.remove("done"); }, fb.holdMs);
    return;
  }
  const box = btn.closest?.(".cb, .cv");
  if (box) { box.classList.add("cb-copied"); clearTimeout(box._cpT); box._cpT = setTimeout(() => box.classList.remove("cb-copied"), fb.flashMs); }
  const lbl = btn.querySelector(".cv-lbl"), icon = btn.querySelector("svg");
  if (lbl) {
    if (btn.classList.contains("done")) return;
    const was = icon ? icon.outerHTML : "";
    if (icon) icon.outerHTML = CV_CHECK;
    lbl.textContent = "Copied"; btn.classList.add("done");
    if (fb.pop) Motion.play(btn, fb.pop.frames, { dur: fb.pop.dur });
    setTimeout(() => { const c = btn.querySelector("svg"); if (c && was) c.outerHTML = was; lbl.textContent = "Copy"; btn.classList.remove("done"); }, fb.holdMs);
    return;
  }
  btn.textContent = "Copied ✓"; btn.classList.add("done");
  setTimeout(() => { btn.textContent = btn.dataset.label || "Copy"; btn.classList.remove("done"); }, fb.holdMs);
}

async function copyText(text, btn) {
  const r = await window.cr.copy(text);
  if (r.ok) flashCopied(btn);
}

// A click or tap on a code block's body copies the whole block, like its Copy button, unless it was a selection, a
// double click, a drag-scroll or a long press (lib/codecopy.js bodyClickCopies). Where the pointer went down, per block.
let cbDown = null; // { pre, x, y, t, sl, type }
document.addEventListener("pointerdown", (e) => {
  const pre = e.target.closest?.(".md .cb > pre");
  cbDown = pre ? { pre, x: e.clientX, y: e.clientY, t: performance.now(), sl: pre.scrollLeft, type: e.pointerType } : null;
}, { capture: true, passive: true });

function codeBodyClick(e) {
  const pre = e.target.closest?.(".md .cb > pre");
  if (!pre) return false;
  const d = cbDown && cbDown.pre === pre ? cbDown : null;
  cbDown = null;
  const ok = CRCodeCopy.bodyClickCopies({
    button: e.button, detail: e.detail, selection: window.getSelection ? String(window.getSelection()) : "",
    pointer: d ? d.type : "mouse",
    moved: d ? Math.max(Math.abs(e.clientX - d.x), Math.abs(e.clientY - d.y)) : 0,
    scrolled: d ? pre.scrollLeft !== d.sl : false, heldMs: d ? performance.now() - d.t : 0,
  });
  if (ok) copyText(pre.textContent, pre.closest(".cb").querySelector(":scope > .cb-head [data-cb-copy]"));
  return true;
}

// Inline code in a chat message copies on a plain click (SPEC "Values to copy"): never when the click ends a drag that
// selected text, a double click (word select), or code inside a link. A small "Copied" tip shows above it.
function inlineCodeClick(e) {
  const code = e.target.closest?.(".md code");
  if (!code || code.closest("pre, a, .cv") || e.detail > 1 || e.button !== 0) return false;
  const sel = window.getSelection?.();
  if (sel && !sel.isCollapsed && String(sel).trim()) return false;
  window.cr.copy(code.textContent).then((r) => { if (r && r.ok) { const ic = code.querySelector(":scope > .ci-ic"); if (ic) flashCopied(ic); else copiedTip(code); } }, () => {});
  return true;
}

function copiedTip(el) {
  document.querySelectorAll(".ci-tip").forEach((t) => t.remove());
  const r = el.getBoundingClientRect(), tip = document.createElement("div");
  tip.className = "ci-tip"; tip.textContent = "Copied"; tip.setAttribute("role", "status");
  document.body.appendChild(tip);
  const w = tip.offsetWidth, x = Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2));
  tip.style.left = x + "px"; tip.style.top = Math.max(4, r.top - tip.offsetHeight - 4) + "px";
  setTimeout(() => tip.remove(), 1200);
}

document.addEventListener("click", (e) => {
  const lk = e.target.closest?.("[data-lk-copy]");
  if (lk) { const a = lk.previousElementSibling; if (a && a.tagName === "A") copyText(a.getAttribute("href"), lk); return; }
  const cv = e.target.closest?.("[data-cv-copy]");
  if (cv) { const v = cv.closest(".cv")?.querySelector(".cv-val"); if (v) copyText(v.textContent, cv); return; }
  if (inlineCodeClick(e)) return;
  if (codeBodyClick(e)) return;
  const copy = e.target.closest?.("[data-cb-copy]"), run = e.target.closest?.("[data-cb-run]"), all = e.target.closest?.("[data-cb-all]");
  if (all) {
    // Run all: the blocks as rendered in this reply, by their index among its code blocks (md.js).
    const pres = [...(all.closest(".md")?.querySelectorAll(".cb > pre") || [])], k = all.closest("[data-pane]")?.dataset.pane;
    const blocks = all.dataset.cbAll.split(",").map((i) => pres[Number(i)]).filter(Boolean).map((p) => p.textContent);
    if (k && blocks.length >= 2) askRunAll(k, blocks);
    return;
  }
  if (!copy && !run) return;
  const pre = (copy || run).closest(".cb")?.querySelector("pre");
  if (!pre) return;
  if (copy) { copyText(pre.textContent, copy); return; }
  const k = run.closest("[data-pane]")?.dataset.pane;
  if (k) askRun(k, CRShell.commandFromBlock(pre.textContent), pre.textContent);
});

// ---------- the Run confirm ----------

// Run's calls for this chat: This Mac's own, or, for a linked Mac's chat, the same calls over the link (SPEC "Run
// over the link": the command runs on the Mac that owns the agent, after Touch ID here or Face ID on the phone).
const runLinked = (k) => typeof isLinked === "function" && isLinked(k);
const runDoor = (k) => (runLinked(k) ? {
  prepare: (text) => window.cr.linkRunPrepare(k, text), start: (token) => window.cr.linkRunStart(token), cancel: (token) => window.cr.linkRunCancel(token),
  runs: () => window.cr.linkRuns(k), output: (id) => window.cr.linkRunOutput(k, id), stop: (id) => window.cr.linkRunStop(k, id),
  reply: (id, text, secret) => window.cr.linkRunReply(k, id, text, secret),
} : {
  prepare: (text) => window.cr.runPrepare(k, text), start: (token) => window.cr.runStart(token), cancel: (token) => window.cr.runCancel(token),
  runs: () => window.cr.runs(k), output: (id) => window.cr.runOutput(id), stop: (id) => window.cr.runStop(id),
  reply: (id, text, secret) => window.cr.runReply(id, text, secret),
});
// Why a Run could not be offered: under the chat's text box, or (a linked chat with no box: view only) in a small dialog.
function runRefused(k, error) {
  if (!runLinked(k)) { say(k, error); return; }
  if (typeof lkBoxOf === "function" && lkBoxOf(k, "ta")) { say(k, error); return; }
  const el = openOverlay(`<div class="run-title run-ask">Can't run this here</div><div class="run-msg" role="alert">${esc(error)}</div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Close</button></div>`, null, "Run command");
  el.onclick = (e) => { if (e.target.closest("[data-run-cancel]")) cancelOverlay(); };
}

// block: the code block's raw text, to find its turn (lib/turns.js) for the refused-step banner.
async function askRun(k, text, block) {
  const r = await Promise.resolve(runDoor(k).prepare(text)).catch(() => null) || { ok: false, error: "Could not ask. Press Run again." };
  if (!r.ok) { runRefused(k, r.error); return; }
  showRunConfirm(k, { ...r, refused: CRTurns.refusalInTurn(items[k], block || text) });
}

// Run all: one confirm for the group; the commands run in order in one window and stop at the first failure.
async function askRunAll(k, blocks) {
  const r = await Promise.resolve(runDoor(k).prepare(blocks.map((b) => CRShell.commandFromBlock(b)))).catch(() => null) || { ok: false, error: "Could not ask. Press Run again." };
  if (!r.ok) { runRefused(k, r.error); return; }
  showRunConfirm(k, { ...r, refused: CRTurns.refusalInTurn(items[k], blocks[0]) });
}

function runConfirmHtml(p) {
  const risky = p.risks.length > 0, steps = p.steps && p.steps.length >= 2 ? p.steps : null;
  const blanks = p.blanks && p.blanks.length ? p.blanks : null, spaced = p.spaced && p.spaced.length ? p.spaced : null;
  if (blanks || spaced) return `<div class="run-title run-ask">Not runnable as written</div>
    <div class="run-does" role="alert">${(blanks || []).map((x) => `<div>⚠ Blank to fill in: ${esc(x)}</div>`).join("")}${(spaced || []).map((x) => `<div>⚠ Path with a space, not quoted: ${esc(x)}</div>`).join("")}</div>
    ${steps ? steps.map((c, i) => `<div class="run-step">${i + 1}.</div><pre class="run-cmd">${esc(c)}</pre>`).join("") : `<pre class="run-cmd">${esc(p.command)}</pre>`}
    <div class="run-quiet">Send back: ${esc(p.lane)} rewrites it${blanks ? " to ask for the value" : " with the path quoted"}.</div>
    <div class="run-msg" data-run-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn primary" data-run-back>Send back</button></div>`;
  return `<div class="run-title run-ask">${steps ? "Run commands?" : "Run command?"}</div>
    ${risky ? `<div class="run-does" role="alert">${p.risks.map((x) => `<div>⚠ ${esc(x)}</div>`).join("")}</div>` : ""}
    ${p.refused ? `<div class="run-risk warn" role="note">${esc(p.lane)}'s safety check refused a step this turn: ${esc(p.refused)}</div>` : ""}
    ${steps ? `<div class="run-quiet">Runs in order; stops at the first failure.</div>
    ${steps.map((c, i) => `<div class="run-step">${i + 1}.</div><pre class="run-cmd">${esc(c)}</pre>`).join("")}` : `<pre class="run-cmd">${esc(p.command)}</pre>`}
    <code class="run-cwd">${esc(p.cwd)}</code>
    ${p.mac ? `<div class="run-quiet">Runs on ${esc(p.mac)}</div>` : ""}
    <div class="run-msg" data-run-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn ${risky ? "danger" : "primary"}" data-run-go>${steps ? `Run all ${steps.length}` : "Run"}</button></div>`;
}

function showRunConfirm(k, p) {
  const door = runDoor(k), linked = runLinked(k);
  const el = openOverlay(runConfirmHtml(p), () => door.cancel(p.token), "Run command");
  el.querySelector("[data-run-cancel]").focus({ preventScroll: true });
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { cancelOverlay(); return; }
    const c = e.target.closest("[data-run-clear]");
    if (c && !c.disabled && e.detail >= 1) {
      c.disabled = true;
      const r = await window.cr.clearBox(k);
      if (r.ok) el.querySelector("[data-run-msg]").textContent = "Its input box is clear. Send again.";
      else runSendRefused(el, k, r, "");
      return;
    }
    // A command with a blank, or an unquoted path with a space, never runs: the user's click sends the lane a fixed note asking for one that asks (lib/shellcmd.js).
    const back = e.target.closest("[data-run-back]");
    if (back && !back.disabled && e.detail >= 1) {
      back.disabled = true;
      const text = [p.blanks && p.blanks.length ? CRShell.blankMessage(p.blanks) : "", p.spaced && p.spaced.length ? CRShell.spacedMessage(p.spaced) : ""].filter(Boolean).join("\n\n");
      const button = CRButton.of("sendBack");
      const r = await (linked ? window.cr.linkSend(k, text) : window.cr.send(k, text, { button }));
      if (!r.ok) { runSendRefused(el, k, r); back.disabled = false; return; }
      door.cancel(p.token);
      closeOverlay();
      addPending(k, text, Date.now(), button);
      renderLog(k, { forceBottom: true });
      return;
    }
    const go = e.target.closest("[data-run-go]");
    if (!go || go.disabled || e.detail < 1) return; // a pointer click only, never a key
    el.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    const msg = el.querySelector("[data-run-msg]"); msg.textContent = window.CR_PHONE ? "Confirm with Face ID…" : linked ? "Confirm with Touch ID…" : "Starting…";
    const r = await Promise.resolve(door.start(p.token)).catch(() => null) || { ok: false, error: "No answer." };
    if (!r.ok) {
      // Over the link the refusal says itself whether anything ran; "may have started" never gets "Nothing ran".
      msg.textContent = linked ? (r.unsure || /nothing ran/i.test(r.error) ? r.error : r.error + " Nothing ran.") : r.error + " Nothing ran. Press Run on the block again.";
      const c = el.querySelector("[data-run-cancel]"); c.disabled = false; c.textContent = "Close"; ovl.onCancel = null;
      return;
    }
    closeOverlay();
    showRun(k, p.steps && p.steps.length >= 2 ? r.run : { command: p.command, ...r.run }); // its command text: the block's line finds it
  };
}

// ---------- Send output to the lane ----------

const SEND_LINES = 150;

// One command's output, or a Run all's every command labelled 1, 2, 3 (lib/runcard.js).
const outputMessage = (out) => CRRunCard.sendMessage(out, SEND_LINES);

// A refused send: the reason, and "Clear the box" when main says the lane's box holds only what Control Room typed and
// left there (composer.js clearBox; the user's click only).
function runSendRefused(el, k, r, lead = "Not sent: ") {
  const m = el.querySelector("[data-run-msg]");
  m.innerHTML = r.clearable ? `<span>${esc(lead + r.error)}</span><button class="comp-clear" data-run-clear>Clear the box</button>` : esc(lead + r.error);
}

function showSendPreview(k, out) {
  const name = byKey[k]?.name || k;
  const el = openOverlay(`<div class="run-title">Send the full output to <b>${esc(name)}</b></div>
    <div class="run-risk warn" role="note">Output can hold secrets: check before sending.</div>
    <textarea class="run-edit" data-run-edit spellcheck="false">${esc(outputMessage(out))}</textarea>
    <div class="run-msg" data-run-msg></div>
    <div class="confirm-actions"><button class="btn" data-run-cancel>Cancel</button><button class="btn primary" data-run-send>Send to ${esc(shortName(k))}</button></div>`, null, "Send output");
  const ta = el.querySelector("[data-run-edit]");
  ta.focus({ preventScroll: true }); ta.setSelectionRange(0, 0); ta.scrollTop = 0;
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { cancelOverlay(); return; }
    const c = e.target.closest("[data-run-clear]");
    if (c && !c.disabled && e.detail >= 1) {
      c.disabled = true;
      const r = await window.cr.clearBox(k);
      if (r.ok) el.querySelector("[data-run-msg]").textContent = "Its input box is clear. Send again.";
      else runSendRefused(el, k, r, "");
      return;
    }
    const b = e.target.closest("[data-run-send]");
    if (!b || b.disabled || e.detail < 1) return;
    const text = ta.value.trim();
    if (!text) return;
    b.disabled = true;
    // A command's output, never the user's words, even after an edit: the tag stays plain (SPEC § Button-sent messages).
    const button = CRButton.of("output");
    const r = await window.cr.send(k, text, { button });
    if (!r.ok) { runSendRefused(el, k, r); b.disabled = false; return; }
    closeOverlay();
    Promise.resolve(window.cr.runSentFull?.(out.id)).catch(() => {}); // its short note would only repeat this: not sent
    runSent(k, out.id); // runpanel.js: its line reads "Sent to <lane>"
    addPending(k, text, Date.now(), button);
    renderLog(k, { forceBottom: true });
  };
}

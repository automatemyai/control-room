"use strict";
// The composer under each chat. Drafts live here in the app and are typed into the pane only when
// The user presses Send or Enter (SPEC Rules). Main refuses the send unless the pane's prompt is empty.

const drafts = {}; // key -> { text, files: [{ name, path, src? }], sending, msg, clear, fill? } (fill: fillDraft below)

const draft = (k) => (drafts[k] ||= { text: "", files: [], sending: false, msg: "" });

// A file still on its way to the Mac (f.uploading) shows at once, dimmed under a spinner (CRUi.attChip, shared with the
// mail sidebar), so a paste never looks ignored (his 12-04, "no indication something is attempting to upload"); Send
// waits for it (sendDraft).
function attItem(f, k, i) {
  return CRUi.attChip(f, `<button class="att-x" data-unattach="${esc(k)}" data-i="${i}" title="Remove">${ICON.close}</button>`, ICON.doc, esc);
}

// The mode switch per lane (CRUi.modeSwitch): "Switching…" until main reads the new mode off the footer, then that mode.
const modeSw = {};
const shownMode = (k) => CRUi.modeShown(modeSw[k], rec(k).mode);
function modeButton(k) {
  const v = shownMode(k);
  if (v.switching) return "Switching…";
  const icon = v.mode === "acceptEdits" ? ICON.edits : ICON.auto;
  return `${icon}<span class="mode-t">${esc(MODE_LABEL[v.mode] || "Mode")}</span>`; // the words give way first in a very narrow pane (styles.css)
}

// The model picker (SPEC "Model switch"): the lane's own model, "Switching to Fable…" while the watchdog waits for the
// lane to go idle and restarts it, then what the lane reports. A failure shows once in the note above the draft.
const modelShown = (k) => CRUi.modelPickShown(rec(k).modelPick, rec(k).model);
const modelText = (k) => { const v = modelShown(k); return v.switching ? `Switching to ${v.label}…` : modelLabel(rec(k).model); };
// With no way to carry a pick out (snapshot modelSwitch false: still starting) the button only names the model: no menu.
// A linked Mac's chat (the link add-on): that Mac says whether it can switch (its view's modelSwitch), never this Mac's own.
const canSwitchModel = (k) => (isLinked(k) ? !!(typeof lkData !== "undefined" && lkData && lkData.modelSwitch) : modelSwitch);
const modelBtnAttrs = (k) => canSwitchModel(k) ? `title="Model: pick one and the ${esc(CRUi.agentWords(groupNames).one)} restarts on it when idle" aria-haspopup="menu"`
  : `title="${esc(CRUi.MODEL_FIXED)}" data-model-fixed`;
const pickErrSaid = {};
function sayPickError(k) {
  const p = rec(k).modelPick, v = modelShown(k);
  if (!v.error || pickErrSaid[k] === p.requestedAt) return;
  pickErrSaid[k] = p.requestedAt;
  say(k, `Still on ${modelLabel(rec(k).model)}: the switch to ${v.label} failed (${v.error}).`);
}
// What a linked Mac answered a mode or model pick, or the words for no answer at all (the phone lost its own Mac).
const linkAsk = (k, call, what) => Promise.resolve().then(call).catch(() => null).then((r) => r || { ok: false, error: `No answer from ${k.slice(k.lastIndexOf("@") + 1)}, so ${what}.` });
async function pickModel(k, alias) {
  const r = await (isLinked(k) ? linkAsk(k, () => window.cr.linkSetModel(k, alias), "the model may not have changed") : window.cr.setModel(k, alias));
  if (!r.ok) say(k, r.error);
  refreshComposerLabels(k);
}
// Rows: each family's "Latest" (the alias) with its versions under it; a locked lane's lock is marked, and a pick that
// differs asks first (SPEC § Model switch › Locked lanes). Lock / Unlock writes the lane's own settings (this Mac only).
function modelMenuHtml(k) {
  const v = modelShown(k), pin = rec(k).pin || null;
  const rows = CRUi.modelMenuRows(rec(k).model, pin).map((m) => `<button data-pick-model="${m.alias}" role="menuitem"${m.sub ? ' class="menu-sub"' : ""}>${esc(m.label)}${
    v.switching && v.want === m.alias ? "<kbd>Switching…</kbd>" : m.cur ? "<kbd>✓</kbd>" : m.locked ? "<kbd>Locked</kbd>" : ""}</button>`).join("");
  // Lock is a switch (his 12-22 7:07 PM), the Settings menu's own (themer.css .sm-tog).
  const lock = isLinked(k) || !rec(k).model ? "" : `<button class="sm-row sm-tog" role="menuitemcheckbox" aria-checked="${pin ? "true" : "false"}" data-model-lock="${pin ? "0" : "1"}"` +
    ` title="${pin ? `Stays on ${esc(modelLabel(pin))}` : `Keep on ${esc(modelLabel(rec(k).model))}`}"><span class="sm-l">Lock model</span><span class="sm-sw" aria-hidden="true"></span></button>`;
  return rows + `<hr>${lock}<div class="menu-note">Restarts when idle.</div>`;
}
async function lockModel(k, lock) {
  const r = await window.cr.setModelPin(k, lock);
  if (!r.ok) say(k, r.error);
}
function showModelMenu(btn, k) {
  closeMenu();
  menuEl = document.createElement("div"); menuEl.className = "menu"; menuEl.setAttribute("role", "menu"); menuEl.dataset.returnTa = k;
  menuEl.innerHTML = modelMenuHtml(k);
  const r = btn.getBoundingClientRect();
  placeMenu(r.left, r.top - 8);
  const place = () => { menuEl.style.top = Math.max(8, r.top - menuEl.getBoundingClientRect().height - 4) + "px"; };
  place();
  menuEl.onclick = (e) => {
    const l = e.target.closest("[data-model-lock]");
    if (l) { closeMenu(); lockModel(k, l.dataset.modelLock === "1"); return; }
    const go = e.target.closest("[data-model-go]");
    if (go) { closeMenu(); pickModel(k, go.dataset.modelGo); return; }
    if (e.target.closest("[data-model-back]")) { menuEl.innerHTML = modelMenuHtml(k); place(); return; }
    const b = e.target.closest("[data-pick-model]"); if (!b) return;
    const lockedTo = CRUi.pickBreaksLock(b.dataset.pickModel, rec(k).pin);
    if (lockedTo && !isLinked(k)) {
      menuEl.innerHTML = `<div class="menu-note">Locked to ${esc(lockedTo)}. Switch this session to ${esc(CRUi.modelPickLabel(b.dataset.pickModel))} anyway?</div>` +
        `<button data-model-go="${esc(b.dataset.pickModel)}" role="menuitem">Switch</button><button data-model-back role="menuitem">Back</button>`;
      place(); return;
    }
    closeMenu(); pickModel(k, b.dataset.pickModel);
  };
}

// Just compacted: "Back at the desk" offered as a chip above the draft. A click fills the draft; never sends.
function suggestHtml(k) {
  const m = CRBroadcast.savedFor(leadKey, holdSends, promptOver).find((x) => x.id === "back");
  if (!m || !rec(k).compactedAt || draft(k).text.includes(m.text)) return "";
  return `<button class="suggest" data-suggest="${esc(k)}" data-prompt="${m.id}" title="Put this prompt in the message">${esc(m.label)}</button>`;
}

// During a flush, a lane in a lock stage (Waiting on commit, Signed off; flushview.js) gets friction: one compact amber
// line saying why (a tap shows the whole sentence, the Mac's tooltip too), and Send asks "Send now" or "Send when free"
// (sendpop.js).
function lockbarHtml(k) {
  const why = lockWhy(k);
  return why ? `<div class="lockbar" title="${esc(why.full)}">${why.wait ? '<span class="wait-dot" aria-hidden="true"></span>' : ICON.lock}<span>${esc(why.line)}</span></div>` : "";
}

// The row's left side: +, mode, model. Shared with a linked Mac's chat (addons/link/renderer.js lkFootInner).
const modelBtnHtml = (k) => `<button class="mode model" data-model="${esc(k)}" ${modelBtnAttrs(k)}>${esc(modelText(k))}</button>`;
function compTools(k) {
  return `<button class="ghost" data-plus="${esc(k)}" title="Attach files, prompts and commands" aria-haspopup="menu">${ICON.plus}</button>
      <button class="mode" data-mode="${esc(k)}" title="Switch between Auto and Accept edits (Shift+Tab in Claude Code)">${modeButton(k)}</button>
      ${modelBtnHtml(k)}`;
}

function composerHtml(k) {
  const d = draft(k), a = byKey[k];
  return `<div class="composer">
    <div class="lock-slot" data-lockbar="${esc(k)}">${lockbarHtml(k)}</div>
    <div class="suggests" data-suggests="${esc(k)}">${suggestHtml(k)}</div>
    <div class="thumbs" data-thumbs="${esc(k)}">${d.files.map((f, i) => attItem(f, k, i)).join("")}</div>
    <div class="comp-msg" data-msg="${esc(k)}" role="status">${compMsgHtml(k)}</div>
    <textarea data-ta="${esc(k)}" autocomplete="off" placeholder="Message ${esc(a.name)}" rows="2">${esc(d.text)}</textarea>
    <div class="comp-row">
      ${compTools(k)}
      <span class="ctx-slot" data-ctx="${esc(k)}">${ctxSlotHtml(k)}</span>
      ${typeof dictBtnHtml === "function" ? dictBtnHtml(k) : ""}
      ${sendButtonHtml(k)}
    </div>
  </div>`;
}

// The phone can't reach the Mac (shim.js window.crConn; never on the Mac's own window): Send holds instead.
const connOffline = () => !!(window.crConn && window.crConn.offline());

const hasDraft = (k) => { const d = draft(k); return !!(d.text.trim() || d.files.length); };
const canSend = (k) => !draft(k).sending && hasDraft(k);

// One button right of the draft, as in any AI chat app (ruled 2026-11-05): Stop while the lane works and the box is
// empty, Send as soon as there is any text or attachment. Same size and place in both, so swapping never moves anything.
const sendAct = (k) => CRUi.sendOrStop({ working: rec(k).status === "working", hasDraft: hasDraft(k) });
// A held Send ("Send when back", "Send after"): the words on the Mac, where the button has its own row; a clock on the
// phone, where the button shares a row with the text box and the words squeezed it (styles.css, phone.css).
const afterIcon = (words) => `${ICON.later}<span class="send-words">${words}</span>`;
function sendLook(k) {
  const d = draft(k), act = sendAct(k);
  if (act === "stop") return { act, icon: ICON.stop, label: "Stop", title: d.stopping ? "Stopping…" : "Stop (Esc in Claude Code)", off: !!d.stopping, hide: false };
  if (connOffline()) return { act, icon: afterIcon("Send when back"), label: "Send when back", after: true, title: "Held here and sent once the Mac answers again", off: !canSend(k), hide: false };
  // A Send pressed while a file is still adding: the button itself spins until it goes (his 12-09: progress on the button).
  if (d.sendWhenAdded) return { act, icon: '<span class="spin" aria-hidden="true"></span>', label: "Sending", wait: true, title: "Sends as soon as your file is added", off: true, hide: false };
  if (promptOpen(k) && !lockOf(k)) return { act, icon: afterIcon("Send after"), label: "Send after", after: true, title: `Held until you answer ${shortName(k)}'s prompt, then sent`, off: !canSend(k), hide: false };
  return { act, icon: ICON.up, label: "Send", title: "Send ⏎ · after turn ⌘⏎", off: !canSend(k), hide: false };
}
function sendButtonHtml(k) {
  const l = sendLook(k), busy = (l.act === "stop" && draft(k).stopping) || !!l.wait;
  return `<button class="send${l.act === "stop" ? " is-stop" : ""}${l.after ? " is-after" : ""}${l.wait ? " is-wait" : ""}" data-send="${esc(k)}" data-act="${l.act}${l.after ? "-after" : ""}${l.wait ? "-wait" : ""}" aria-label="${l.label}" title="${esc(l.title)}"${busy ? ' aria-busy="true"' : ""}${l.off ? " disabled" : ""}${l.hide ? " hidden" : ""}>${l.icon}</button>`;
}
function drawSend(k) {
  if (isLinked(k)) { if (typeof lkDrawBox === "function") lkDrawBox(k); return; } // a linked Mac's chat: its own Send, never Stop (the link add-on)
  const b = document.querySelector(`[data-send="${CSS.escape(k)}"]`); if (!b) return;
  const l = sendLook(k);
  const tag = l.act + (l.after ? "-after" : "") + (l.wait ? "-wait" : "");
  if (b.dataset.act !== tag) { b.dataset.act = tag; b.classList.toggle("is-stop", l.act === "stop"); b.classList.toggle("is-after", !!l.after); b.classList.toggle("is-wait", !!l.wait); b.innerHTML = l.icon; b.setAttribute("aria-label", l.label); }
  b.title = l.title; b.disabled = l.off; b.hidden = l.hide;
  if ((l.act === "stop" && draft(k).stopping) || l.wait) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy");
}

// The note above the draft. d.clear: main said the lane's box holds only what Switchboard typed there and left (a send
// stopped partway): "Clear the box" takes it back, on the user's click only (composer.js clearBox).
function compMsgHtml(k) {
  const d = draft(k);
  if (!d.msg) return "";
  return d.clear ? `<span>${esc(d.msg)}</span><button class="comp-clear" data-clear-box="${esc(k)}">Clear the box</button>` : esc(d.msg);
}

function syncComposer(k) {
  const d = draft(k);
  drawLock(k);
  const m = document.querySelector(`[data-msg="${CSS.escape(k)}"]`), mh = compMsgHtml(k); if (m && m.innerHTML !== mh) m.innerHTML = mh;
  const t = document.querySelector(`[data-thumbs="${CSS.escape(k)}"]`);
  if (t) drawChips(t, d.files.map((f, i) => ({ html: attItem(f, k, i), src: f.src || "" })));
  drawSuggest(k);
}

// The attachment row, changed chip by chip (CRUi.attPlan), never rebuilt whole: syncComposer runs on every keystroke,
// and a rebuilt row made each chip's picture anew, which on the phone left the chat 64 px short of its end (report
// 2026-12-13 7:37 AM CST; with the per-letter rebuild gone, one hop was left the moment a picture was added, 8:02 AM).
// A chip that only finished uploading keeps its <img>.
function drawChips(t, chips) {
  const was = t._chips;
  if (!was || t.children.length !== was.length) {
    const h = chips.map((c) => c.html).join("");
    if (t.innerHTML !== h) t.innerHTML = h;
    t._chips = chips; return;
  }
  CRUi.attPlan(was, chips).forEach((act, i) => {
    if (act === "keep") return;
    const tpl = document.createElement("template"); tpl.innerHTML = chips[i].html;
    const next = tpl.content.firstElementChild, old = t.children[i], img = old && old.querySelector("img"), nimg = next.querySelector("img");
    if (act === "add" || !old) { t.appendChild(next); return; }
    if (act !== "state" || !img || !nimg) { old.replaceWith(next); return; }
    old.className = next.className; img.title = nimg.title; img.alt = nimg.alt;
    const up = old.querySelector(".att-up"), nup = next.querySelector(".att-up"), x = old.querySelector(".att-x"), nx = next.querySelector(".att-x");
    if (up && !nup) up.remove(); else if (!up && nup) img.after(nup);
    if (x && nx) x.replaceWith(nx);
  });
  while (t.children.length > chips.length) t.lastElementChild.remove();
  t._chips = chips;
}

function drawLock(k) {
  const bar = document.querySelector(`[data-lockbar="${CSS.escape(k)}"]`), b = lockbarHtml(k);
  if (bar && bar.innerHTML !== b) bar.innerHTML = b;
  drawSend(k);
}

function drawSuggest(k) {
  const el = document.querySelector(`[data-suggests="${CSS.escape(k)}"]`), html = suggestHtml(k);
  if (el && el.innerHTML !== html) el.innerHTML = html;
}

// Mode and model labels follow the transcript and screen; called after every state push.
function refreshComposerLabels(k) {
  modeSw[k] = CRUi.modeSwitch(modeSw[k], { type: "state", mode: rec(k).mode, now: Date.now() });
  const mode = document.querySelector(`[data-mode="${CSS.escape(k)}"]`); if (mode) mode.innerHTML = modeButton(k);
  const model = document.querySelector(`button[data-model="${CSS.escape(k)}"]`);
  if (model && model.hasAttribute("data-model-fixed") === canSwitchModel(k)) model.outerHTML = modelBtnHtml(k); // it can switch now (or no longer can)
  else if (model) model.textContent = modelText(k);
  sayPickError(k);
  const ctx = document.querySelector(`[data-ctx="${CSS.escape(k)}"]`), html = ctxSlotHtml(k);
  if (ctx && ctx.innerHTML !== html) ctx.innerHTML = html;
  if (isLinked(k)) return; // a linked Mac's chat: no held sends, lock note or suggestion; its ring is to look at only
  flushHeld(k);
  drawSuggest(k);
  drawLock(k);
}
// The composer's ring: this Mac's agents get the compact button; a linked Mac's, the ring and % to look at only (his
// 12-16: "add context wheels to remote control"). Compact and clear never cross the link.
const ctxSlotHtml = (k) => ctxButton(k); // a linked agent's too (ruled 2026-12-16): its own Mac runs the compact or clear

function say(k, msg, clear = false) { const d = draft(k); d.msg = msg; d.clear = !!(msg && clear); syncComposer(k); }

// The user's click on "Clear its box" on a failed bubble (either door). Main Backspaces only its own leftover text,
// re-reading the box between keys. The button spins meanwhile; success just drops the button (Retry stays); a failure
// replaces the bubble's red line (his 12-09).
async function clearLaneBox(k) {
  const d = draft(k); if (d.clearing) return;
  d.clearing = true; renderLog(k);
  let r; try { r = await window.cr.clearBox(k); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  d.clearing = false;
  held[k] = (held[k] || []).map((h) => {
    if (!h.clearable) return h;
    const n = { ...h }; delete n.clearable;
    if (!r.ok) Object.assign(n, n.failed ? { failed: "Not cleared: " + r.error } : { err: "Not cleared: " + r.error }, r.clearable ? { clearable: true } : {});
    return n;
  });
  if (r.ok) say(k, "");
  renderLog(k);
}

// A click inside a pane's composer that stops propagation still focuses that pane.
function paneFocus(k) { if (focusedId !== k) { focus(k); renderRail(); refreshPanes(); } }

// Fills the composer with text the user edits before sending (a saved prompt, a picked command). Never sends.
function setDraftText(k, text) {
  const d = draft(k), ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`);
  d.text = text; d.msg = ""; d.fill = null;
  if (ta) { ta.value = text; ta.focus({ preventScroll: true }); ta.selectionStart = ta.selectionEnd = text.length; }
  syncComposer(k);
}

// A button's pre-written text into the composer (a saved prompt, a mail chip), after any draft already there. Never
// sends. Into an empty box it remembers its button (id: lib/buttontag.js BUTTONS), so a Send of it unchanged goes under
// that button's tag and draws as its quiet line, not the user's bubble (CRButton.forDraft; SPEC § Button-sent messages).
function fillDraft(k, text, id) {
  const cur = draft(k).text.trim();
  setDraftText(k, cur ? cur + "\n\n" + text : text);
  if (!cur) draft(k).fill = { id, text };
}

// anyway: the user's "Send now" past the flush friction (sendpop.js). Otherwise a locked lane's Enter and ⌘Enter hold it until free.
async function sendDraft(k, afterTurn = false, anyway = false) {
  const d = draft(k), linked = isLinked(k);
  // /mcp opens Switchboard's Connectors sheet (connectors.js), never Claude Code's menu, busy or not (SPEC § "/mcp in Switchboard").
  if (!linked && !d.files.length && /^\s*\/mcp\s*$/i.test(d.text)) {
    d.text = ""; d.msg = "";
    const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = "";
    syncComposer(k); openConnSheet(k);
    return;
  }
  if (!canSend(k)) return;
  if (!linked) ringSay(k, "");
  // A file still on its way: the Send waits for it and goes by itself (his 10:26 AM CST 12-05: no "send again"). A failed
  // file drops the wait (its error shows); removing the last waiting file sends at once (attachFiles, the × handler).
  if (d.files.some((f) => f.uploading)) { d.sendWhenAdded = { afterTurn, anyway }; drawSend(k); return; }
  delete d.sendWhenAdded;
  // A linked Mac's chat: the words and the files' paths on that Mac go through the link's own send (never held, no
  // card answer, no button tag; addons/link/renderer.js lkSend).
  if (linked) { if (typeof lkSend === "function") lkSend(k); return; }
  // A bare number while a prompt is open answers it (card.js composerAnswer), never goes out or waits as a message.
  const offline = connOffline();
  const asAnswer = d.files.length || offline ? null : composerAnswer(k, d.text);
  if (asAnswer === "refused") return;
  if (asAnswer === "answered") {
    d.text = ""; d.msg = "";
    const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = "";
    syncComposer(k);
    return;
  }
  const text = [d.text.trim(), d.files.map((f) => f.path).join("\n")].filter(Boolean).join("\n\n");
  const fill = d.fill, button = CRButton.forDraft(fill, d.text, d.files.length), tagged = button ? { button, fill } : {};
  // A prompt open (needs-you, or its card): never refused, held until it is answered (CRHeld.holdKind).
  const kind = CRHeld.holdKind({ offline, locked: !anyway && !!lockOf(k), prompt: promptOpen(k), afterTurn, working: rec(k).status === "working", coming: !!rec(k).coming });
  if (kind) { holdDraft(k, text, { ...kind, ...tagged }); return; }
  // The user's bubble goes up the instant the user presses Enter (before the typing into the pane finishes), so it is
  // never beaten on screen by the "Thinking…" line; a refused send takes it back and restores the draft.
  const saved = { text: d.text, files: d.files };
  const entry = addPending(k, text, undefined, button);
  d.sending = true; d.text = ""; d.files = []; d.msg = ""; d.clear = false; d.fill = null;
  const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = "";
  justSent[k] = { text: saved.text.trim(), at: Date.now() };
  for (const ms of [300, 1000]) setTimeout(() => { // an echo that fired no input event
    const box = document.querySelector(`[data-ta="${CSS.escape(k)}"]`);
    if (box && sentEcho(k, box.value)) { box.value = ""; draft(k).text = ""; syncComposer(k); }
  }, ms);
  renderLog(k, { forceBottom: true }); syncComposer(k);
  const r = await window.cr.send(k, text, button ? { button } : undefined);
  d.sending = false;
  if (!r.ok) delete justSent[k]; // a refused send puts its text back on purpose
  // Anything the user typed or attached while it was going out stays: a held send keeps its own draft for its ×, and a
  // refused one comes back ahead of the new typing (CRHeld.restore), never over it.
  if (!r.ok && PROMPT_REFUSAL.test(r.error || "")) { // the prompt opened while it was going out: hold it after all
    removePending(k, entry);
    holdDraft(k, text, { ...(rec(k).coming ? { whenUp: true } : { afterPrompt: true }), ...tagged }, saved); // coming up: its start screen
    return;
  }
  if (!r.ok && r.offline) { // the Mac stopped answering as it went out (it never got it): held for when it is back
    removePending(k, entry);
    holdDraft(k, text, { whenBack: true, ...tagged }, saved);
    return;
  }
  if (!r.ok) { // stays in the chat as its bubble, red "Not sent: <why>" with Retry and ×; the × puts it back in the box (his 12-09)
    removePending(k, entry);
    holdDraft(k, text, { failed: CRUi.sendRefusal(r.error, shortName(k)), ...(r.clearable ? { clearable: true } : {}), ...tagged }, saved);
    return;
  }
  // Sent anyway as an unknown /word: Claude Code refuses it on screen and no transcript row ever comes (actions.js).
  if (r.unknown) removePending(k, entry);
  // Gone out: a red "Not sent" card of the same text is now stale (lib/held.js sentDrop).
  const before = (held[k] || []).length; held[k] = CRHeld.sentDrop(held[k], text);
  if (r.unknown || held[k].length !== before) renderLog(k);
  syncComposer(k);
}

// Main's refusals for a prompt on screen (actions.js check, composer.js readyBox), and a prompt that opened mid-typing
// once its typed text was taken back (composer.js PROMPT_OPENED with no "Part of it may still be…"): the page holds instead.
const PROMPT_REFUSAL = /^(Waiting on your answer to a prompt\.|A prompt or menu is open\.|Not sent: a prompt opened while typing\.$)/;
const promptOpen = (k) => rec(k).status === "needs" || !!rec(k).dialog;
// No card for the prompt (no needs-you, no dialog: one the screen reader cannot read, 2026-12-04 10:03 PM CST, a feedback
// card that pushed the box off H's pane): its bubble says where to answer it (chat.js heldCaption), and the hold is
// retried on a timer, since no state push may ever come when it goes (unseenRetry).
const UNSEEN_RETRY_MS = 3000;
function unseenRetry(k) {
  const t = (unseenRetry.t ||= {});
  if (t[k] || promptOpen(k) || !(held[k] || []).some((h) => h.afterPrompt)) return;
  t[k] = setTimeout(() => { t[k] = null; flushHeld(k); }, UNSEEN_RETRY_MS);
}

// Puts the draft on the lane's held list (its bubble with ×, chat.js) and empties the box. kind: { whenFree } (a
// flush lock), { afterPrompt } (a prompt open: goes out as soon as it is answered), or {} (⌘⏎, after the turn).
// sent: the draft of a send already taken out of the box (sendDraft); the box then holds newer typing and keeps it.
function holdDraft(k, text, kind, sent = null) {
  const d = draft(k), from = sent || d;
  // draft: what goes back into the box if the user pulls it back (its ×, unhold below).
  const back = { text: from.text.trim(), files: from.files.map(({ name, path, src }) => ({ name, path, ...(src ? { src } : {}) })) };
  (held[k] ||= []).push({ text, after: 0, ...kind, draft: back });
  d.msg = "";
  if (kind.afterPrompt) unseenRetry(k);
  if (sent) { renderLog(k, { forceBottom: true }); syncComposer(k); return; }
  d.text = ""; d.files = []; d.fill = null;
  const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = "";
  renderLog(k, { forceBottom: true }); syncComposer(k);
}

// Held messages go out when the turn ends (called after every state push and transcript update): plain messages together, a slash
// command on its own. What is left waits for the next turn to end.
// A slash command, or a button's send (a broadcast held until free: it keeps its own tag line), goes on its own.
// A held clear or compact still waiting a minute after its agent went quiet can no longer finish here: dropped, said
// in words (the phone list shows it as a toast), and a second tap takes the shortcut. Returns true when dropped.
const HELD_STUCK_MS = 60000;
function heldWaitIdle(k, h) {
  if (!h.idleSeen) { h.idleSeen = Date.now(); setTimeout(() => flushHeld(k), HELD_STUCK_MS + 500); return false; }
  if (Date.now() - h.idleSeen < HELD_STUCK_MS) return false;
  held[k] = (held[k] || []).filter((x) => x !== h);
  const btn = h.clear ? "Clear" : "Compact";
  ringSay(k, `Didn't ${btn.toLowerCase()}: its answer never reached this screen. Tap ${btn} again.`);
  renderLog(k);
  return true;
}
const isCommand = (h) => /^\//.test(h.text) || !!h.button;
async function flushHeld(k) {
  if (connOffline() || flushHeld.busy?.[k]) return;
  // Back from offline: "when back" entries become what a Send now would be, decided on the fresh state.
  if ((held[k] || []).some((h) => h.whenBack)) {
    held[k] = CRHeld.backOnline(held[k], () => CRHeld.holdKind({ locked: !!lockOf(k), prompt: promptOpen(k), coming: !!rec(k).coming }));
    renderLog(k);
  }
  // A refused send (failed) waits at the end for its Retry; it never goes by itself.
  if ((held[k] || []).some((h) => h.failed)) held[k] = [...held[k].filter((h) => !h.failed), ...held[k].filter((h) => h.failed)];
  const r0 = rec(k), st = r0.status, list = held[k];
  // Before mayFlush: it holds a note back while the lane works, and the idle clock must restart on every working tick, or a
  // long notes turn ran it out and the clear was dropped the moment the turn ended.
  if (list && list.length && list[0].note && (st === "working" || r0.dialog)) list[0].idleSeen = 0;
  if (!list || !list.length || list[0].failed || !CRHeld.mayFlush(list[0], { status: st, dialog: r0.dialog, coming: !!r0.coming })) return;
  if (list[0].whenFree && lockOf(k)) return; // still waiting on the commit, or signed off
  if (!CRHeld.turnBegan(list[0], r0.since)) { if (list[0].note) heldWaitIdle(k, list[0]); return; }
  if (list[0].note) { // the ring's compact or clear: only after "Ready to compact." / "Ready to clear." (compact.js)
    const why = compactGate(k, list[0]);
    if (why === "wait") { heldWaitIdle(k, list[0]); return; }
    if (why) { held[k] = list.slice(1); ringSay(k, why); renderLog(k); return; }
    if (list[0].clear) { held[k] = list.slice(1); renderLog(k); clearGo(k); return; } // nothing typed: main clears it
  }
  let n = 1;
  if (!isCommand(list[0])) while (n < list.length && !list[n].failed && !isCommand(list[n]) && !list[n].after && !list[n].whenFree === !list[0].whenFree && !list[n].afterPrompt === !list[0].afterPrompt && !list[n].now === !list[0].now && !list[n].whenUp === !list[0].whenUp) n++;
  const text = list.slice(0, n).map((h) => h.text).join("\n\n");
  // The ones being typed now can no longer be pulled back (their × answers "Already sent").
  const going = new Set(list.slice(0, n).map((h) => (h.id ||= "h" + (++heldSeq))));
  (flushHeld.busy ||= {})[k] = true; (flushHeld.sending ||= {})[k] = going;
  const sentAt = Date.now(); // the echo's time is when it went into the pane, not when the answer came back
  const button = list[0].button || null;
  const r = await window.cr.send(k, text, button ? { button } : undefined);
  flushHeld.busy[k] = false; flushHeld.sending[k] = null;
  if (r.ok) {
    const at = Date.now();
    const macSince = rec(k).since || 0; // the Mac's clock too: a phone ahead of its Mac never saw the next turn begin
    held[k] = CRHeld.sentDrop((held[k] || []).filter((h) => !going.has(h.id)), text).map((h) => ({ ...h, after: Math.max(h.after || 0, at),
      ...(macSince > 0 ? { sinceAt: Math.max(h.sinceAt || 0, macSince) } : {}) }));
    if (!r.unknown) addPending(k, text, sentAt, button); // an unknown /word never lands (actions.js)
    renderLog(k, { forceBottom: true });
  } else if (r.offline) { // gone again before it went: back to "when back", in the same place
    held[k] = (held[k] || []).map((h) => (going.has(h.id) ? { ...h, whenBack: true } : h));
    renderLog(k);
  } else if (CRUi.heldStops(r.error, r.clearable)) { // it stopped partway or left text (his 12-20 6:25 AM CST: "offer a way
    // out, not just error text"): failed, so it never retypes by itself and its bubble shows Retry, Dismiss, Clear its box
    held[k] = (held[k] || []).map((h) => (going.has(h.id) ? { ...h, failed: CRUi.sendRefusal(r.error, shortName(k)), clearable: !!r.clearable } : h));
    renderLog(k);
  } else if (!PROMPT_REFUSAL.test(r.error || "")) { // still held; the why shows in red under its own bubble
    held[k] = (held[k] || []).map((h) => (going.has(h.id) ? { ...h, err: CRUi.heldRefusal(r.error, shortName(k)), clearable: !!r.clearable } : h));
    renderLog(k);
  } else unseenRetry(k); // a prompt again: stays held
}

// Pull back a waiting message (ruled 2026-11-05; the user's click or tap on the bubble's ×, either door): cancels the
// hold and puts the text (and its attachments) back in this lane's draft, after a blank line when the box has text. A
// held compact is only cancelled (its notes message already went). This page holds it, so this page decides the race:
// one flushHeld is typing now, or one already gone, answers "Already sent" and nothing changes.
function unhold(k, hid) {
  if (String(hid).startsWith(MAC_CLEAR_HID)) { // the Mac holds this one: it decides the race, and its next push takes the bubble away
    window.cr.unholdClear(k).then((r) => { if (!r || !r.ok) { say(k, (r && r.error) || "Already sent"); renderLog(k); } }).catch(() => {});
    return;
  }
  const r = CRHeld.cancel(held[k], hid, flushHeld.sending?.[k]);
  if (r.error) { say(k, r.error); renderLog(k); return; }
  held[k] = r.list;
  if (r.entry.note) { renderLog(k); return; } // the ring's clear or compact: its bubble going is the proof
  const d = draft(k), next = CRHeld.restore(d, r.entry);
  d.files = next.files;
  renderLog(k);
  setDraftText(k, next.text);
  if (r.entry.fill) d.fill = r.entry.fill; // pulled back unchanged, it is still its button's text
}

// Dismiss on a failed bubble (his click or tap, either door): it goes; unlike the ×, nothing returns to the draft.
function dismissHeld(k, hid) {
  const r = CRHeld.cancel(held[k], hid, flushHeld.sending?.[k]);
  if (r.error) { say(k, r.error); renderLog(k); return; }
  held[k] = r.list;
  renderLog(k);
}

// Send now on a waiting bubble (ruled 2026-11-20 3:53 PM CST; the user's click or tap, either door): the message stops
// waiting and goes ahead of the other held ones, past a flush lock, to a working lane at its next step. A prompt
// open at that moment: it waits for the user's answer instead. The text never visits the draft.
function sendHeldNow(k, hid) {
  if (connOffline()) { heldErr(k, hid, "Not sent: the Mac is not reachable."); return; }
  const r = CRHeld.sendNow(held[k], hid, flushHeld.sending?.[k], { prompt: promptOpen(k) });
  if (r.error) { say(k, r.error); renderLog(k); return; }
  held[k] = r.list;
  renderLog(k); flushHeld(k);
}
// A failure of one waiting bubble's own button: red under that bubble.
function heldErr(k, hid, msg) {
  held[k] = (held[k] || []).map((h) => (h.id === hid ? (h.failed ? { ...h, failed: msg } : { ...h, err: msg }) : h));
  renderLog(k);
}

// While the Esc-and-wait runs (main's composer.js) the button stays Stop, dimmed, and a second tap does nothing.
async function stopAgent(k) {
  const d = draft(k); if (d.stopping) return;
  d.stopping = true; drawSend(k);
  const r = await window.cr.stop(k);
  d.stopping = false;
  say(k, r.ok ? "" : r.error);
}

// The button's act is fixed at pointerdown, so a Stop tap never becomes a Send of text that arrived before the click
// (a just-typed or restored draft, a status push), and a quick second tap after Send never lands as Stop.
const pressedAs = {}, sentAt = {};
function pressSend(k, meta) {
  const p = pressedAs[k]; delete pressedAs[k];
  const act = p && Date.now() - p.at < 2000 ? p.act : sendAct(k);
  if (act === "stop") { if (Date.now() - (sentAt[k] || 0) > 700) stopAgent(k); return; }
  if (sendPop && sendPop.k === k) { closeSendPop(); return; } // a second tap on Send closes its popover
  sentAt[k] = Date.now();
  // Held by the flush or working: a tap asks first (sendpop.js); ⌘-click keeps its "after the turn".
  if (!meta && canSend(k) && CRUi.sendChoice({ locked: !!lockOf(k), working: rec(k).status === "working", prompt: promptOpen(k), offline: connOffline() }) === "ask") {
    openSendPop(k); return;
  }
  sendDraft(k, meta);
}

async function toggleMode(btn) {
  const k = btn.dataset.mode || btn.dataset.rowmode;
  if (modeSw[k] && modeSw[k].want) return; // one switch at a time
  modeSw[k] = CRUi.modeSwitch(modeSw[k], { type: "pick", from: shownMode(k).mode });
  refreshComposerLabels(k); renderRail(); // the row's mode mark shows "Switching…" too
  const want = modeSw[k].want;
  const r = await (isLinked(k) ? linkAsk(k, () => window.cr.linkSetMode(k, want), "the mode may not have changed") : window.cr.setMode(k, want));
  modeSw[k] = CRUi.modeSwitch(modeSw[k], { type: "done", r, now: Date.now() });
  say(k, r.ok ? "" : r.error);
  refreshComposerLabels(k); renderRail();
}

// Each file shows in the tray the moment it is pasted or dropped (its picture read locally), marked uploading until the
// Mac has saved it; a failure takes it back out and says why. Removed while uploading: the saved copy is simply unused.
// A picture's chip is drawn once, with its picture (the read takes a few ms; at most ATT_READ_MS is waited): drawn as a
// name first and again as a picture a moment later, the row changed twice in a row and the phone's chat hopped.
const ATT_READ_MS = 300;
async function attachFiles(k, files) {
  const reads = []; let drawn = false;
  const list = [...files].map((f) => {
    const entry = { name: f.name || "photo", path: "", uploading: true };
    draft(k).files.push(entry);
    if (f.type && f.type.startsWith("image/") && f.size < 8 << 20) {
      const fr = new FileReader();
      reads.push(new Promise((done) => { fr.onload = () => { entry.src = fr.result; done(); if (drawn) syncComposer(k); }; fr.onerror = fr.onabort = done; }));
      fr.readAsDataURL(f);
    }
    return { f, entry };
  });
  if (reads.length) await Promise.race([Promise.all(reads), new Promise((done) => setTimeout(done, ATT_READ_MS))]);
  drawn = true; syncComposer(k);
  for (const { f, entry } of list) {
    const r = await window.cr.attachFile(f).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
    const d = draft(k), at = d.files.indexOf(entry);
    if (!r || !r.ok) { if (at >= 0) d.files.splice(at, 1); delete d.sendWhenAdded; say(k, (r && r.error) || `Couldn't add ${entry.name}.`); syncComposer(k); continue; }
    if (isLinked(k)) { if (!(await carryFile(k, entry, r.path))) continue; }
    else { entry.path = r.path; delete entry.uploading; fcHisNote(r.path, r.id); }
    syncComposer(k);
    sendIfAdded(k);
  }
}
// A linked Mac's chat: the file this Mac has just saved goes on to the Mac that owns the chat (main linkAttach: only
// a file in this Mac's own uploads folder), and the chip stays "uploading" until that Mac answers with its own path,
// which is what the message carries. Refused or no answer: the chip leaves and the note says why. → true when it is there.
async function carryFile(k, entry, localPath) {
  const r = await linkAsk(k, () => window.cr.linkAttach(k, localPath), `${entry.name} was not added`);
  if (r.ok && r.path) { entry.path = r.path; delete entry.uploading; return true; }
  const d = draft(k), at = d.files.indexOf(entry);
  if (at >= 0) d.files.splice(at, 1);
  delete d.sendWhenAdded;
  say(k, r.error || `Couldn't add ${entry.name}.`);
  return false;
}
// May a file be attached to this chat now: any of this Mac's, and a linked Mac's while it takes messages (not "View only").
const takesFiles = (k) => !isLinked(k) || (typeof lkTakes === "function" && lkTakes());
// A Send pressed while a file was still on its way goes once none is (sendDraft's sendWhenAdded).
function sendIfAdded(k) {
  const d = draft(k), w = d.sendWhenAdded;
  if (!w || d.files.some((f) => f.uploading)) return;
  delete d.sendWhenAdded; d.msg = "";
  sendDraft(k, w.afterTurn, w.anyway);
}

async function pickFiles(k) {
  const r = await window.cr.pickFiles();
  if (!r.ok) { say(k, r.error); return; }
  const named = r.paths.map((p) => ({ p, name: p.split("/").pop().replace(/"$/, "") }));
  if (isLinked(k)) { // each goes on to the Mac that owns the chat (carryFile)
    const list = named.map(({ p, name }) => { const entry = { name, path: "", uploading: true }; draft(k).files.push(entry); return { p, entry }; });
    syncComposer(k);
    if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(k);
    for (const { p, entry } of list) { if (await carryFile(k, entry, p)) { syncComposer(k); sendIfAdded(k); } }
    return;
  }
  r.paths.forEach((p, n) => fcHisNote(p, r.ids && r.ids[n]));
  for (const { p, name } of named) draft(k).files.push({ name, path: p });
  syncComposer(k);
  if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(k); // back in the box to add words, as after any chat app's attach
}

// ---------- events ----------

// iOS puts sent text back (ruled 4:29 PM CST 2026-11-12, "Sent message stayed in chat box"; cause inferred, not
// reproduced): dictation or a pending autocorrect commits its words AFTER Send emptied the box, so the whole message
// reappears. An input within 1.5 s of a send whose box now holds exactly what went out is that echo: emptied again.
const justSent = {};
const sentEcho = (k, v) => { const j = justSent[k]; return !!j && j.text !== "" && Date.now() - j.at < 1500 && v.trim() === j.text; };
document.addEventListener("input", (e) => {
  const ta = e.target.closest?.("textarea[data-ta]"); if (!ta) return;
  const k = ta.dataset.ta;
  if (sentEcho(k, ta.value)) { delete justSent[k]; ta.value = ""; draft(k).text = ""; syncComposer(k); return; }
  draft(k).text = ta.value; if (draft(k).msg && !draft(k).sending && !draft(k).clear) draft(k).msg = ""; syncComposer(k);
});

document.addEventListener("keydown", (e) => {
  const ta = e.target.closest?.("textarea[data-ta]");
  if (ta && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendDraft(ta.dataset.ta, e.metaKey); }
});

document.addEventListener("pointerdown", (e) => {
  const b = e.target.closest?.("[data-send]"); if (b) pressedAs[b.dataset.send] = { act: b.dataset.act, at: Date.now() };
}, true);
// The Mac: a click on a composer's own buttons (Send, ×, chips, mode) leaves the caret in its box, as Slack and
// ChatGPT do; a menu it opens still takes focus itself. The phone keeps its own keyboard rules (viewport.js).
document.addEventListener("mousedown", (e) => {
  if (window.CR_PHONE || e.button !== 0) return;
  const b = e.target.closest?.(".composer button"); if (b && b.closest(".composer").querySelector("textarea[data-ta]") === document.activeElement) e.preventDefault();
}, true);

document.addEventListener("click", (e) => {
  const send = e.target.closest?.("[data-send]"); if (send) { pressSend(send.dataset.send, e.metaKey); return; }
  const clr = e.target.closest?.("[data-clear-box]"); if (clr) { e.stopPropagation(); clearLaneBox(clr.dataset.clearBox); return; }
  const term = e.target.closest?.("[data-lane-open]");
  if (term) { e.stopPropagation(); const k = term.dataset.laneOpen; window.cr.laneOpen(k).then((r) => { if (r && !r.ok) say(k, "Could not open Terminal: " + r.error); }); return; }
  const lockbar = e.target.closest?.(".lock-slot .lockbar"); if (lockbar) { lockbar.parentElement.classList.toggle("full"); return; }
  const plus = e.target.closest?.("[data-plus]");
  if (plus) { e.stopPropagation(); paneFocus(plus.dataset.plus); menuEl?.dataset.plusFor === plus.dataset.plus ? closeMenu() : showPlusMenu(plus, plus.dataset.plus); return; }
  const ring = e.target.closest?.("[data-compact]");
  if (ring) { e.stopPropagation(); paneFocus(ring.dataset.compact); showCompactConfirm(ring, ring.dataset.compact); return; }
  const sg = e.target.closest?.("[data-suggest]");
  if (sg) {
    e.stopPropagation(); const k = sg.dataset.suggest; paneFocus(k);
    const m = CRBroadcast.savedFor(leadKey, holdSends, promptOver).find((x) => x.id === sg.dataset.prompt);
    if (m) fillDraft(k, m.text, m.id);
    return;
  }
  const un = e.target.closest?.("[data-unattach]");
  if (un) { const k = un.dataset.unattach; draft(k).files.splice(Number(un.dataset.i), 1); syncComposer(k); sendIfAdded(k); if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(k); return; }
  // In a menu (the phone's + sheet) the click goes no further: redrawing the row detaches the tapped node, which the
  // outside-click check would read as a tap outside and close the sheet. Outside taps and Esc still close it.
  const mdl = e.target.closest?.("button[data-model]");
  if (mdl) { e.stopPropagation(); if (!canSwitchModel(mdl.dataset.model)) return; menuEl && !menuEl.dataset.plusFor && menuEl.querySelector("[data-pick-model]") ? closeMenu() : showModelMenu(mdl, mdl.dataset.model); return; }
  // The row's mode mark (app.js rowModeHtml): flips the mode and never opens the lane under it.
  const rm = e.target.closest?.("[data-rowmode]"); if (rm) { e.stopPropagation(); e.preventDefault(); toggleMode(rm); return; }
  const mode = e.target.closest?.("[data-mode]"); if (mode) { if (mode.closest(".menu")) e.stopPropagation(); toggleMode(mode); return; }
}, true);

document.addEventListener("paste", (e) => {
  const ta = e.target.closest?.("textarea[data-ta]");
  if (!ta) return;
  if (e.clipboardData?.files?.length) { e.preventDefault(); attachFiles(ta.dataset.ta, e.clipboardData.files); return; }
  // A picture that came as HTML only (lib/pasteimg.js): its inline bytes attach; a bare link says so, and its alt text is not typed.
  const pi = CRPasteImg.pastedImage(e.clipboardData?.getData("text/html"), e.clipboardData?.getData("text/plain"));
  if (!pi) return;
  e.preventDefault();
  if (pi.kind !== "data") { say(ta.dataset.ta, CRPasteImg.LINK_ONLY); return; }
  try {
    const bin = atob(pi.b64), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    attachFiles(ta.dataset.ta, [new File([buf], pi.name, { type: pi.mime })]);
  } catch { say(ta.dataset.ta, CRPasteImg.LINK_ONLY); }
});

// Files dropped anywhere on a pane attach to its composer (pane-header drags reorder splits instead).
document.addEventListener("dragover", (e) => {
  const pane = e.target.closest?.(".pane");
  if (pane && e.dataTransfer?.types?.includes("Files") && takesFiles(pane.dataset.pane)) { e.preventDefault(); pane.classList.add("drop-file"); }
});
document.addEventListener("dragleave", (e) => { const p = e.target.closest?.(".pane"); if (p && !p.contains(e.relatedTarget)) p.classList.remove("drop-file", "drop-note"); });
document.addEventListener("drop", (e) => {
  document.querySelectorAll(".drop-file").forEach((p) => p.classList.remove("drop-file", "drop-note"));
  const pane = e.target.closest?.(".pane");
  if (pane && e.dataTransfer?.files?.length && takesFiles(pane.dataset.pane)) { e.preventDefault(); attachFiles(pane.dataset.pane, e.dataTransfer.files); if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(pane.dataset.pane); }
});

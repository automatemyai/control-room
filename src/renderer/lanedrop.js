"use strict";
// Drop on a lane (SPEC "Drop on a lane"; the user 2026-12-07 9:03 + 9:29 AM CST; the Mac only, the phone has no rail).
// A screenshot (or any file from Finder) dropped on a lane's row in the left sidebar opens that lane and ATTACHES the
// file to its composer, never sent: he adds words and presses Send. A note dropped on a row or on an open pane is
// Send to that lane, exactly the sheet's letter (§ Notes › Send to SENDS). Hovering a row for LD_SPRING ms mid-drag
// lights it and opens its lane early (Finder's spring-loading), so the drop can land in the composer instead.
// Every name here is `ld…`; the row is `#rows .row[data-id]`, the note card `.nt-slip.nt-mine[data-nt-slip]`.

const LD_SPRING = 600;
const LD_NOTE = "application/x-cr-note";
const ld = { key: null, timer: null };

// What a drag carries: "note", "files" or null (a pane-header reorder and anything else are not ours).
function ldKind(dt) {
  const t = [...((dt && dt.types) || [])];
  if (t.includes(LD_NOTE)) return "note";
  if (t.includes("Files")) return "files";
  return null;
}
const ldRow = (target) => (target && target.closest ? target.closest("#rows .row[data-id]") : null);

function ldLight(key) {
  document.querySelectorAll("#rows .row.drop-on").forEach((r) => { if (r.dataset.id !== key) r.classList.remove("drop-on"); });
  if (key) document.querySelectorAll("#rows .row[data-id]").forEach((r) => { if (r.dataset.id === key) r.classList.add("drop-on"); });
}
function ldStop() {
  if (ld.timer) clearTimeout(ld.timer);
  ld.key = null; ld.timer = null; ldLight(null);
}
function ldOpen(key) { if (typeof openByKey === "function") openByKey(key, false); }

// A note card is draggable only from outside its words, so a press in the words still selects text.
document.addEventListener("mousedown", (e) => {
  const slip = e.target.closest?.("#notes .nt-slip.nt-mine[data-nt-slip]:not(.nt-old)");
  if (!slip) return;
  slip.draggable = !e.target.closest("[data-nt-txt], button, input, textarea");
});
document.addEventListener("dragstart", (e) => {
  const slip = e.target.closest?.("#notes .nt-slip.nt-mine[data-nt-slip]:not(.nt-old)");
  if (!slip || !slip.draggable) return;
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData(LD_NOTE, slip.dataset.ntSlip);
});
document.addEventListener("dragend", (e) => {
  const slip = e.target.closest?.("#notes .nt-slip[data-nt-slip]");
  if (slip) slip.draggable = false;
  ldStop();
});

document.addEventListener("dragover", (e) => {
  const kind = ldKind(e.dataTransfer);
  if (!kind) return;
  const row = ldRow(e.target);
  if (row) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const key = row.dataset.id;
    if (ld.key !== key) {
      ldStop(); ld.key = key; ldLight(key);
      ld.timer = setTimeout(() => { ld.timer = null; if (ld.key === key && typeof focusedId !== "undefined" && focusedId !== key) { ldOpen(key); ldLight(key); } }, LD_SPRING);
    }
    return;
  }
  if (ld.key) ldStop();
  // A note over an open pane: that pane's lane takes it (files already drop there: compose.js).
  const pane = kind === "note" && e.target.closest?.(".pane[data-pane]");
  if (pane) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; pane.classList.add("drop-file", "drop-note"); }
});
document.addEventListener("dragleave", (e) => {
  const row = ldRow(e.target);
  if (row && row.dataset.id === ld.key && !row.contains(e.relatedTarget) && !ldRow(e.relatedTarget)) ldStop();
});
document.addEventListener("drop", (e) => {
  const kind = ldKind(e.dataTransfer), row = ldRow(e.target);
  ldStop();
  if (!kind) return;
  if (row) {
    e.preventDefault(); e.stopPropagation();
    const key = row.dataset.id;
    ldOpen(key);
    if (kind === "note") { if (typeof ntSend === "function") ntSend(e.dataTransfer.getData(LD_NOTE), key); }
    else if (e.dataTransfer.files && e.dataTransfer.files.length && typeof attachFiles === "function") attachFiles(key, e.dataTransfer.files);
    return;
  }
  const pane = kind === "note" && e.target.closest?.(".pane[data-pane]");
  if (pane) {
    e.preventDefault(); e.stopPropagation();
    pane.classList.remove("drop-file", "drop-note");
    if (typeof ntSend === "function") ntSend(e.dataTransfer.getData(LD_NOTE), pane.dataset.pane);
  }
}, true);

"use strict";
// The Inbox's core half. The Inbox entry and pane, desk, email draft cards, thread
// proposals and mail chips are the private desk add-on's (its renderer.js loads its page scripts):
// their `function`s replace the shims below (a later classic script's function declaration replaces the global), so
// with the add-on off every caller (app.js, chat.js, links.js, alerts.js, phone.js) sees no Inbox, no cards, no chips.
// Kept in core: the aquarium's weather and the mail app's sand beside the tank (themer.js extrasNow), which are not the project's.

let INBOX = null;           // the Inbox pane's key, set by the add-on (lib-desk.js INBOX_KEY); null = no pane is the Inbox
let mailCounts = null;      // snapshot().mail (app.js takeState); the add-on's mail chips read it
let aquaWeather = null;     // the snapshot's weather { sky, rain, storm, wind }, or null
let tankNeighbour = null;   // the snapshot's sideTank.floor { side, rise }: the mail app's sand beside ours, or null

function aquaTake(s) {
  if (s && s.fish && globalThis.CRAquarium) CRAquarium.setAssign(s.fish);   // config fish: the creature per agent
  if (s && globalThis.CRFiles) CRFiles.setMailApp(s.mailApp || null);        // the mail add-on's app: thread markers, links, its name
  const fl = s && s.sideTank && s.sideTank.floor;
  tankNeighbour = fl && (fl.side === "left" || fl.side === "right") && Number.isFinite(fl.rise) ? { side: fl.side, rise: fl.rise } : null;
  const w = s && s.weather;
  aquaWeather = w && [w.sky, w.rain].every(Number.isFinite) ? { sky: w.sky, rain: w.rain, storm: w.storm === true, wind: Number.isFinite(w.wind) ? w.wind : null } : null;
}

// ---------- shims the add-on replaces (keep each a `function` declaration: a const cannot be replaced) ----------

function isInbox() { return false; }            // k is the Inbox pane's key
function deskTake() { return false; }           // a new snapshot; true when the desk link was saved or removed
function inboxRestorable() { return false; }     // app.js start: a saved layout's Inbox pane may come back
function inboxEntryHtml() { return ""; }         // the entry pinned above the Lanes (Mac)
function inboxPaneHtml() { return ""; }          // the Inbox pane (Mac)
function inboxRefreshHead() {}                   // the open Inbox pane's head follows the entry
function inboxPick() {}                          // which tab a tap opens
function deskMount() {}                          // after every pane rebuild: the native view fills the Inbox pane
function deskSetStage(stage, html) { stage.innerHTML = html; } // app.js renderStage: replaces the panes
function deskOpenFromLink() {}                   // links.js: an inbox / thread / proposal deep link
function inboxPhoneCards() { return []; }        // phone.js: the Inbox card atop the list
function inboxPhonePane() { return ""; }         // phone.js: the Inbox pane full screen
function mailChipHtml() { return ""; }           // a lane row's mail chip
function edParseMarker() { return null; }        // chat.js: a reply's trailing [email-draft <mail>:<id>] line
function edCardHtml() { return ""; }             // chat.js: that draft's card

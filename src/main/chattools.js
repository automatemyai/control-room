"use strict";
// Reads over every lane's loaded transcript, for both doors (state-api.js): a page of chat history before a
// cursor (lib/paging.js), search across every chat (lib/search.js), the "While you were away" card (lib/away.js),
// and today's recap by lane (lib/recap.js; main feeds it every transcript item through item()).

const { pageItems } = require("../lib/paging");
const { searchChats } = require("../lib/search");
const { awayLines } = require("../lib/away");
const { createRecap, applyRecapItem, recapView } = require("../lib/recap");

const SAVE_EVERY_MS = 30 * 1000;

// deps: { keys: [agent keys, sidebar order], itemsOf(key), records, nameOf(key), lastSeen(), store, now? }
function createChatTools(d) {
  const now = d.now || Date.now;
  const recap = createRecap(d.store.get("recap"), now());
  let savedAt = 0, unsaved = false;

  function save(force) {
    if (!unsaved || (!force && now() - savedAt < SAVE_EVERY_MS)) return;
    d.store.set("recap", recap); savedAt = now(); unsaved = false;
  }

  return {
    // Every transcript item main parses, before the 1000-item cap.
    item(key, it) { if (applyRecapItem(recap, key, it)) { unsaved = true; save(false); } },
    flush() { save(true); },
    page: (key, before, count) => pageItems(d.itemsOf(key), before ?? null, count),
    search: (query) => searchChats(d.keys.map((key) => ({ key, items: d.itemsOf(key) })), query),
    away() {
      const lanes = d.keys.map((key) => ({ key, name: d.nameOf(key), items: d.itemsOf(key), status: (d.records[key] || {}).status }));
      return awayLines(lanes, d.lastSeen(), now());
    },
    today() {
      const names = Object.fromEntries(d.keys.map((k) => [k, d.nameOf(k)]));
      const working = Object.fromEntries(d.keys.filter((k) => (d.records[k] || {}).status === "working").map((k) => [k, true]));
      return recapView(recap, names, working, now());
    },
  };
}

module.exports = { createChatTools };

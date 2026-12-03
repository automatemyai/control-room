"use strict";
// Small JSON store in the app's userData folder: mute flags, agent states, the events-log offset,
// and UI settings. Writes are debounced and atomic (temp file + rename).

const fs = require("fs");
const path = require("path");

class Store {
  constructor(dir, defaults) {
    this.file = path.join(dir, "control-room-state.json");
    this.data = { ...defaults };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (saved && typeof saved === "object") this.data = { ...defaults, ...saved };
    } catch { /* first run or unreadable: defaults */ }
    this.timer = null;
  }

  get(key) { return this.data[key]; }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
  }

  flush() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error("store: could not save", e.message);
    }
  }
}

module.exports = { Store };

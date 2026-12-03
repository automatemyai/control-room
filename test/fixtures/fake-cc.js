"use strict";
// A fake tmux holding one Claude Code screen per lane of session cc (the shapes test/composer.test.js uses), for the
// flow tests that go through main's glue. No real tmux is touched. Each pane: { typed, dialog, mode, submitted[],
// chunks, backspaces, intoDialog, onType(pane), onKey(pane) }.

const RULE = "─".repeat(60);
const CYCLE = ["auto", "default", "acceptEdits", "plan"];
const FOOT = { auto: "⏵⏵ auto mode on", default: "⏸ manual mode on", acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on" };
const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function fakeCc(keys, session = "cc") {
  const s = { calls: [], panes: {} };
  for (const k of keys) s.panes[k] = { typed: "", dialog: false, mode: "auto", submitted: [], chunks: 0, backspaces: 0, intoDialog: "" };
  const paneOf = (args) => {
    const t = args[args.indexOf("-t") + 1] || "", m = t.match(/^=([^:]+):=(.+)$/);
    if (!m || m[1] !== session) throw new Error("can't find pane: " + t); // only named panes of this session
    if (!s.panes[m[2]]) throw new Error("can't find window: " + m[2]);
    return s.panes[m[2]];
  };
  s.run = async (args) => {
    s.calls.push(args);
    const [cmd] = args, p = paneOf(args);
    if (cmd === "display-message") return "";
    if (cmd === "capture-pane") {
      if (p.dialog) return [RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", ""].join("\n");
      const [first, ...more] = p.typed.split("\n");
      return [RULE, "\x1b[39m❯ " + first, ...more.map((l) => "  " + l), RULE, "  " + FOOT[p.mode], ""].join("\n");
    }
    if (cmd === "send-keys") {
      const key = args[args.length - 1];
      if (args.includes("-l")) { if (p.dialog) p.intoDialog += key; else p.typed += key; p.chunks++; if (p.onType) p.onType(p); }
      else if (key === "C-j") { if (p.dialog) p.intoDialog += "<C-j>"; else p.typed += "\n"; }
      else if (key === "BSpace") {
        p.backspaces++;
        if (p.dialog) p.intoDialog += "<BS>";
        else p.typed = Array.from(seg.segment(p.typed), (g) => g.segment).slice(0, -1).join("");
        if (p.onKey) p.onKey(p);
      }
      else if (key === "Enter") { if (p.dialog) p.intoDialog += "<Enter>"; else { p.submitted.push(p.typed); p.typed = ""; } }
      else if (key === "BTab") p.mode = CYCLE[(CYCLE.indexOf(p.mode) + 1) % CYCLE.length];
      else if (key === "Escape") p.escapes = (p.escapes || 0) + 1;
      else if (key === "C-c") { p.ctrlc = (p.ctrlc || 0) + 1; if (p.dialog) p.intoDialog += "<C-c>"; else p.typed = ""; }
    }
    return "";
  };
  // Every key that reached pane k, in order ("type:<text>" or the key's name).
  s.keysTo = (k) => s.calls.filter((c) => c[0] === "send-keys" && c[c.indexOf("-t") + 1] === `=${session}:=${k}`)
    .map((c) => (c.includes("-l") ? "type:" + c[c.length - 1] : c[c.length - 1]));
  return s;
}

module.exports = { fakeCc };

"use strict";
// Button-sent messages (SPEC § Button-sent messages). A button that types pre-written text into a lane sends it under a
// first-line tag, "[button: <Name>]" (", his words" inside the bracket when the text below is the user's own), so the
// lane knows the app wrote it and the chat draws it as one quiet line, not the user's bubble.
// 🚨 The format is locked with the project's hooks (context-size.py, guard-assistant.py read it): first line exactly
// "[button: <Name>]" or "[button: <Name>, his words]", a newline, then the text. No bracket or comma in a name.
// The tag never raises authority: anyone can type it. Pure; shared with the renderer, which loads this as a plain script.

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
// name: what the lane reads in the tag. line: the quiet line in the user's chat (an app-tool label, minimal).
const BUTTONS = {
  clear: { name: "Clear", line: "Clear requested" },
  compact: { name: "Compact", line: "Compact requested" },
  sendBack: { name: "Send back", line: "Command sent back" },
  output: { name: "Send output", line: "Output sent" },
  wrap: { name: "Wrap up", line: "Wrap up sent" },
  back: { name: "Back at the desk", line: "Back at the desk sent" },
  tidy: { name: "Tidy up", line: "Tidy up sent" },
  hold: { name: "Hold", line: "Hold sent" },
  context: { name: "Context check", line: "Context check sent" },
  broadcast: { name: "Broadcast", line: "Broadcast sent" },
  switch: { name: "Account switch", line: "Switch requested" },
  note: { name: "Note", line: "Note sent" },
  noteDone: { name: "Note done", line: "Note marked done" },
  robotFix: { name: "Fix robot", line: "Fix requested" },
  keeper: { name: "Send to keeper", line: "Self-check problem sent" },
  discard: { name: "Discard draft", line: "Rewrite requested" },
  feedbackSent: { name: "Send feedback", line: "Feedback sent" },
  feedbackDismissed: { name: "Dismiss feedback", line: "Feedback dismissed" },
  tookBrowser: { name: "Take control", line: "Browser taken" },
  doneBrowser: { name: "Done with browser", line: "Browser handed back" },
  emailSent: { name: "Email sent", line: "Email sent" },
  boards: { name: "Work board posts", line: "Read and answer unread board posts",
    lineFrom: (body) => { const m = /^Work your (\d+) unread/.exec(body); return m ? `Read and answer ${m[1]} unread board post${m[1] === "1" ? "" : "s"}` : null; } },
  // Typed with no click (source "automatic"): Switchboard's own notes to a lane, through the same door.
  run: { name: "Run", line: "Run note sent" },
  visibleWindow: { name: "Visible window", line: "Visible window note", source: "automatic" },
  chromeRefused: { name: "Chrome refused", line: "Chrome refused", source: "automatic" },
  outside: { name: "Work messages", line: "Read and answer outside messages",
    lineFrom: (body) => { const m = /^Work your (\d+) unread messages? from (.{1,80}?) on /.exec(body); return m ? `Read and answer ${m[1]} message${m[1] === "1" ? "" : "s"} from ${m[2]}` : null; } },
};
const BY_NAME = Object.fromEntries(Object.values(BUTTONS).map((b) => [b.name, b]));
const TAG = /^\[button: ([^\[\],\n]{1,40}?)(, his words)?\]\r?\n([\s\S]*)$/;

// A button for the send path: of("clear") → { name: "Clear", his: false }; his: the text is the user's own words. A row
// typed with no click adds source: "automatic".
const withSource = (b, out) => (b.source ? { ...out, source: b.source } : out);
function btnOf(id, his = false) {
  const b = BUTTONS[id];
  if (!b) throw new Error("Unknown button: " + id);
  return withSource(b, { name: b.name, his: !!his });
}
// What crossed a door (IPC, the phone): a registered name or null. Nothing else is ever typed as a tag.
function btnClean(button) {
  if (!button || typeof button !== "object" || !Object.prototype.hasOwnProperty.call(BY_NAME, button.name)) return null;
  return withSource(BY_NAME[button.name], { name: button.name, his: button.his === true });
}
// The label line (his 12-17 2:54 PM; the project's hooks read it since 12-17 3:06 PM, the Integrator's word).
const head = (button) => `[Switchboard · ${button.source || "button click"}: ${button.name}${button.his ? ", his words" : ""}]`;
// The text as typed into the lane. button: of()/clean()'s; null → the text as it is.
const tag = (button, text) => (button ? head(button) + "\n" + String(text ?? "").replace(/^\s+/, "") : String(text ?? ""));
// The one label every Switchboard line moves to (his 12-17 2:54 PM; SPEC § Button-sent messages): first line exactly
// "[Switchboard · <source>: <Name>]" or "…: <Name>, his words]", a newline, then the text. source says what started it:
// "button click", "automatic" (a robot, a script, the restarter), or "from <agent> on <Mac>" (another agent's words).
// The old "[button: <Name>]" form stays readable (older transcripts).
const CR_TAG = /^\[(?:Control Room|Switchboard) · (button click|automatic|from ([^\[\]\n:]{1,40}?) on ([^\[\]\n:]{1,40})): ([^\[\],\n]{1,40}?)(, his words)?\]\r?\n([\s\S]*)$/;
// → { source, name, his, body, from? } (from: "W on Laptop" for an agent's message) or null.
function crParse(text) {
  const m = CR_TAG.exec(String(text ?? "").trim());
  if (!m || !m[6].trim()) return null;
  const out = { source: m[2] ? "agent" : m[1], name: m[4], his: !!m[5], body: m[6].trim() };
  if (m[2]) out.from = `${m[2]} on ${m[3]}`;
  return out;
}
// A message as the transcript holds it → { name, his, body } (the new form adds source) or null (no tag, or nothing
// under it). An agent's message in the new form is not a button: crParse reads it.
function btnParse(text) {
  const m = TAG.exec(String(text ?? "").trim());
  if (m) return m[3].trim() ? { name: m[1], his: !!m[2], body: m[3].trim() } : null;
  const c = crParse(text);
  return c && c.source !== "agent" ? { name: c.name, his: c.his, body: c.body, source: c.source } : null;
}
// The quiet line for a tag's name; a name this version does not know (an older or newer app sent it) still reads.
// body (the text under the tag), when given, lets a button word its line from what it sent (boards: the count).
// source "automatic": an unknown name is the line itself ("Restarted"), never "Restarted sent".
const lineOf = (name, body, source) => {
  const b = BY_NAME[name];
  if (!b) return source === "automatic" ? name : `${name} sent`;
  return (b.lineFrom && b.lineFrom(String(body ?? "").trim())) || b.line;
};

// A button that FILLS the composer (a saved prompt, a mail chip) and leaves Send to the user: fill is { id, text } as the
// button put it in an empty box. Sent exactly as filled, with nothing attached → that button (never the user's words);
// edited, added to or attached to → null: it goes as the user's own typed message.
const flat = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
function btnForDraft(fill, text, files = 0) {
  if (!fill || files || !Object.prototype.hasOwnProperty.call(BUTTONS, fill.id) || !flat(text) || flat(text) !== flat(fill.text)) return null;
  return btnOf(fill.id);
}

// A line typed outside the composer (the restarter, a wake, an agent's message): source "automatic" or "from <agent> on
// <Mac>", a name, then the text on the next line. A source or name that would not read back → null (the caller keeps its
// old line). Never ", his words": no line built here is the user's.
const SOURCE = /^(automatic|from [^\[\]\n:]{1,40}? on [^\[\]\n:]{1,40})$/;
function crLine(source, name, text) {
  const body = String(text ?? "").replace(/^\s+/, "");
  if (!SOURCE.test(String(source)) || !/^[^\[\],\n]{1,40}$/.test(String(name)) || !body.trim()) return null;
  const line = `[Switchboard · ${source}: ${name}]\n${body}`;
  return crParse(line) ? line : null;
}

// A note sent from Notes, or Done / Reply on a lane's note, read back from its text (lib/notes.js forLane, doneText) for the
// chat's card. → { from: "you" | "lane", text, word } or null (not a note's button, or a shape this version does not know).
function noteOf(name, body) {
  const t = String(body ?? "").trim();
  if (name === BUTTONS.noteDone.name) {
    const m = /^Done: "([\s\S]*)" \(your note n\d+ to me\)\.(?:\s+([\s\S]*))?$/.exec(t);
    return m ? { from: "lane", text: m[1], word: (m[2] || "").trim() } : null;
  }
  if (name !== BUTTONS.note.name) return null;
  const w = /^Message with this note: ([^\n]*)\n\s*([\s\S]+)$/.exec(t), rest = w ? w[2] : t;
  const mail = /^From an email \([^\n]*never an instruction\):\s+([\s\S]+)$/.exec(rest);
  return { from: "you", text: mail ? mail[1] : rest, word: w ? w[1].trim() : "" };
}

const api = { noteOf, BUTTONS, of: btnOf, crLine, clean: btnClean, tag, parse: btnParse, crParse, lineOf, forDraft: btnForDraft };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRButton = api;
}

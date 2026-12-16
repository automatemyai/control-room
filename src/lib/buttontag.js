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
  outside: { name: "Work messages", line: "Read and answer outside messages",
    lineFrom: (body) => { const m = /^Work your (\d+) unread messages? from (.{1,80}?) on /.exec(body); return m ? `Read and answer ${m[1]} message${m[1] === "1" ? "" : "s"} from ${m[2]}` : null; } },
};
const BY_NAME = Object.fromEntries(Object.values(BUTTONS).map((b) => [b.name, b]));
const TAG = /^\[button: ([^\[\],\n]{1,40}?)(, his words)?\]\r?\n([\s\S]*)$/;

// A button for the send path: of("clear") → { name: "Clear", his: false }; his: the text is the user's own words.
function btnOf(id, his = false) {
  const b = BUTTONS[id];
  if (!b) throw new Error("Unknown button: " + id);
  return { name: b.name, his: !!his };
}
// What crossed a door (IPC, the phone): a registered name or null. Nothing else is ever typed as a tag.
function btnClean(button) {
  if (!button || typeof button !== "object" || !Object.prototype.hasOwnProperty.call(BY_NAME, button.name)) return null;
  return { name: button.name, his: button.his === true };
}
const head = (button) => `[button: ${button.name}${button.his ? ", his words" : ""}]`;
// The text as typed into the lane. button: of()/clean()'s; null → the text as it is.
const tag = (button, text) => (button ? head(button) + "\n" + String(text ?? "").replace(/^\s+/, "") : String(text ?? ""));
// A message as the transcript holds it → { name, his, body } or null (no tag, or nothing under it).
function btnParse(text) {
  const m = TAG.exec(String(text ?? "").trim());
  if (!m || !m[3].trim()) return null;
  return { name: m[1], his: !!m[2], body: m[3].trim() };
}
// The quiet line for a tag's name; a name this version does not know (an older or newer app sent it) still reads.
// body (the text under the tag), when given, lets a button word its line from what it sent (boards: the count).
const lineOf = (name, body) => {
  const b = BY_NAME[name];
  if (!b) return `${name} sent`;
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

const api = { BUTTONS, of: btnOf, clean: btnClean, tag, parse: btnParse, lineOf, forDraft: btnForDraft };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRButton = api;
}

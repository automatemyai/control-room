"use strict";
// What the move to the new identity says (SPEC "The move: the rows"): Settings › Updates on a Mac with a window, one
// row in the menu bar menu on a Mac with none, and the two questions asked before anything starts. Pure: main
// (main/movedoor.js) sends the answer in its snapshot, so the page and the menu draw the same words.

const MOVE_CONFIRM = { message: "Move this Mac to Switchboard?",
  detail: "Switchboard restarts, which takes about a minute. Your agents keep running and your settings come along. macOS will ask again for the permissions you gave it.",
  buttons: ["Move", "Cancel"] };
const BACK_CONFIRM = { message: "Go back to the old app?",
  detail: "The old app opens again with the settings it had before the move. Your agents keep running.",
  buttons: ["Go Back", "Cancel"] };

const STEPS = { check: "Checking this Mac…", download: "Downloading Switchboard…", verify: "Checking the download…", moving: "Moving. Switchboard restarts by itself." };
const MOVE = { act: "go", label: "Move" }, AGAIN = { act: "again", label: "Check Again" }, BACK = { act: "back", label: "Go Back" };

// offered: this Mac may start the move. step: a try under way ("download" with pct). error: why the last try stopped.
// said: main/move.js view(): { state: "taken" | "done" | "back", why?, stuck? }.
// → { line, note?, buttons: [{ act, label }], menu: { label, act | null } } | null (nothing to say on this Mac).
function moveView({ offered = false, step = "", pct = null, error = "", said = null } = {}) {
  if (step && STEPS[step]) {
    const line = step === "download" && Number.isFinite(pct) ? `Downloading Switchboard… ${pct}%` : STEPS[step];
    return { line, buttons: [], menu: { label: step === "moving" ? "Moving to Switchboard…" : line, act: null } };
  }
  if (said && said.state === "taken") {
    if (!said.stuck) return { line: "Finishing the move…", buttons: [], menu: { label: "Finishing the Move…", act: null } };
    return { line: "The move isn't finished.", note: said.why || "", buttons: [AGAIN, BACK], menu: { label: "Move Not Finished. Go Back…", act: "back" } };
  }
  if (!offered) return null;
  const why = error || (said && said.state === "back" ? said.why : "") || "";
  return { line: why || "Finish the new name on this Mac. It takes about a minute.", buttons: [why ? { ...MOVE, label: "Try Again" } : MOVE],
    menu: { label: why ? "Move Stopped. Try Again…" : "Move to Switchboard…", act: "go" } };
}

module.exports = { moveView, MOVE_CONFIRM, BACK_CONFIRM };

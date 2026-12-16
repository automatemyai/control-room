"use strict";
// The context ring's two notes messages (renderer/compact.js), in one place so the Mac's own Compact or Clear asked
// over the link (main/actions.js ringFromLink) sends exactly the words this Mac's ring sends. Plain strings, nothing read.
(function () {
// The Integrator's text (2026-11-10 9:00 AM CST: a peer's reply reaches a cleared session, its idle subscription does not); <lane> is the lane's letter, lowercase, or "integrator".
// Control Room's own runner (path set): its note path and its sign-off, nothing of a project's own rules.
const crClearNote = (p) => `Before you clear: if you're mid-task, finish the step in flight. Rewrite ${p} now, even if nothing changed, with line 1 'CURRENT TASK: …' ('CURRENT TASK: none' when no task is in progress: then you are not woken after the clear), then NEXT STEP, IN FLIGHT (each background job and sub-agent with its output file), OPEN QUESTIONS and UNSAVED WORK. Then reply only 'Ready to clear.' If you truly can't stop yet, reply 'Not ready:' and the reason in one line.`;
// { path: the row's clearNotePath or null, letter, name, key }
function clearNote({ path, letter, name, key } = {}) {
  if (path) return crClearNote(path);
  return `Before you clear: if you're mid-task, finish the step in flight. Update your context doc for anything you changed this session. Rewrite tmp/handoff/${String(letter || name || key).toLowerCase()}.md now, even if nothing changed (the clear refuses a note older than 10 minutes), with line 1 'CURRENT TASK: …' ('CURRENT TASK: none' when no task is in progress, backlog items aside: then it is not woken after the clear), then NEXT STEP, IN FLIGHT (each background job, sub-agent and browser with its output file, and each lane you're waiting on with the reply you expect; if you subscribed to a lane's idle notice, say to re-subscribe, because the clear drops it), CRONS (your scheduled jobs: they survive the clear and wake you themselves, so never list them under IN FLIGHT), OPEN ASKS, and UNCOMMITTED FILES. Then reply only 'Ready to clear.' If you truly can't stop yet, reply 'Not ready:' and the reason in one line.`;
}
// prep: config compactPrep, what the agent does before signing off (unset = save what must not be lost).
const compactNote = (prep) => `Before you compact: ${prep || "save anything from this session that must not be lost, wherever this project keeps its notes"}. Then reply only 'Ready to compact.' If you truly can't stop yet (risky half-done work, or a decision only I can make), reply 'Not ready:' and the reason in one line instead.`;

const api = { clearNote, compactNote };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRRing = api;
})();

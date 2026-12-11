"use strict";
// The pairing panel's page (pairpanel.html): this Mac's address and its code, the time left, then "Linked to <Mac>".
// Words shared with Settings › Devices come from lib-devices.js (CRLinkDevices).
{
const D = globalThis.CRLinkDevices;
const root = document.getElementById("pp");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let timer = null, primary = null;

function draw(html) {
  clearInterval(timer); timer = null;
  root.innerHTML = html;
  primary = root.querySelector("[data-primary]");
  if (primary) primary.focus({ focusVisible: false });
}

function ended(why) {
  clearInterval(timer); timer = null;
  const code = root.querySelector(".code"), left = root.querySelector(".left"), btn = root.querySelector("[data-act]");
  if (!code || !left || !btn) return;
  code.classList.add("gone");
  left.textContent = why;
  btn.textContent = "New Code"; btn.dataset.act = "again"; btn.classList.add("primary");
}

async function open() {
  const r = await window.pp.open().catch(() => null);
  if (!r || !r.ok) {
    draw(`<h1>Link a Mac</h1><p class="err">${esc((r && r.error) || "Couldn't open linking.")}</p><div class="foot end"><button class="btn" data-act="close" data-primary>Close</button></div>`);
    return;
  }
  draw(`<h1>Link a Mac</h1><p class="sub">On your other Mac: Settings › Devices › Enter a code…</p>
    <div class="label">This Mac's address</div><div class="host">${esc(r.host || "")}</div>
    <div class="code" aria-label="Linking code">${esc(D.shownCode(r.code))}</div>
    <div class="foot"><span class="left" aria-live="polite"></span><button class="btn" data-act="close" data-primary>Done</button></div>`);
  const left = root.querySelector(".left");
  const tick = () => {
    const line = D.leftLine(r.expiresAt, Date.now());
    if (line) left.textContent = line; else ended(D.EXPIRED);
  };
  timer = setInterval(tick, 1000);
  tick();
}

window.pp.onLinked((name) => draw(`<div class="done"><div class="tick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
  <h1>Linked to ${esc(name)}</h1><p class="sub">This Mac's agents now show there.</p></div>
  <div class="foot end"><button class="btn primary" data-act="close" data-primary>Done</button></div>`));
window.pp.onEnded(() => ended("This code was closed."));

root.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  if (b.dataset.act === "again") open(); else window.pp.close();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.pp.close();
  else if (e.key === "Enter" && primary && document.activeElement !== primary) primary.click();
});
open();
}

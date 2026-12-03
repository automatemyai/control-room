"use strict";
// Settings › Missive sidebar (SPEC "Missive and Control Room as one place", item 6), the Mac only: the address of his
// own Missive sidebar, to paste into Missive as a personal integration, with Copy, and Make a new key (the
// old address stops working). The address carries the key, so it is asked from main when the dialog opens and never
// kept on the page.

settingsSection({ id: "mailsidebar", label: "Missive sidebar", go: "data-missive-sidebar",
  html: () => (window.CR_PHONE ? "" : smRow("data-missive-sidebar", "Missive sidebar…", "", "Your own sidebar in Missive")),
  click(e) { if (e.target.closest("[data-missive-sidebar]")) showMissiveSidebar(); },
});

async function showMissiveSidebar() {
  const el = openOverlay(`<div class="run-title">Missive sidebar</div><div data-ms-body></div>`, null, "Missive sidebar");
  const body = el.querySelector("[data-ms-body]");
  let url = "";
  const draw = (r, msg, confirming) => {
    url = r && r.ok ? r.url : "";
    body.innerHTML = (url
      ? `<div class="run-quiet">In Missive open Settings → Integrations → Add integration → Custom iFrame, choose it for you only, and paste this address. It shows the open thread and the lanes that mention it. Its Note this email button adds a note to your notes here.</div>
        <input class="desk-input" type="text" readonly spellcheck="false" aria-label="Missive sidebar address" data-ms-url>`
      : `<div class="run-msg">${esc((r && r.error) || "Could not read the sidebar address.")}</div>`) +
      `<div class="run-msg" data-ms-msg>${esc(msg || "")}</div>` +
      (confirming
        ? `<div class="run-quiet">The address in Missive stops working. Paste the new one there afterwards.</div>
          <div class="confirm-actions"><button class="btn" data-ms-cancel>Cancel</button><button class="btn primary" data-ms-rotate-yes>Make a new key</button></div>`
        : `<div class="confirm-actions"><button class="btn" data-ms-close>Close</button><button class="btn" data-ms-rotate>Make a new key…</button>` +
          `${url ? `<button class="btn primary" data-ms-copy>Copy</button>` : ""}</div>`);
    const inp = body.querySelector("[data-ms-url]");
    if (inp) inp.value = url; // set as a value, never through markup
  };
  let r;
  try { r = await window.cr.mailSidebar(); } catch { r = null; }
  draw(r);
  el.onclick = async (e) => {
    if (e.target.closest("[data-ms-close]")) { closeOverlay(); return; }
    if (e.target.closest("[data-ms-copy]")) { copyText(url, e.target.closest("[data-ms-copy]")); return; }
    if (e.target.closest("[data-ms-rotate]")) { draw(r, "", true); return; }
    if (e.target.closest("[data-ms-cancel]")) { draw(r); return; }
    const yes = e.target.closest("[data-ms-rotate-yes]");
    if (yes && !yes.disabled) {
      yes.disabled = true;
      let n;
      try { n = await window.cr.mailSidebarRotate(); } catch { n = null; }
      if (n && n.ok) { r = n; draw(r, "New key made. Paste this address into Missive; the old one no longer works."); }
      else draw(r, (n && n.error) || "Could not make a new key.");
    }
  };
}

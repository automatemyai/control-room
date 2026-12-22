"use strict";
// Settings › Missive (SPEC "Missive and Control Room as one place", item 6), the Mac only: the address of his
// own Missive sidebar, to paste into Missive as a personal integration, with Copy, and Make a new key (the
// old address stops working). The address carries the key, so it is asked from main when the page opens and never
// kept on the page.

settingsSection({ id: "mailsidebar", label: "Missive sidebar", page: "Missive", head: "Control Room in Missive",
  html: () => (window.CR_PHONE ? "" : `<div class="sm-form" data-ms-body><div class="run-quiet">Loading…</div></div>`),
  fill: (el) => { const body = el.querySelector("[data-ms-body]"); if (body) ivMissiveSidebar(body); },
  click: () => "keep", // the page's own buttons (below)
});

// The page: the address (asked from main now), Copy, and Make a new key behind its own confirm.
async function ivMissiveSidebar(body) {
  let url = "";
  const draw = (r, msg, confirming) => {
    url = r && r.ok ? r.url : "";
    body.innerHTML = (url
      ? `<div class="run-quiet">Missive › Settings › Integrations › Custom iFrame (only you). Paste this address.</div>
        <input class="desk-input" type="text" readonly spellcheck="false" aria-label="Missive sidebar address" data-ms-url>`
      : `<div class="run-msg">${esc((r && r.error) || "Could not read the sidebar address.")}</div>`) +
      `<div class="run-msg" data-ms-msg>${esc(msg || "")}</div>` +
      (confirming
        ? `<div class="run-quiet">The old address stops working.</div>
          <div class="confirm-actions"><button class="btn" data-ms-cancel>Cancel</button><button class="btn primary" data-ms-rotate-yes>Make a new key</button></div>`
        : `<div class="confirm-actions"><button class="btn" data-ms-rotate>Make a new key…</button>` +
          `${url ? `<button class="btn primary" data-ms-copy>Copy</button>` : ""}</div>`);
    const inp = body.querySelector("[data-ms-url]");
    if (inp) inp.value = url; // set as a value, never through markup
  };
  let r;
  try { r = await window.cr.mailSidebar(); } catch { r = null; }
  if (!body.isConnected) return;
  draw(r);
  body.onclick = async (e) => {
    if (e.target.closest("[data-ms-copy]")) { copyText(url, e.target.closest("[data-ms-copy]")); return; }
    if (e.target.closest("[data-ms-rotate]")) { e.stopPropagation(); draw(r, "", true); return; } // the row left the DOM: Settings stays
    if (e.target.closest("[data-ms-cancel]")) { e.stopPropagation(); draw(r); return; }
    const yes = e.target.closest("[data-ms-rotate-yes]");
    if (yes && !yes.disabled && e.detail >= 1) {
      yes.disabled = true;
      let n;
      try { n = await window.cr.mailSidebarRotate(); } catch { n = null; }
      if (!body.isConnected) return;
      if (n && n.ok) { r = n; draw(r, "New key made. Update it in Missive."); }
      else draw(r, (n && n.error) || "Could not make a new key.");
    }
  };
}

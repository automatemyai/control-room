"use strict";
// The missive-inbox add-on's page half, steps (2) and (4): Settings › Inbox › Missive API
// token, the Mac only (the token is kept on the Mac). It saves through core's desk calls (window.cr.deskStatus /
// deskSetLink / deskClear); main answers them from this add-on's key.js. The token is never kept on the page: the box
// is emptied after Save, and Settings shows dots. Loaded once by renderer/addons.js when snapshot.addons lists it.

(function () {
  // Step (4): the Inbox entry, pane and phone card (page-inbox.js, its stylesheet before account.css like desk's).
  // Once loaded: take the latest snapshot, put back an Inbox pane start() had to drop, and redraw.
  const base = (location.protocol === "file:" ? "../addons/" : "/addons/") + "missive-inbox/";
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = base + "inbox.css";
  const before = document.querySelector('link[rel="stylesheet"][href$="account.css"]');
  if (before) before.before(css); else document.head.appendChild(css);
  let snap = null, loaded = false;
  function ready() {
    loaded = true;
    if (!snap) return;
    deskTake(snap);
    const L = crStartLayout;
    if (L && L.saved && Array.isArray(L.saved.panes) && L.saved.panes.includes(INBOX) && inboxRestorable() &&
        !panes.includes(INBOX) && panes.join("\n") === L.panes.join("\n")) { // only while nothing was opened since
      panes = L.saved.panes.filter((k) => byKey[k] || k === INBOX).slice(0, MAX_SPLITS);
      focusedId = panes.includes(L.saved.focused) ? L.saved.focused : panes[0] || null;
    }
    crStartLayout = null;
    render();
  }
  const page = document.createElement("script");
  page.src = base + "page-inbox.js";
  page.onload = () => ready();
  page.onerror = () => console.error("missive-inbox: could not load page-inbox.js");
  document.head.appendChild(page);
  window.crAddonReady = window.crAddonReady || {};
  window.crAddonReady["missive-inbox"] = (s) => { snap = s; if (loaded) ready(); };

  // Whether a token is saved: the latest snapshot's desk.set (core addons.js keeps it in crAddonSnap; main pushes one
  // after every Save or Remove).
  const isSet = () => !!(crAddonSnap && crAddonSnap.desk && crAddonSnap.desk.set);
  settingsSection({ id: "desk", label: "Inbox", value: () => (isSet() ? "Linked" : "Not set"),
    html: () => (window.CR_PHONE ? "" : smRow("data-mi-key", "Missive API token…", smCheck(isSet()), "Your own token from Missive: Settings → API") +
      smRow("data-mi-rules", "Missive rules…", "", "Clear and Snooze buttons, from rules you make in Missive")),
    click(e) { if (e.target.closest("[data-mi-key]")) show(); else if (e.target.closest("[data-mi-rules]")) rules(); },
  });

  // Step (6): each Clear or Snooze action's code word, the text the user's own Missive rule fires on. A button shows only
  // for an action config `missiveRules` names AND whose code word is saved here. Saved like the token; seen as dots.
  async function rules() {
    const el = openOverlay(`<div class="run-title">Missive rules</div>
      <div class="run-quiet">Missive's API can't clear or snooze for you, so each button posts a secret code word that a rule
      of yours acts on. In Missive, make a rule for each action with trigger <b>Post</b>, conditions <b>Username is
      Control Room</b> and <b>Content contains</b> your code word, and the action: Clear = remove from Inbox for you
      (also discard snooze), Snooze = snooze until that day. Make it as a personal rule, and as an organization rule too
      if you have shared threads. Paste the same code word here and add the action's name to <code>missiveRules</code>
      in your config. Control Room deletes its post after 6 seconds; anyone holding a code word can act on your inbox.</div>
      <div data-mi-rbody></div><div class="run-msg" data-mi-rmsg></div>
      <div class="confirm-actions"><button class="btn" data-mi-close>Close</button></div>`, null, "Missive rules");
    const body = el.querySelector("[data-mi-rbody]");
    const say = (m) => { const n = el.querySelector("[data-mi-rmsg]"); if (n) n.textContent = m || ""; };
    async function draw() {
      let st; try { st = await window.cr.inboxRuleStatus(); } catch { st = null; }
      if (!st || !st.ok) { body.innerHTML = `<div class="desk-msg">${esc((st && st.error) || "Couldn't read the rules.")}</div>`; return; }
      body.innerHTML = st.rules.map((r) => `<div class="mi-rule" data-mi-rule="${esc(r.action)}">
        <span class="mi-rule-t"><b>${esc(r.action === "clear" ? "Clear" : "Snooze: " + r.label)}</b>
        <span class="run-quiet">${esc(r.action)} · ${r.named ? "in config" : "not in config"}</span></span>
        ${r.set ? `<span class="desk-masked" aria-label="Saved code word, hidden">${esc(st.masked)}</span><button class="btn" data-mi-rclear>Remove</button>`
          : `<input class="desk-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Code word" aria-label="Code word for ${esc(r.action)}" data-mi-rinput><button class="btn" data-mi-rsave>Save</button>`}
      </div>`).join("");
    }
    await draw();
    el.onclick = async (e) => {
      if (e.target.closest("[data-mi-close]")) { closeOverlay(); return; }
      const row = e.target.closest("[data-mi-rule]");
      if (!row) return;
      const action = row.dataset.miRule;
      if (e.target.closest("[data-mi-rsave]")) {
        const inp = row.querySelector("[data-mi-rinput]");
        const r = await window.cr.inboxRuleSet(action, inp ? inp.value : "");
        if (inp) inp.value = "";
        say(r && r.ok ? "Saved." : (r && r.error) || "Could not save the code word.");
        if (r && r.ok) await draw();
      } else if (e.target.closest("[data-mi-rclear]")) {
        const r = await window.cr.inboxRuleClear(action);
        say(r && r.ok ? "Removed." : (r && r.error) || "Could not remove the code word.");
        if (r && r.ok) await draw();
      }
    };
  }

  async function show() {
    let st;
    try { st = await window.cr.deskStatus(); } catch { st = null; }
    if (!st || st.ok === false) st = { set: false, masked: null };
    const el = openOverlay(`<div class="run-title">Missive API token</div><div data-mi-body></div>`, null, "Missive API token");
    const body = el.querySelector("[data-mi-body]");
    const draw = (masked, msg) => {
      body.innerHTML = masked
        ? `<div class="run-quiet">Saved on this Mac in a file only your account can read. Control Room reads your Inbox and drafts with it, and never sends.</div>
          <div class="desk-masked" aria-label="Saved token, hidden">${esc(masked)}</div>
          <div class="run-msg" data-mi-msg>${esc(msg || "")}</div>
          <div class="confirm-actions"><button class="btn" data-mi-close>Close</button><button class="btn" data-mi-remove>Remove</button><button class="btn primary" data-mi-replace>Replace…</button></div>`
        : `<div class="run-quiet">In Missive, open Settings → API → Create a new token, then paste it here. Saved on this Mac in a file only your account can read.</div>
          <input class="desk-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Missive API token" aria-label="Missive API token" data-mi-input>
          <div class="run-msg" data-mi-msg>${esc(msg || "")}</div>
          <div class="confirm-actions"><button class="btn" data-mi-close>Cancel</button><button class="btn primary" data-mi-save>Save</button></div>`;
      body.querySelector("[data-mi-input]")?.focus();
    };
    draw(st.set ? st.masked : null);
    el.onclick = async (e) => {
      if (e.target.closest("[data-mi-close]")) { closeOverlay(); return; }
      if (e.target.closest("[data-mi-replace]")) { draw(null); return; }
      const save = e.target.closest("[data-mi-save]"), remove = e.target.closest("[data-mi-remove]");
      const say = (m) => { const n = body.querySelector("[data-mi-msg]"); if (n) n.textContent = m; };
      if (save && !save.disabled) {
        const inp = body.querySelector("[data-mi-input]");
        save.disabled = true;
        const r = await window.cr.deskSetLink(inp ? inp.value : "");
        if (inp) inp.value = "";
        if (r && r.ok) draw(r.masked, "Saved.");
        else { save.disabled = false; say((r && r.error) || "Could not save the token."); }
        return;
      }
      if (remove && !remove.disabled) {
        remove.disabled = true;
        const r = await window.cr.deskClear();
        if (r && r.ok) draw(null, "Removed.");
        else { remove.disabled = false; say((r && r.error) || "Could not remove the token."); }
      }
    };
  }

})();

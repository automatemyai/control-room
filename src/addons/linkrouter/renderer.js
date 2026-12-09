"use strict";
// Links out of the page (SPEC "Links"): a link's right-click menu (Mac), its long-press menu (phone), Settings › Laptop
// (Mac). A plain click
// opens through main (main.js openLink: in its Dia profile). Open on laptop goes to main's laptop.js, which only asks the
// laptop to open the link; Control Room never acts on the laptop otherwise.

(function () {
  // A link's right-click (SPEC "Links"), the Mac: Open (in its Dia profile, main.js openLink), Open on laptop
  // (laptop.js; set up in Settings › Laptop), Copy link.
  if (!window.CR_PHONE) {
    document.addEventListener("contextmenu", (e) => {
      const a = e.target.closest?.("a[href]");
      const url = a && /^https?:\/\//i.test(a.href) ? a.href : null;
      if (!url) return;
      e.preventDefault();
      closeMenu();
      menuEl = document.createElement("div"); menuEl.className = "menu"; menuEl.setAttribute("role", "menu");
      menuEl.innerHTML = `<button data-m="open">Open</button><button data-m="laptop">Open on laptop</button><hr><button data-m="copy">Copy link</button>`;
      placeMenu(e.clientX, e.clientY);
      menuEl.onclick = async (ev) => {
        const m = ev.target.closest("[data-m]")?.dataset.m;
        closeMenu();
        if (m === "open") window.open(url, "_blank");
        if (m === "copy") { const r = await window.cr.copy(url); showToast(r && r.ok ? "Link copied" : "Could not copy", null, 2500); }
        if (m === "laptop") laptopOpenToast(url);
      };
    });
  }

  // A link's long-press (SPEC "Links"), the phone: Copy link, Open on laptop (the Mac's laptop.js, through the phone's
  // signed-in door). A tap still opens the link; the tap that ends a long-press never does.
  if (window.CR_PHONE) {
    let timer = null, at = null, swallow = null;
    const linkOf = (t) => { const a = t.closest?.("a[href]"); return a && /^https?:\/\//i.test(a.href) ? a : null; };
    const stop = () => { clearTimeout(timer); at = null; };
    document.addEventListener("pointerdown", (e) => {
      clearTimeout(timer);
      const a = e.pointerType === "touch" && linkOf(e.target);
      if (!a) return;
      const p = at = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => { swallow = a; showPhoneLinkMenu(a.href, p.x, p.y); }, 500);
    }, true);
    document.addEventListener("pointermove", (e) => { if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) stop(); }, true);
    document.addEventListener("pointerup", stop, true);
    document.addEventListener("pointercancel", stop, true);
    // Ahead of app.js's document click (it would close the menu just opened) and of the link's own open.
    window.addEventListener("click", (e) => {
      if (!swallow) return;
      const hit = linkOf(e.target) === swallow;
      swallow = null;
      if (hit) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    document.addEventListener("contextmenu", (e) => { if (linkOf(e.target)) e.preventDefault(); });
  }
  function showPhoneLinkMenu(url, x, y) {
    closeMenu();
    menuEl = document.createElement("div"); menuEl.className = "menu"; menuEl.setAttribute("role", "menu");
    menuEl.innerHTML = `<button data-m="copy">Copy link</button><button data-m="laptop">Open on laptop</button>`;
    placeMenu(x, y);
    menuEl.onclick = async (ev) => {
      const m = ev.target.closest("[data-m]")?.dataset.m;
      if (!m) return;
      closeMenu();
      if (m === "copy") { const r = await window.cr.copy(url); showToast(r && r.ok ? "Link copied" : "Could not copy", null, 2500); }
      if (m === "laptop") laptopOpenToast(url);
    };
  }
  async function laptopOpenToast(url) {
    showToast("Opening on laptop…", null, 4000);
    const r = await window.cr.laptopOpen(url).catch(() => null);
    showToast(r && r.ok ? "Opened on laptop" : (r && r.error) || "Could not reach the laptop.", null, r && r.ok ? 2500 : 6000);
  }

  // Settings › Laptop: the user's laptop's name → the one line the user pastes in its Terminal (lib/laptop.js setupLine).
  // Every link → the laptop (main/linkrouter.js): the user's switch, and Link Router as this Mac's default browser.
  let laptopSt = { host: "", ready: false }, linksSt = { on: false, here: false };
  const laptopRead = () => Promise.all([
    window.cr.laptopStatus().then((r) => { if (r) laptopSt = r; }).catch(() => {}),
    window.cr.linksStatus().then((r) => { if (r && "on" in r) linksSt = r; }).catch(() => {}),
  ]);
  const linksState = () => (!linksSt.on ? "" : linksSt.here ? "✓ Here" : "✓ Away");
  if (!window.CR_PHONE) {
    laptopRead();
    settingsSection({ id: "laptop", label: "Laptop", value: () => (linksSt.on ? (linksSt.here ? "Links → laptop" : "Laptop away") : laptopSt.ready ? "Set up" : "Not set"),
      html: () => smRow("data-laptop-setup", "Open on laptop…", smCheck(laptopSt.ready), "Right-click a link → Open on laptop")
        + smRow(`data-links="toggle"${laptopSt.ready ? "" : " disabled"}`, "Send every link to the laptop", linksState(),
          "When the laptop is here (awake, this network), links you click on this Mac open there. Sign-ins and local addresses stay here.")
        + smRow(`data-links="default"${laptopSt.ready ? "" : " disabled"}`, "Make Link Router the default browser…", "", "Needed for links clicked outside Control Room. macOS asks you to confirm.")
        + smRow('data-links="restore"', "Give links back to the browser…", "", `${linksSt.browser && linksSt.browser !== "Safari" ? `${linksSt.browser} (Safari when ${linksSt.browser} is not installed)` : "Safari"} becomes the default browser again. macOS asks you to confirm.`),
      // Sync, so "keep" reaches the menu (an async click returned a promise and the menu closed); the calls run after.
      click(e) {
        if (e.target.closest("[data-laptop-setup]")) { showLaptopSetup(); return; }
        const b = e.target.closest("[data-links]");
        if (!b || b.disabled) return "keep";
        if (b.dataset.links === "toggle") {
          window.cr.linksSet(!linksSt.on).catch(() => null).then((r) => {
            if (r && "on" in r) linksSt = r;
            b.querySelector(".sm-s").textContent = linksState();
          });
          return "keep";
        }
        b.disabled = true;
        window.cr.linksDefault(b.dataset.links === "default").catch(() => null).then((r) => {
          b.disabled = false;
          showToast(r && r.ok ? (b.dataset.links === "default" ? "Link Router is the default browser" : "Links go straight to the browser again") : (r && r.error) || "macOS did not change it.", null, 4000);
        });
        return "keep";
      },
    });
  }
  function showLaptopSetup() {
    const el = openOverlay(`<div class="run-title">Open on laptop</div><div data-lt-body></div>`, null, "Open on laptop");
    const body = el.querySelector("[data-lt-body]");
    let line = "";
    const ask = (msg) => {
      body.innerHTML = `<div class="run-quiet">On the laptop, turn on System Settings › General › Sharing › Remote Login (only your user). Its name is shown there, like Sams-MacBook-Air.local.</div>
        <div class="run-quiet">This is a trust link: this Mac can then reach the laptop. Control Room uses its own key, and the laptop lets that key open web links and nothing else.</div>
        <input class="desk-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Laptop name" aria-label="Laptop name" data-lt-host value="${esc(laptopSt.host || "")}">
        <div class="run-msg" data-lt-msg>${esc(msg || "")}</div>
        <div class="confirm-actions">${laptopSt.host ? `<button class="btn" data-lt-forget>Forget laptop</button>` : ""}<button class="btn" data-lt-close>Cancel</button><button class="btn primary" data-lt-save>Next</button></div>`;
      body.querySelector("[data-lt-host]")?.focus();
    };
    const showLine = () => {
      body.innerHTML = `<div class="run-quiet">Paste this in Terminal on the laptop, once. It ends with "Open on laptop: ready". The first link may ask on the laptop to let it control Dia: allow it.</div>
        <pre class="lt-line">${esc(line)}</pre>
        <div class="confirm-actions"><button class="btn" data-lt-change>Change laptop</button><button class="btn" data-lt-close>Done</button><button class="btn primary" data-lt-copy>Copy line</button></div>`;
    };
    // Already set up (ruled 2:47 PM CST 11-19, "didn't give a code"): straight to the line, the name one tap away.
    const lineFor = async (host) => {
      const r = await window.cr.laptopSetup(host).catch(() => null);
      if (r && r.ok) { line = r.line; await laptopRead(); showLine(); return null; }
      return (r && r.error) || "Could not set it up.";
    };
    if (laptopSt.ready && laptopSt.host) { body.innerHTML = `<div class="run-quiet">Making the line…</div>`; lineFor(laptopSt.host).then((err) => { if (err) ask(err); }); }
    else ask("");
    el.onclick = async (e) => {
      if (e.target.closest("[data-lt-change]")) { ask(""); return; }
      if (e.target.closest("[data-lt-close]")) { closeOverlay(); return; }
      if (e.target.closest("[data-lt-copy]")) { copyText(line, e.target.closest("[data-lt-copy]")); return; }
      if (e.target.closest("[data-lt-forget]")) { await window.cr.laptopForget(); await laptopRead(); ask("Forgotten. Remove the key from the laptop's ~/.ssh/authorized_keys to end the link there too."); return; }
      const save = e.target.closest("[data-lt-save]");
      if (save && !save.disabled) {
        save.disabled = true;
        const err = await lineFor(body.querySelector("[data-lt-host]")?.value || "");
        if (err) { save.disabled = false; body.querySelector("[data-lt-msg]").textContent = err; }
      }
    };
  }

})();

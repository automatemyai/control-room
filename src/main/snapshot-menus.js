"use strict";
// Dev snapshot of every menu, popover, sheet and dialog side by side (CR_SNAPSHOT_MENUS=1 with CR_SNAPSHOT): one gallery
// page laid over the app, built from the real class names with made-up rows, the Mac's surfaces in the left column and the
// phone's (phone.css loaded, a .phone wrapper) on the right. Every theme in each mode it supports: menus-<id>-<mode>.png.
// One row in each surface is forced to :hover (the DevTools protocol), so the highlight shows. Nothing is clicked.
// The markup is a copy: a surface's builder can drift from it; this checks style (radius, surface, ring, rows, hover).

const { nativeTheme } = require("electron");
const { THEMES } = require("../lib/themes");

const SURFACES = [
  ["Row menu (right-click a lane)", `<div class="menu mg-static" role="menu"><button>Open<kbd>Click</kbd></button><button data-mg-hover>Open in split<kbd>⌘ Click</kbd></button><hr><button>Mark as unread</button><button>Mute</button></div>`],
  ["Model menu", `<div class="menu mg-static" role="menu"><button>Opus</button><button data-mg-hover>Sonnet<kbd>✓</kbd></button><button>Haiku</button><hr><div class="menu-note">Restarts the lane when it is idle; held messages wait.</div></div>`],
  ["+ menu", `<div class="menu plus-menu mg-static" role="menu"><div class="pm-pane"><button class="pm-row" data-mg-hover><span class="pm-tile">+</span><span class="pm-t"><b>Files</b><span>Attach from this Mac</span></span></button><button class="pm-row"><span class="pm-tile">▢</span><span class="pm-t"><b>Screenshots</b><span>The newest few</span></span></button><button class="pm-row"><span class="pm-tile">/</span><span class="pm-t"><b>Commands</b><span>Slash commands</span></span></button></div></div>`],
  ["Send popover", `<div class="send-pop mg-static"><button data-mg-hover>Send now</button><button>Send when free</button></div>`],
  ["Prompt card › More", `<div class="ask-menu mg-static"><button class="ask-menu-item" data-mg-hover>Always allow</button><button class="ask-menu-item">Allow for this session</button><button class="ask-menu-item" disabled>Edit first</button></div>`],
  ["Account menu", `<div class="acct-menu mg-static"><button data-mg-hover>Switch when idle</button><button>Sign out</button></div>`],
  ["Browser picture menu", `<div class="bv-menu mg-static"><button data-mg-hover>Paste</button></div>`],
  ["Note menu", `<div class="nt-sheet nt-pop mg-static" style="display:block;pointer-events:auto"><div class="nt-sheet-in mg-static"><div class="nt-sheet-head"><span class="nt-sheet-lab">Due</span><span class="nt-txt">Call the plumber back</span></div><div class="nt-rows"><button data-mg-hover>Tomorrow</button><button>Next week</button><button class="nt-red">Delete</button></div></div></div>`],
  ["Compact confirm", `<div class="menu confirm mg-static" role="dialog"><p><b>Compact A?</b></p><p class="cc-sub">It keeps a summary and frees room.</p><div class="confirm-actions"><button class="btn" data-mg-hover>Cancel</button><button class="btn primary">Compact</button></div></div>`],
  ["Broadcast replies", `<div class="bcpop mg-static" style="width:340px"><div class="bcpop-head"><b>Replies</b><span>3 of 5</span></div><div class="bcpop-body"><div class="bcpop-sec">NEEDS YOU</div><button class="bcpop-line" data-mg-hover><span>B</span><span>Asked about the deploy</span><span class="chev">›</span></button><div class="bcpop-row ok">✓ C · Cleared</div></div></div>`],
  ["Connectors sheet", `<div id="conn-sheet" class="mg-host"><div class="cs-sheet mg-static" style="width:340px"><div class="cs-head"><span class="cs-title">Connectors</span></div><div class="cs-list"><div class="cs-row"><span class="cs-mark">●</span><span class="cs-name">Drive<span class="cs-detail">Connected</span></span></div><div class="cs-row down"><span class="cs-mark">●</span><span class="cs-name">Mail<span class="cs-detail">Needs sign-in</span></span></div></div></div></div>`],
  ["Update dialog", `<div id="upd-modal" class="mg-host"><div class="um-card mg-static"><div class="um-t">Update ready</div><div class="um-sub">Restart to use the new version. Drafts are kept.</div><div class="um-acts"><button class="um-later" data-mg-hover>Later</button><button class="ub-go um-go">Update</button></div></div></div>`],
];

// Runs in the renderer (stringified): the gallery over the app.
function build(surfaces) {
  document.getElementById("mg")?.remove();
  for (const href of ["../phone/phone.css", "../phone/extras.css"]) {
    if (!document.querySelector(`link[data-mg="${href}"]`)) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; l.dataset.mg = href; document.head.appendChild(l); }
  }
  if (!document.getElementById("mg-css")) {
    const s = document.createElement("style"); s.id = "mg-css";
    s.textContent = `#mg { position: fixed; inset: 0; z-index: 2000; overflow: auto; background: var(--bg); color: var(--fg); display: grid; grid-template-columns: 1fr 420px; gap: 0; font: 13px/18px var(--sans); }
#mg .mg-col { padding: 16px 20px; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 18px 20px; align-content: start; }
#mg .mg-col.phone { grid-template-columns: 1fr; border-left: 1px solid var(--line); }
#mg .mg-cell { position: relative; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
#mg .mg-cell > i { font-style: normal; font-size: 11px; color: var(--faint-text); }
#mg .mg-col.phone .mg-cell { align-items: stretch; }
#mg .mg-static { position: relative !important; inset: auto !important; left: auto !important; right: auto !important; top: auto !important; bottom: auto !important; transform: none !important; animation: none !important; z-index: 0 !important; max-height: none !important; }
#mg .mg-host { position: relative; } #mg .ask-menu.mg-static, #mg .acct-menu.mg-static { min-width: 200px; }`;
    document.head.appendChild(s);
  }
  const root = document.createElement("div"); root.id = "mg";
  const col = (phone) => `<div class="mg-col${phone ? " phone" : ""}">${surfaces.map(([n, h]) => `<div class="mg-cell"><i>${n}${phone ? " · phone" : ""}</i>${h}</div>`).join("")}</div>`;
  root.innerHTML = col(false) + col(true);
  document.body.appendChild(root);
  return true;
}

async function runMenuSteps({ win, wait, shot, errors }) {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  await js(`closeMenu(); document.documentElement.style.background = "var(--side)"; true`);
  const dbg = wc.debugger;
  try { dbg.attach("1.3"); } catch (e) { errors.push("debugger: " + e.message); }
  const hover = async () => {
    try {
      await dbg.sendCommand("DOM.enable"); await dbg.sendCommand("CSS.enable");
      const { root } = await dbg.sendCommand("DOM.getDocument", { depth: -1 });
      const { nodeIds } = await dbg.sendCommand("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-mg-hover]" });
      for (const nodeId of nodeIds) await dbg.sendCommand("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    } catch (e) { errors.push("hover: " + e.message); }
  };
  const only = String(process.env.CR_SNAPSHOT_MENU_THEMES || "").split(",").filter(Boolean);
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    for (const t of THEMES) {
      if (!t.modes.includes(mode) || (only.length && !only.includes(t.id))) continue;
      try {
        await js(`Themer.apply(${JSON.stringify(t.id)}); (${build})(${JSON.stringify(SURFACES)})`);
        await wait(400); await hover(); await wait(150);
        // The page only captures the viewport: one frame per screenful, scrolled (frame 1 keeps the old name).
        const [sh, ch] = await js(`[document.getElementById("mg").scrollHeight, document.getElementById("mg").clientHeight]`);
        const frames = Math.max(1, Math.ceil(sh / ch));
        for (let f = 0; f < frames; f++) {
          await js(`document.getElementById("mg").scrollTop = ${f * ch}; true`);
          await wait(120);
          await shot(`menus-${t.id}-${mode}${f ? "-" + (f + 1) : ""}.png`);
        }
      } catch (e) { errors.push(`${t.id}-${mode}: ` + e.message); }
    }
  }
  try { dbg.detach(); } catch { /* not attached */ }
  await js(`document.getElementById("mg")?.remove(); true`);
  nativeTheme.themeSource = "system";
}

module.exports = { runMenuSteps, SURFACES };

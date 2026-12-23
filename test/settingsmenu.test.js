"use strict";
// The Settings menu's groups, order and row values (src/lib/settingsmenu.js), and that every registered section has
// a place in a group and a line icon (src/renderer/settings-menu.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const S = require("../src/lib/settingsmenu");

const ALL = ["account", "agents", "claudeapp", "claudeupdates", "usage", "alerts", "appearance", "appicon", "shortcuts", "lanepower", "updates", "about", "folders", "devices", "mac", "devservers", "browsers", "desk", "mailsidebar", "sidetank", "phone", "laptop", "selfcheck"];

test("layout: most-used first, in groups; what this door lacks is left out and an empty group dropped", () => {
  assert.deepEqual(S.layout(ALL), [
    { label: "Claude", ids: ["account", "agents", "claudeapp", "claudeupdates", "usage"] },
    { label: "General", ids: ["appearance", "alerts", "shortcuts", "lanepower", "updates", "about"] },
    { label: "Your Mac", ids: ["mac", "devservers", "browsers", "folders", "selfcheck"] },
    { label: "Devices", ids: ["devices", "laptop"] },
    { label: "Integrations", ids: ["mail"] },
  ]);
  // The phone: no mail page, Phone or Quit and restart, so those groups go; its own Macs page is the Devices group.
  assert.deepEqual(S.layout(["mac", "appearance", "alerts", "usage", "account", "claudeapp", "macs"]), [
    { label: "Claude", ids: ["account", "claudeapp", "usage"] },
    { label: "General", ids: ["appearance", "alerts"] },
    { label: "Your Mac", ids: ["mac"] },
    { label: "Devices", ids: ["macs"] },
  ]);
  // One page for one thing: any mail section lists the one mail page, and App icon alone still lists Appearance.
  assert.deepEqual(S.layout(["sidetank"]), [{ label: "Integrations", ids: ["mail"] }]);
  assert.deepEqual(S.layout(["mailsidebar", "desk"]), [{ label: "Integrations", ids: ["mail"] }]);
  assert.deepEqual(S.partsOf("mail", ["sidetank", "desk"]), ["desk", "sidetank"], "parts keep the page's order");
  assert.deepEqual(S.partsOf("appearance", ["appearance", "appicon"]), ["appearance", "appicon"]);
  assert.deepEqual(S.partsOf("alerts", ["alerts"]), ["alerts"]);
  assert.equal(S.pageOf("desk"), "mail"); assert.equal(S.pageOf("appicon"), "appearance"); assert.equal(S.pageOf("mac"), "mac");
  for (const k of Object.keys(S.PAGES)) for (const id of S.PAGES[k].parts) if (S.PAGES[k].named !== "sections" && S.PAGES[k].heads[id] === undefined) assert.equal(id, k, "only a page's own first section goes without a heading");
  // An add-on's page: core words nothing on it (no name, no heading); its sections do (each add-on's own test).
  assert.deepEqual([S.PAGES.mail.label, S.PAGES.mail.heads], [undefined, {}]);
  // Signed out of Claude: the account row is gone, Today by lane stays.
  assert.deepEqual(S.layout(["usage"]), [{ label: "Claude", ids: ["usage"] }]);
  assert.deepEqual(S.layout([]), []);
  assert.deepEqual(S.layout(undefined), []);
  assert.deepEqual(S.layout(["nonsense"]), []);
});

test("account value: whose plan and the session meter, else the week's, else just who", () => {
  assert.equal(S.accountValue("me@", [{ label: "Session · 5 hr", pct: 41.6 }, { label: "Week", pct: 80 }]), "me@ · 42%");
  assert.equal(S.accountValue("me@", [{ label: "Week", pct: 7 }]), "me@ · 7%");
  assert.equal(S.accountValue("work@", []), "work@");
  assert.equal(S.accountValue("work@", undefined), "work@");
  assert.equal(S.accountValue("", [{ pct: 3 }]), "3%");
  assert.equal(S.accountValue(null, null), "");
});

test("alerts value: On when every kind is, Off when none, else how many", () => {
  const keys = ["a", "b", "c"];
  assert.equal(S.alertsValue({}, keys), "On"); // absent = on
  assert.equal(S.alertsValue({ a: true, b: undefined, c: true }, keys), "On");
  assert.equal(S.alertsValue({ a: false, b: false, c: false }, keys), "Off");
  assert.equal(S.alertsValue({ b: false }, keys), "2 of 3");
  assert.equal(S.alertsValue(null, keys), "On");
  assert.equal(S.alertsValue({}, []), "");
});

test("appearance value: the theme's name, with Light or Dark only when picked and the theme has both", () => {
  const sand = { name: "Sand", modes: ["light", "dark"] }, midnight = { name: "Midnight", modes: ["dark"] };
  assert.equal(S.appearanceValue(sand, "system"), "Sand");
  assert.equal(S.appearanceValue(sand, ""), "Sand");
  assert.equal(S.appearanceValue(sand, "dark"), "Sand · Dark");
  assert.equal(S.appearanceValue(sand, "light"), "Sand · Light");
  assert.equal(S.appearanceValue(midnight, "dark"), "Midnight");
  assert.equal(S.appearanceValue(null, "dark"), "");
});

test("an add-on that could not turn on gets one plain line with its reason; none off, or a bad row, gives none", () => {
  assert.deepEqual(S.addonsOffLines([]), []);
  assert.deepEqual(S.addonsOffLines(undefined), []);
  assert.deepEqual(S.addonsOffLines([{ name: "<b>", why: "x" }, null, { why: "x" }]), []);
  assert.deepEqual(S.addonsOffLines([{ name: "robots", why: "config unset: browsersDir, project" }, { name: "flush", why: "conflicts with other-flush" }, { name: "gone", why: "no valid manifest" }]), [
    "The robots add-on is off: the settings file does not set browsersDir, project.",
    "The flush add-on is off: it cannot run beside other-flush, which is listed first.",
    "The gone add-on is off: its folder or manifest is missing or broken.",
  ]);
  // The loader's own reasons are the ones worded here.
  const A = require("../src/main/addons");
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-addons-off-"));
  fs.mkdirSync(path.join(dir, "aa")); fs.writeFileSync(path.join(dir, "aa", "manifest.json"), JSON.stringify({ name: "aa", needs: ["thing"] }));
  fs.mkdirSync(path.join(dir, "bb")); fs.writeFileSync(path.join(dir, "bb", "manifest.json"), JSON.stringify({ name: "bb", conflicts: ["cc"] }));
  fs.mkdirSync(path.join(dir, "cc")); fs.writeFileSync(path.join(dir, "cc", "manifest.json"), JSON.stringify({ name: "cc" }));
  assert.deepEqual(S.addonsOffLines(A.resolve(["aa", "bb", "cc", "dd"], {}, dir).off), [
    "The aa add-on is off: the settings file does not set thing.",
    "The cc add-on is off: it cannot run beside bb, which is listed first.",
    "The dd add-on is off: its folder or manifest is missing or broken.",
  ]);
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.match(menu, /<div class="sm-nomatch" hidden>No match<\/div>` \+ smOff\(\) \+ `<\/nav>`/, "the window's nav draws the line");
  assert.match(fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8"), /addonsOff: ADDONS_NOW\.off/, "main sends the reasons");
});

test("every registered Settings section has a group and a line icon, and every group id is registered", () => {
  const dir = path.join(__dirname, "../src/renderer");
  const ids = new Set();
  const addonDir = path.join(dir, "..", "addons");
  const files = [...fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => path.join(dir, f)),
    ...fs.readdirSync(addonDir).flatMap((n) => fs.existsSync(path.join(addonDir, n, "renderer.js"))   // an add-on's renderer.js and the page-*.js it loads
      ? fs.readdirSync(path.join(addonDir, n)).filter((f) => f === "renderer.js" || /^page-.*\.js$/.test(f)).map((f) => path.join(addonDir, n, f)) : [])];
  files.push(path.join(dir, "..", "phone", "macs.js")); // the phone's own section (Settings › Macs)
  for (const f of files) {
    for (const m of fs.readFileSync(f, "utf8").matchAll(/settingsSection\(\{\s*id: "(\w+)"/g)) ids.add(m[1]);
  }
  const grouped = S.GROUPS.flatMap((g) => g.ids);
  assert.deepEqual([...new Set([...ids].map(S.pageOf))].sort(), [...grouped].sort(), "every section is drawn on a page that is in a group");
  assert.equal(new Set(grouped).size, grouped.length, "no id in two groups");
  const menu = fs.readFileSync(path.join(dir, "settings-menu.js"), "utf8");
  const icons = /const SM_ICON = \{([\s\S]*?)\n\};/.exec(menu)[1];
  for (const id of grouped) assert.match(icons, new RegExp(`\\n  ${id}: '<`), `${id} has a line icon`);
});

test("Other browsers gets core's own Settings row only while the robots add-on is off and there is one to list", () => {
  assert.equal(S.browsersHome([], 1), true);
  assert.equal(S.browsersHome(["flush", "linkrouter"], 3), true);
  assert.equal(S.browsersHome(["robots"], 3), false, "the robots add-on's page lists them");
  assert.equal(S.browsersHome([], 0), false, "nothing to list: no row");
  assert.equal(S.browsersHome(undefined, 2), false, "no snapshot yet: no row");
  assert.equal(S.browsersHome(null, 2), false);
  const bv = fs.readFileSync(path.join(__dirname, "../src/renderer/browserview.js"), "utf8");
  assert.match(bv, /settingsSection\(\{ id: "browsers", label: "Other browsers", value: \(\) => String\(bvOthersCount\(\)\),\n  html: \(\) => \(bvOthersHome\(\) \? bvOthersRows\(\[\]\) : ""\) \}\)/, "the row is the same rows, with no robot rows to claim any");
  assert.match(bv, /function bvOthersHtml\(robots\) \{ const rows = bvOthersRows\(robots\); return rows \? `<div class="rb-group">Other browsers<\/div>` \+ rows : ""; \}/, "the add-on's page keeps its heading over the same rows");
  assert.match(bv, /open\.closest\("\.settings-menu"\) && typeof closeMenu === "function"\) closeMenu\(\); bvOpen\(/, "Watch from Settings closes the menu, then enlarges");
  const robots = fs.readFileSync(path.join(__dirname, "../src/addons/robots/renderer.js"), "utf8");
  assert.match(robots, /let html = bvOthersHtml\(r\.robots\);/, "the robots page still draws them itself");
});

test("Phone: a Mac with no phone address says Not set up, never On", () => {
  const S = require("../src/lib/settingsmenu.js");
  assert.equal(S.phoneValue(false, true), "Not set up");
  assert.equal(S.phoneValue(false, false), "Not set up");
  assert.equal(S.phoneValue(true, true), "On");
  assert.equal(S.phoneValue(true, false), "Off");
  assert.equal(S.phoneValue(undefined, true), "On"); // before the first snapshot
  assert.match(S.PHONE_UNSET, /Ask your keeper/);
  const fs = require("node:fs"), path = require("node:path");
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/pairing.js"), "utf8");
  assert.match(page, /if \(typeof phoneSet !== "undefined" && !phoneSet\) return `<div class="sm-note" data-phone-unset>/);
  assert.match(fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8"), /phoneSet: !!CONFIG\.phoneHost\(\)/);
  assert.match(fs.readFileSync(path.join(__dirname, "../README.md"), "utf8"), /"put it on my phone"/);
});

test("alert rows: a kind whose add-on is off has no row; the words for an agent come from the settings file", () => {
  const lane = { one: "lane", many: "lanes", a: "a lane" };
  // His Mac (flush + desk on, lane / lanes): today's six rows, word for word.
  assert.deepEqual(S.alertRows(["robots", "flush", "desk"], lane), [
    ["alertStuck", "Flush delayed", ""],
    ["alertDone", "Flush done", ""],
    ["alertNeeds", "A lane needs you", ""],
    ["alertWaiting", "A lane waits an hour", ""],
    ["alertNotify", "A lane notifies you", ""],
    ["alertProposal", "A thread agent asks you", ""],
  ]);
  // A Mac with no add-ons: the two core kinds, in the neutral words.
  assert.deepEqual(S.alertRows([], { one: "agent", many: "agents", a: "an agent" }), [["alertNeeds", "An agent needs you", ""], ["alertWaiting", "An agent waits an hour", ""], ["alertNotify", "An agent notifies you", ""]]);
  assert.deepEqual(S.alertRows(null, null).map((r) => r[0]), ["alertNeeds", "alertWaiting", "alertNotify"]);
  assert.deepEqual(S.alertRows(["flush"], lane).map((r) => r[0]), ["alertStuck", "alertDone", "alertNeeds", "alertWaiting", "alertNotify"]);
  assert.deepEqual(S.alertRows(["desk"], lane).map((r) => r[0]), ["alertNeeds", "alertWaiting", "alertNotify", "alertProposal"]);
  // A Mac whose lanes watchdog reports a sign-out (config watchdogDir): one more row, last.
  assert.deepEqual(S.alertRows(["desk"], lane, true).slice(-1), [["alertSignedOut", "Signed out", ""]]);
  // Every row's setting is one main sends by (lib/alerts.js KINDS), and the page reads its rows from here alone.
  const kinds = require("../src/lib/alerts").KINDS.map((k) => k.setting);
  for (const [k] of S.alertRows(["flush", "desk"], lane, true)) assert.ok(kinds.includes(k), k);
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.equal((page.match(/smAlertRows\(\)\.map/g) || []).length, 2);
  assert.doesNotMatch(page, /Flush delayed|needs you|notifies you/);
});

test("Alerts: with nowhere to send (no phone address, this Mac's notifications off) the row says Off and the page is one switch", () => {
  assert.equal(S.alertsValue({}, ["a", "b"], false), "Off");
  assert.equal(S.alertsValue({}, ["a", "b"], false, false), "Off");
  assert.equal(S.alertsValue({}, ["a", "b"], false, true), "On", "this Mac's notifications on");
  assert.equal(S.alertsValue({ a: false }, ["a", "b"], false, true), "1 of 2");
  assert.equal(S.alertsValue({}, ["a", "b"], true), "On");
  assert.equal(S.alertsValue({}, ["a", "b"], undefined), "On"); // before the first snapshot, and on the phone
  assert.deepEqual([S.alertsLive(false, false), S.alertsLive(false, true), S.alertsLive(true, false), S.alertsLive(undefined, false)], [false, true, true, true]);
  assert.deepEqual(S.ALERT_WORDS, { mac: "Notifications on this Mac", kinds: "Alert me when", quiet: "Quiet hours", from: "From", to: "To" });
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.match(page, /alertsValue\(settings, smAlertRows\(\)\.map\(\(\[k\]\) => k\), typeof phoneSet === "undefined" \|\| phoneSet, smAlertMac\(\)\)/);
  assert.match(page, /if \(!smAlertsLive\(\)\) return door;/, "no kind or quiet-hours switch that sends nothing");
  assert.match(page, /const smAlertMac = \(\) => !window\.CR_PHONE && settings\.macNotify === true;/, "the Mac's own switch is the Mac's alone");
  assert.match(page, /q\.on \? smTimeRow\("quietFrom", W\.from, q\.from\) \+ smTimeRow\("quietTo", W\.to, q\.to\) : ""/, "From and To only while quiet hours are on");
});

test("quit and restart: unset or unknown = keep + resume; the row's value names the pair", () => {
  assert.deepEqual(S.powerPick(undefined), { whenQuit: "keep", afterRestart: "resume" });
  assert.deepEqual(S.powerPick({ lanesWhenQuit: "nonsense", lanesAfterRestart: 3 }), { whenQuit: "keep", afterRestart: "resume" });
  assert.deepEqual(S.powerPick({ lanesWhenQuit: "stop", lanesAfterRestart: "wait" }), { whenQuit: "stop", afterRestart: "wait" });
  assert.equal(S.powerValue({}), "Always on");
  assert.equal(S.powerValue({ lanesAfterRestart: "wait" }), "Wait after restart");
  assert.equal(S.powerValue({ lanesWhenQuit: "stop" }), "Stop on quit");
  assert.equal(S.powerValue({ lanesWhenQuit: "stop", lanesAfterRestart: "wait" }), "Only while open");
  const g = S.powerGroups({ one: "lane", many: "lanes" });
  assert.deepEqual(g.map(([h, k, o]) => [h, k, o.map(([v]) => v)]), [
    ["When Control Room quits", "lanesWhenQuit", ["keep", "stop"]],
    ["After this Mac restarts", "lanesAfterRestart", ["resume", "wait"]],
  ]);
  assert.equal(g[0][2][0][1], "Keep lanes running");
  assert.equal(S.powerGroups(null)[1][2][0][1], "Start agents on their own");
});

test("Settings window (the Mac): a veil holds the window; the nav opens pages in the right pane; a toggle is a switch", () => {
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  // The veil is menuEl and is not a .menu, so app.js's click-outside and Escape close the window.
  assert.match(menu, /menuEl = document\.createElement\("div"\); menuEl\.className = "sm-veil";/);
  assert.match(menu, /win\.className = "menu settings-menu sm-win"/);
  assert.match(menu, /class="sm-x" data-sm-close aria-label="Close Settings"/, "a close button on the window");
  assert.match(menu, /closest\("\[data-sm-close\]"\)\) \{ e\.stopPropagation\(\); closeMenu\(\); return; \}/, "its click closes Settings");
  assert.match(menu, /if \(!window\.CR_PHONE\) \{ showSettingsWindow\(\); return; \}/, "the phone keeps its sheet");
  // A section's click gets the pane, so smGo(el, id) from a section redraws only the pane.
  assert.match(menu, /sec\.click\(e, pane\) === "keep"/);
  assert.match(menu, /const pane = el\.classList\.contains\("sm-pane"\), from = el\.dataset\.page \|\| "";\n  if \(pane && !id\) id = smFirstPage\(\);/);
  // Back goes back (ruled 2026-12-09): both doors mark the page before a row's own click, and a dialog or Robots
  // opened from it reopens Settings there on close.
  assert.equal((menu.match(/smMark\((pane|el)\.dataset\.page\);/g) || []).length, 2);
  const run = fs.readFileSync(path.join(__dirname, "../src/renderer/run.js"), "utf8");
  assert.match(run, /if \(resume && o\.from && typeof smResume === "function"\) \{ smResume\(o\.from\); return; \}/);
  assert.match(run, /const from = ovl \? ovl\.from : typeof smTake === "function" \? smTake\(\) : null;/);
  // Today by lane is a page inside Settings, never its own window.
  const today = fs.readFileSync(path.join(__dirname, "../src/renderer/today.js"), "utf8");
  assert.ok(!/go:/.test(today) && !/today-wrap/.test(today), "Today is a page, not a panel");
  // The snapshot's selectors still find the nav's group headers, items and page links.
  assert.match(menu, /class="sm-glabel" data-sm-g/);
  assert.match(menu, /class="sm-top" data-sm-page="\$\{s\.id\}"/);
  const vm = require("vm"), ctx = { esc: (s) => String(s) };
  vm.createContext(ctx);
  vm.runInContext(menu.slice(menu.indexOf("function smRow"), menu.indexOf("// Each section's plain line icon")), ctx);
  assert.equal(ctx.smToggle("data-x", "Thing", true, "Why"),
    '<button type="button" class="sm-row sm-tog" role="switch" aria-checked="true" data-x><span class="sm-t"><span class="sm-l">Thing</span><small class="sm-why">Why</small></span><span class="sm-s"></span><span class="sm-sw" aria-hidden="true"></span></button>');
  const b = { a: {}, setAttribute(k, v) { this.a[k] = v; } };
  ctx.smSetToggle(b, false); assert.equal(b.a["aria-checked"], "false");
  assert.equal(ctx.smRow("data-y", "Plain"), '<button type="button" class="sm-row" data-y><span class="sm-l">Plain</span><span class="sm-s"></span></button>');
});

test("Link Router's Settings click is sync, so its toggle keeps the window open", () => {
  const r = fs.readFileSync(path.join(__dirname, "../src/addons/linkrouter/renderer.js"), "utf8");
  assert.doesNotMatch(r, /async click\(e\)/);
  assert.match(r, /window\.cr\.linksSet\(!linksSt\.on\)\.catch\(\(\) => null\)\.then\(/);
});

test("Robots and Self-check are Settings pages, not screens of their own (ruled 2026-12-09 5:02 PM CST)", () => {
  const rb = fs.readFileSync(path.join(__dirname, "..", "src/addons/robots/renderer.js"), "utf8");
  const sc = fs.readFileSync(path.join(__dirname, "..", "src/renderer/selfcheck.js"), "utf8");
  const sec = (src, id) => src.slice(src.indexOf(`settingsSection({ id: "${id}"`)).split("});")[0];
  for (const [src, id] of [[rb, "mac"], [sc, "selfcheck"]]) {
    assert.doesNotMatch(sec(src, id), /\bgo:/, `${id} still opens its own screen`);
    assert.match(sec(src, id), /fill:/);
    assert.match(sec(src, id), /click: \(e\) => \(\w+Click\(e\) \? "keep" : undefined\)/);
  }
  assert.doesNotMatch(rb, /today-wrap|rb-panel/);
  // One header (ruled 2026-12-10): Robots draws none of its own; a robot's page writes its name and Back into Settings'.
  assert.doesNotMatch(rb, /rb-subhead|data-rb-back|data-rb-title/);
  assert.match(rb, /smSetHead\(robotsEl, robotsPage \? \(b \? b\.name : "Robot"\) : "", robotsPage \? "Robots" : ""\)/);
  assert.match(sec(rb, "mac"), /back: \(\) => !!robotsEl && robotsEl\.isConnected && robotsBack\(\)/);
  const menu = fs.readFileSync(path.join(__dirname, "..", "src/renderer/settings-menu.js"), "utf8");
  assert.match(menu, /if \(s && s\.parts\.some\(\(p\) => p\.back && p\.back\(\)\)\) return;/);
  // Self-check is a page on the phone too: the banner opens Settings there, never a centred card.
  assert.match(sc, /if \(!fake\) \{ openSettingsAt\("selfcheck"\); return null; \}/);
  assert.doesNotMatch(sec(sc, "selfcheck"), /CR_PHONE/);
  // The banner sits outside the Settings window: it opens Settings after its own click has passed, or app.js's
  // click-outside closes the window in that same click (reported 2026-12-10 9:59 AM CST).
  assert.match(sc, /\[data-sc-open\]"\)\) \{ e\.stopPropagation\(\); closeMenu\(\); setTimeout\(\(\) => showSelfCheck\(\), 0\); \}/);
});

test("every setting is inside the one Settings window (ruled 2026-12-10): no row opens a second window", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", "src", p), "utf8");
  const menu = read("renderer/settings-menu.js"), run = read("renderer/run.js"), app = read("renderer/app.js");
  // No section opens a screen of its own: every registered section is a page.
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : f.name.endsWith(".js") ? [path.join(d, f.name)] : []));
  let seen = 0;
  for (const f of walk(path.join(__dirname, "..", "src"))) {
    const src = fs.readFileSync(f, "utf8");
    // A section's head: its first lines, where id, label and (once) go sat.
    for (const part of src.split("settingsSection({").slice(1)) { seen++; assert.doesNotMatch(part.split("\n").slice(0, 3).join("\n"), /\bgo:/, `${f} has a go row`); }
  }
  assert.ok(seen >= 10, `only ${seen} sections found`);
  assert.doesNotMatch(menu, /s\.go\b|\]\.go\b/);
  // A dialog opened from a Settings row is drawn in the page's place; its close draws the page again.
  assert.match(run, /const inside = from && typeof smScreen === "function" \? smScreen\(from, /);
  assert.match(run, /if \(inside\) \{ ovl = \{ el: inside, onCancel, back, from, embed: true \};/);
  assert.match(run, /if \(o\.embed\) \{ ovl = null; smScreenEnd\(o\.el, restore, resume\); return; \}/);
  // Settings closing, or going to another page, ends a screen inside it.
  assert.match(app, /function closeMenu\(\) \{\n  if \(typeof dropInsideOverlay === "function"\) dropInsideOverlay\(\);/);
  assert.match(menu, /function smGo\(el, id\) \{\n  if \(typeof dropInsideOverlay === "function"\) dropInsideOverlay\(\);/);
  // Back on a screen inside a page returns to the page.
  assert.match(menu, /if \(typeof ovl !== "undefined" && ovl && ovl\.embed\) \{ cancelOverlay\(\); return; \}/);
});

test("smAct: a row that does something is its words and a real button (ruled 2026-12-10)", () => {
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  const vm = require("vm"), ctx = { esc: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;") };
  vm.createContext(ctx);
  vm.runInContext(menu.slice(menu.indexOf("function smRow"), menu.indexOf("// Each section's plain line icon")), ctx);
  assert.equal(ctx.smAct("data-x", "Just the tank", "Show", "Esc returns"),
    '<div class="sm-row sm-act"><span class="sm-t"><span class="sm-l">Just the tank</span><small class="sm-why">Esc returns</small></span><button type="button" class="btn" data-x>Show</button></div>');
  assert.equal(ctx.smAct("data-y", "A <b>", "Open"), '<div class="sm-row sm-act"><span class="sm-l">A &lt;b></span><button type="button" class="btn" data-y>Open</button></div>');
  assert.match(menu, /smAct\("data-aq-tank", "Just the tank", "Show", "Esc returns"\)\}\$\{smAct\("data-aq-board", "Feeding leaderboard", "Open"\)/);
});

test("Remote Control: the app's answer, one agent's exception, and what a start or restart carries", () => {
  const none = S.rcPick({}), on = S.rcPick({ remoteControl: "on" }), off = S.rcPick({ remoteControl: "off", remoteControlAgents: { a: "on", b: "maybe", c: "off" } });
  assert.deepEqual(none, { app: null, by: {} });
  assert.deepEqual(S.rcPick(null), { app: null, by: {} });
  assert.deepEqual(S.rcPick({ remoteControl: true, remoteControlAgents: ["a"] }), { app: null, by: {} }, "only the two words count");
  assert.deepEqual(off, { app: "off", by: { a: "on", c: "off" } });
  // never chosen = null: every door keeps what it did before the setting existed.
  assert.equal(S.rcWant(none, "a"), null);
  assert.equal(S.rcWant(null, "a"), null);
  assert.equal(S.rcWant(on, "a"), true);
  assert.equal(S.rcWant(off, "a"), true, "the agent's exception wins");
  assert.equal(S.rcWant(off, "z"), false);
  assert.equal(S.rcWant(S.rcPick({ remoteControlAgents: { a: "off" } }), "a"), false, "an exception with no app answer");
  assert.equal(S.rcWant(S.rcPick({ remoteControlAgents: { a: "off" } }), "b"), null);
  assert.deepEqual([S.rcFlag(null, true), S.rcFlag(null, false), S.rcFlag(undefined, true), S.rcFlag(true, false), S.rcFlag(false, true)], [true, false, true, true, false]);
});

test("Remote Control: the switches as drawn, a flipped agent, and the rows' words", () => {
  const none = S.rcPick({}), off = S.rcPick({ remoteControl: "off", remoteControlAgents: { a: "on" } });
  assert.equal(S.rcOn(none), true, "never chosen draws on");
  assert.equal(S.rcOn(none, "a"), true);
  assert.deepEqual([S.rcOn(off), S.rcOn(off, "a"), S.rcOn(off, "b")], [false, true, false]);
  // An agent that matches the app's answer keeps no entry.
  assert.deepEqual(S.rcSet(none, "a", false), { a: "off" });
  assert.deepEqual(S.rcSet(S.rcPick({ remoteControlAgents: { a: "off" } }), "a", true), {});
  assert.deepEqual(S.rcSet(off, "b", true), { a: "on", b: "on" });
  assert.deepEqual(S.rcSet(off, "a", false), {});
  assert.deepEqual(off.by, { a: "on" }, "the pick itself is not changed");
  assert.equal(S.rcAgentsValue(none, ["a", "b"]), "All on");
  assert.equal(S.rcAgentsValue(S.rcPick({ remoteControlAgents: { a: "off" } }), ["a", "b", "c"]), "1 off");
  assert.equal(S.rcAgentsValue(off, ["a", "b", "c"]), "1 on");
  assert.equal(S.rcAgentsValue(S.rcPick({ remoteControl: "off" }), ["a", "b"]), "All off");
  assert.equal(S.rcAgentsValue(none, []), "");
  assert.equal(S.rcValue(none), "Claude app on");
  assert.equal(S.rcValue(off), "Claude app off");
  const w = S.rcWords({ many: "lanes" }, true);
  assert.equal(w.label, "Reachable from the Claude app");
  assert.equal(w.agents, "Lanes");
  assert.match(w.why, /^Open any of your lanes at claude\.ai or in the Claude phone app/);
  assert.equal(w.alone, "Your lanes keep running while Control Room is closed, but you can't reach them until it reopens.");
  assert.equal(S.rcWords(null, false).alone, "", "agents stop on quit: nothing to warn of");
  assert.equal(S.rcWords(null, false).agents, "Agents");
});

test("Remote Control in the menu: both doors draw it on its own Claude app page, with an Agents screen and its Back", () => {
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.match(menu, /id: "claudeapp", label: "Claude app",[\s\S]*?html: \(\) => rcHtml\(\),/, "a page of its own on both doors");
  assert.match(menu, /id: "lanepower"[\s\S]*?if \(window\.CR_PHONE \|\| typeof lanesRestart === "undefined"\) return "";/, "Quit and restart is the Mac's alone");
  assert.match(menu, /smToggle\("data-rc-app", w\.label, CRSettings\.rcOn\(p\), w\.why\)/);
  assert.match(menu, /rows\.length > 1 \? `<button type="button" class="sm-row" data-rc-agents>/, "one agent: no list to open");
  assert.match(menu, /roster\.filter\(\(a\) => a && a\.key && !a\.remote\)/, "another Mac's rows are not this Mac's to start");
  assert.match(menu, /window\.cr\.setSetting\("remoteControl", v\)/);
  assert.match(menu, /window\.cr\.setSetting\("remoteControlAgents", by\)/);
  assert.match(menu, /back\(\) \{\s*if \(!rcAgentsOpen\) return false;/);
});

test("closing the window: keep running in the menu bar unless Quit was chosen; its own group, apart from the agents' choices", () => {
  assert.equal(S.closePick(undefined), "menubar");
  assert.equal(S.closePick({ whenClosed: "nonsense", lanesWhenQuit: "stop" }), "menubar");
  assert.equal(S.closePick({ whenClosed: "quit" }), "quit");
  const [head, key, opts] = S.closeGroup();
  assert.deepEqual([head, key, opts.map(([v, l]) => [v, l])], ["When I close the window", "whenClosed", [["menubar", "Keep running in the menu bar"], ["quit", "Quit Control Room"]]]);
  assert.ok(!S.powerGroups(null).some(([, k]) => k === "whenClosed"));
});

test("Settings round 2: a row that opens a page or dialog carries a chevron; Quit and restart is one card per question", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");
  const menu = read("renderer/settings-menu.js");
  const vm = require("vm"), ctx = { esc: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;") };
  vm.createContext(ctx);
  vm.runInContext(menu.slice(menu.indexOf("function smRow"), menu.indexOf("// Each section's plain line icon")) +
    menu.slice(menu.indexOf("const SM_CHEV"), menu.indexOf("const SM_BACK")) + "globalThis.out = { smNav, smCard, SM_CHEV };", ctx);
  const { smNav, smCard, SM_CHEV } = ctx.out;
  assert.equal(smNav("data-y", "Pair phone…"), `<button type="button" class="sm-row" data-y><span class="sm-l">Pair phone…</span><span class="sm-s"></span>${SM_CHEV}</button>`);
  assert.equal(smCard("When I close the window", "ROWS"), '<div class="sm-glabel sm-parth">When I close the window</div><div class="sm-card">ROWS</div>');
  assert.equal(smCard("", "ROWS"), '<div class="sm-card">ROWS</div>');
  // Every row that opens a dialog uses it.
  for (const [f, words] of [["renderer/account.js", ["Accounts and usage…", "Account switch…", "Switch to ${o.short}…"]], ["renderer/pairing.js", ["Pair a Phone…", "Forget phones…"]],
    ["addons/linkrouter/renderer.js", ["Open on laptop…"]]]) {
    const src = read(f);
    for (const w of words) assert.ok(new RegExp("smNav\\([^\\n]*" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(src), `${f}: ${w}`);
  }
  // Quit and restart: each question its own card, the heading outside (never a note that reads as a row).
  assert.match(menu, /const group = \(\[h, k, opts\], cur\) => smCard\(h, /);
  assert.match(menu, /smCard\("Restart agents in the background",/);
  // Laptop: a greyed row says why.
  const lr = read("addons/linkrouter/renderer.js");
  assert.match(lr, /const LAPTOP_FIRST = "Set up Open on laptop first\.";/);
  assert.equal((lr.match(/laptopSt\.ready \? "" : LAPTOP_FIRST\)/g) || []).length, 2);
  // The look: hairlines between a card's rows, one card style, a disabled row's why stays readable.
  const css = read("renderer/themer.css");
  assert.match(css, /\.sm-pane \.sm-row \+ \.sm-row::before \{/);
  assert.match(css, /\.sm-pane \.sm-card, \.sm-pane \.rb-grp \{ border: 1px solid var\(--line\); border-radius: 10px;/);
  assert.match(css, /\.menu \.sm-row:disabled \{ opacity: 1; \}/);
});

test("keyboard shortcuts: every key listed is one the app acts on, and the agent's word is the settings file's", () => {
  const g = S.shortcutGroups({ a: "a lane" });
  assert.deepEqual(g.map(([h]) => h), ["Go to", "Window", "Text size", "Message"]);
  assert.equal(g[0][1][0][0], "Open a lane");
  assert.equal(S.shortcutGroups()[0][1][0][0], "Open an agent");
  const rows = g.flatMap(([, r]) => r);
  for (const [label, caps] of rows) { assert.ok(label && !/[.:]$/.test(label), label); assert.ok(Array.isArray(caps) && caps.length && caps.every((c) => typeof c === "string" && c), label); }
  assert.equal(new Set(rows.map(([, c]) => c.join(" "))).size, rows.length, "no key listed twice");
  const src = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");
  const keys = src("renderer/keys.js"), find = src("renderer/search.js"), main = src("main/main.js"), compose = src("renderer/compose.js");
  assert.match(keys, /\/\^\[1-9\]\$\/\.test\(e\.key\)/, "⌘1–9");
  for (const k of ["k", "j", "w"]) assert.ok(keys.includes(`e.key.toLowerCase() === "${k}"`), `⌘${k.toUpperCase()}`);
  assert.ok(keys.includes('e.key === "[" || e.key === "]"'), "⌘[ and ⌘]");
  assert.ok(keys.includes('e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyS"'), "⌃⌘S");
  assert.ok(find.includes('e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && String(e.key).toLowerCase() === "f"'), "⌘⇧F");
  assert.ok(main.includes('zoomKey(input)') && keys.includes('name.startsWith("zoom-")'), "⌘+ ⌘− ⌘0");
  assert.ok(compose.includes('e.key === "Enter" && !e.shiftKey && !e.isComposing'), "↵ sends, ⇧↵ does not");
});

test("Text size: Appearance lists the six steps on the Mac only, marks the saved one, and a pick saves it", () => {
  const vm = require("vm");
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  const code = menu.slice(menu.indexOf("const smZoomNow"), menu.indexOf("// ---------- Appearance (theme cards"));
  const ctx = vm.createContext({ CRSizes: require("../src/lib/sizes"), settings: { zoom: 1.25 }, window: {}, Math, Number, String });
  vm.runInContext(code + "\nthis.row = smZoomRow; this.now = smZoomNow; this.mark = smZoomMark;", ctx);
  const html = ctx.row();
  assert.deepEqual([...html.matchAll(/data-zoom="([\d.]+)"[^>]*>(\d+%)</g)].map((m) => [Number(m[1]), m[2]]),
    [[0.8, "80%"], [0.9, "90%"], [1, "100%"], [1.1, "110%"], [1.25, "125%"], [1.5, "150%"]]);
  assert.match(html, />Text size</);
  assert.equal(ctx.now(), 1.25);
  ctx.settings.zoom = 3; assert.equal(ctx.now(), 1, "a value that is no step reads as normal");
  const btns = [0.8, 1, 1.5].map((z) => ({ dataset: { zoom: String(z) }, on: null, classList: { toggle(_, v) { this.o.on = v; } }, setAttribute() {} }));
  for (const b of btns) b.classList.o = b;
  ctx.settings.zoom = 1.5; ctx.mark({ querySelectorAll: () => btns });
  assert.deepEqual(btns.map((b) => b.on), [false, false, true]);
  ctx.window.CR_PHONE = true; assert.equal(ctx.row(), "", "the phone has no row");
  assert.match(menu, /if \(CRSizes\.validZoom\(z\) && z !== smZoomNow\(\)\) \{ settings\.zoom = z; window\.cr\.setSetting\("zoom", z\); \}/);
});

test("a page named by its sections: the name is the first part's `page`, each heading that part's `head`; a core page ignores both", () => {
  const vm = require("vm");
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  const sec = (id, more) => ({ id, label: id.toUpperCase(), html: () => "x", ...more });
  const ctx = { CRSettings: S, settingsSections: {} };
  vm.createContext(ctx);
  vm.runInContext(menu.slice(menu.indexOf("function smPage"), menu.indexOf("// A list row (phone)")) + "globalThis.smPage = smPage;", ctx);
  ctx.settingsSections.mailsidebar = sec("mailsidebar", { page: "Post", head: "Side panel" });
  ctx.settingsSections.sidetank = sec("sidetank", { page: "Post", head: "Tank" });
  let p = ctx.smPage("sidetank");
  assert.deepEqual([p.id, p.label, { ...p.heads }, p.parts.map((x) => x.id)], ["mail", "Post", { mailsidebar: "Side panel", sidetank: "Tank" }, ["mailsidebar", "sidetank"]]);
  ctx.settingsSections = { appearance: sec("appearance"), appicon: sec("appicon", { head: "Ignored", page: "Ignored too" }) };
  p = ctx.smPage("appicon");
  assert.deepEqual([p.id, p.label, p.heads.appicon], ["appearance", "APPEARANCE", "App icon"], "a core page is worded by core alone");
});

test("Claude Code updates: the Mac's page, Off / Stable / Latest, and the switch offered only where a channel can't reach", () => {
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.match(menu, /id: "claudeupdates", label: "Claude Code updates",/);
  assert.match(menu, /function cuHtml\(\) \{\n  if \(window\.CR_PHONE \|\| typeof window\.cr\.claudeUpdates !== "function"\) return "";/, "the Mac's alone");
  assert.match(menu, /\["off", "Off", [\s\S]*?\["stable", "Stable", [^\n]*Recommended\.[\s\S]*?\["latest", "Latest", /, "three picks, Stable recommended");
  assert.match(menu, /const stuck = cuState\.pick !== "off" && \(cuState\.why === "npm" \|\| cuState\.why === "other"\);/, "Off never offers the switch");
  assert.match(menu, /window\.cr\.claudeAct\("switch"\)/, "the self-check's own switch");
  assert.match(menu, /claudeupdates: '<path/, "its icon");
});

test("a click redrawn away inside Settings (Updates' Update button) does not count as a click outside", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(src, /if \(menuEl && e\.target\.isConnected && !e\.target\.closest\("\.menu"\)\) closeMenu\(\);/);
});

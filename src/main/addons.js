"use strict";
// Add-ons: optional pieces that live in src/addons/<name>/ with a manifest.json
// { name, needs: [config keys the add-on cannot run without], settings: [config keys it may also read],
//   conflicts: [add-on names it cannot run beside], mail: the add-on folder whose mail.json names the mail app it
//   speaks for (mailApp below), role: the part of core it fills ("mail", "inbox", "desk": core loads that add-on's
//   main.js by role, never by name; mainOf below), links: [the action links it owns, controlroom://<name>] }.
// Core loads only the add-ons the user's config lists in `addons`; an unlisted one is simply off, and a listed one
// that cannot turn on is named with its reason under the Mac's Settings list (lib/settingsmenu.js addonsOffLines).

const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "addons");
const NAME = /^[a-z][a-z0-9-]{0,39}$/;

// The configured names: strings that look like a folder name, once each, else [].
function parseAddonNames(v) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((n) => typeof n === "string" && NAME.test(n)))];
}

const keys = (v) => (Array.isArray(v) ? v.filter((k) => typeof k === "string" && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(k)) : []);

// A manifest's text → { name, needs, settings, conflicts, mail, role, links } when it names the folder it sits in, else null.
function parseManifest(text, folder) {
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || typeof m !== "object" || m.name !== folder || !NAME.test(folder)) return null;
  return { name: folder, needs: keys(m.needs), settings: keys(m.settings), conflicts: parseAddonNames(m.conflicts).filter((n) => n !== folder),
    mail: typeof m.mail === "string" && NAME.test(m.mail) ? m.mail : null,
    role: typeof m.role === "string" && NAME.test(m.role) ? m.role : null, links: parseAddonNames(m.links) };
}

// Which of `names` can load now: { on: [{ name, dir, manifest }], off: [{ name, why }] }. A missing manifest, a name
// that does not match its folder, a missing `needs` key (unset in config), or an add-on already on that either one lists
// in `conflicts` (the earlier name in config wins) turns that add-on off with its reason.
function resolve(names, cfg, dir = DIR) {
  const on = [];
  const off = [];
  for (const name of parseAddonNames(names)) {
    let text = "";
    try { text = fs.readFileSync(path.join(dir, name, "manifest.json"), "utf8"); } catch { /* none */ }
    const manifest = text ? parseManifest(text, name) : null;
    if (!manifest) { off.push({ name, why: "no valid manifest" }); continue; }
    const missing = manifest.needs.filter((k) => cfg == null || cfg[k] == null || cfg[k] === "");
    if (missing.length) { off.push({ name, why: "config unset: " + missing.join(", ") }); continue; }
    const clash = on.find((a) => manifest.conflicts.includes(a.name) || a.manifest.conflicts.includes(name));
    if (clash) { off.push({ name, why: "conflicts with " + clash.name }); continue; }
    on.push({ name, dir: path.join(dir, name), manifest });
  }
  return { on, off };
}

// The mail app the turned-on add-ons speak for: the first one whose manifest names a `mail` folder gives that folder's
// mail.json ({ word, name, app, web }; lib/chatfiles.js mailAppFrom checks it). None, or an unreadable file: null.
function mailApp(on, dir = DIR) {
  for (const a of Array.isArray(on) ? on : []) {
    const from = a && a.manifest && a.manifest.mail;
    if (!from) continue;
    try { return JSON.parse(fs.readFileSync(path.join(dir, from, "mail.json"), "utf8")); } catch { return null; }
  }
  return null;
}

// The turned-on add-on that fills `role` (the first one in config order), or null.
function byRole(on, role) {
  return (Array.isArray(on) ? on : []).find((a) => a && a.manifest && a.manifest.role === role) || null;
}

// That add-on's main half (its folder's main.js), or null while no add-on fills the role.
function mainOf(on, role) {
  const a = byRole(on, role);
  return a ? require(path.join(a.dir, "main.js")) : null;
}

// Every action link the turned-on add-ons own (lib/deeplink.js fromUrl accepts only these).
function links(on) {
  return [...new Set((Array.isArray(on) ? on : []).flatMap((a) => (a && a.manifest && a.manifest.links) || []))];
}

// The turned-on add-ons that have a page half (a renderer.js in their folder): the only ones the page asks for. An
// add-on with a main half alone is on and has nothing to load there.
function pages(on) {
  return (Array.isArray(on) ? on : []).filter((a) => a && a.dir && fs.existsSync(path.join(a.dir, "renderer.js"))).map((a) => a.name);
}

module.exports = { DIR, parseAddonNames, parseManifest, resolve, mailApp, byRole, mainOf, links, pages };

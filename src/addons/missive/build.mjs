// The mail add-on's install step: scripts/build-app.mjs runs install() after Control Room is installed, only when the
// user's config turns this add-on on.
import { createRequire } from "node:module";

const LINK = createRequire(import.meta.url)("./manifest.json").links[0];
const ICON = "/Applications/Missive.app/Contents/Resources/icon.icns";
const AQ = "/Applications/Missive Aquarium.app";
const aqId = (idPrefix = "local") => `${idPrefix}.missive-aquarium`;

// ctx: { fs, path, run(cmd, args), signId (the identity Control Room itself was signed with), root, idPrefix (the app
//   ids' prefix, lib/appid.js), log? }
// Returns true when the Dock app was made. Without Missive installed it is skipped with one line and nothing is
// touched (a throw here would stop the build's later steps).
export function install({ fs, path, run, signId, idPrefix, log = console.log }) {
  if (!fs.existsSync(ICON)) {
    log("Missive add-on: Missive is not in /Applications, so the Missive Aquarium Dock app was not made. Install Missive, then install Control Room again.");
    return false;
  }
  // A second Dock icon. Its tiny local app carries no code from Missive and changes no installed app; the click opens
  // Control Room's one allowlisted action URL, where main performs the launch.
  const aq = AQ, mac = path.join(aq, "Contents", "MacOS"), aqRes = path.join(aq, "Contents", "Resources");
  fs.rmSync(aq, { recursive: true, force: true }); fs.mkdirSync(mac, { recursive: true }); fs.mkdirSync(aqRes, { recursive: true });
  // Name the receiving app explicitly. Depending on LaunchServices' URL registration alone can make this wrapper
  // bounce once and exit without delivering the click after an in-place Control Room update.
  fs.writeFileSync(path.join(mac, "Missive Aquarium"), `#!/bin/sh\n/usr/bin/open -a 'Control Room' 'controlroom://${LINK}'\n`, { mode: 0o755 });
  // Ruled: Missive's own icon for this second launcher. Read/copy only; the signed Missive bundle is untouched.
  fs.copyFileSync(ICON, path.join(aqRes, "aquarium.icns"));
  fs.writeFileSync(path.join(aq, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Missive Aquarium</string><key>CFBundleIdentifier</key><string>${aqId(idPrefix)}</string><key>CFBundleName</key><string>Missive Aquarium</string><key>CFBundleDisplayName</key><string>Missive Aquarium</string><key>CFBundleIconFile</key><string>aquarium.icns</string></dict></plist>`);
  run("codesign", ["--force", "--sign", signId, aq]);
  return true;
}

// The cleanup step: scripts/build-app.mjs runs uninstall() when the user's config lists its add-ons and this one is
// not among them. Removes the Dock app only when it is the one install() made (its Info.plist carries our id); any
// other app of that name is left alone. Returns true when it was removed.
export function uninstall({ fs, path, idPrefix, log = console.log }) {
  let plist = "";
  try { plist = fs.readFileSync(path.join(AQ, "Contents", "Info.plist"), "utf8"); } catch { return false; }
  if (!plist.includes(`<string>${aqId(idPrefix)}</string>`)) return false;
  fs.rmSync(AQ, { recursive: true, force: true });
  log("Missive add-on is off: removed the Missive Aquarium Dock app it had made.");
  return true;
}

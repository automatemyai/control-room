// The link router add-on's install step: scripts/build-app.mjs runs install() after Control Room is installed, only
// when the user's config turns this add-on on.

// ctx: { fs, path, run(cmd, args), signId (the identity Control Room itself was signed with), root (the source folder),
//   idPrefix (the app ids' prefix, lib/appid.js) }
export function install({ fs, path, run, signId, root, idPrefix = "local" }) {
  // Link Router (SPEC "Links"): this Mac's default browser once the user makes it so in Settings › Laptop. A Dock-less Swift
  // app that hands each link to Control Room (or Dia, else Safari, when Control Room does not answer). Same bundle id across
  // builds, so macOS keeps it as the default browser.
  const lr = "/Applications/Link Router.app", lrMac = path.join(lr, "Contents", "MacOS");
  const lrBuilt = path.join(root, "dist", "Link Router");
  run("swiftc", ["-O", "-o", lrBuilt, path.join(root, "linkrouter", "main.swift")]);
  fs.rmSync(lr, { recursive: true, force: true }); fs.mkdirSync(lrMac, { recursive: true });
  fs.copyFileSync(lrBuilt, path.join(lrMac, "Link Router")); fs.chmodSync(path.join(lrMac, "Link Router"), 0o755);
  const lrTypes = [{ CFBundleURLName: "Web site URL", CFBundleURLSchemes: ["http", "https"] }];
  fs.writeFileSync(path.join(lr, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Link Router</string><key>CFBundleIdentifier</key><string>${idPrefix}.linkrouter</string><key>CFBundleName</key><string>Link Router</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>`);
  run("plutil", ["-replace", "CFBundleURLTypes", "-json", JSON.stringify(lrTypes), path.join(lr, "Contents", "Info.plist")]);
  // As the default browser it is also handed .html files; it opens them in the browser here (linkrouter/main.swift).
  const lrDocs = [{ CFBundleTypeName: "HTML document", CFBundleTypeRole: "Viewer", LSHandlerRank: "Alternate", LSItemContentTypes: ["public.html", "public.xhtml"] }];
  run("plutil", ["-replace", "CFBundleDocumentTypes", "-json", JSON.stringify(lrDocs), path.join(lr, "Contents", "Info.plist")]);
  run("codesign", ["--force", "--sign", signId, lr]);
  run("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-f", lr]);
}

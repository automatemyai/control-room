// Link Router.app (SPEC "Links"): this Mac's default browser. Each http(s) link goes to Control Room
// (main/linkrouter.js), which opens it on the laptop or in this Mac's browser (the user's config `linkBrowser`, else Safari). Control Room not answering → that browser, here.
// "app" when an app sent the link (his click), "script" for anything else (`open <url>`, a CLI): scripts stay here.
// --make-default / --restore: make this app, or this Mac's browser (config `linkBrowser`, else Safari), the browser for http and https (macOS asks the user to confirm).
// --app-for <url>: print the bundle id the user's config hands that link to (nothing when none), then exit.
// --browser-here: print the path of the browser a link opens in when Control Room does not answer, then exit.
import Cocoa

let safariID = "com.apple.Safari"
let idShape = "^[A-Za-z0-9]([A-Za-z0-9.-]{0,153}[A-Za-z0-9])?$"
// The app's home folder (src/lib/home.js): ~/.switchboard once the move has left its mark there, else ~/.control-room.
let crHome: URL = {
  let home = FileManager.default.homeDirectoryForCurrentUser
  let moved = home.appendingPathComponent(".switchboard")
  return FileManager.default.fileExists(atPath: moved.appendingPathComponent("switchboard-home.json").path) ? moved : home.appendingPathComponent(".control-room")
}()
let configFile = crHome.appendingPathComponent("config.json")
// This Mac's browser: ~/.control-room/config.json `linkBrowser` (a bundle id; never this app's own), read per call so a
// config change needs no rebuild. Unset, not a bundle id, or no such app → Safari.
func browserHere() -> URL? {
  if let data = try? Data(contentsOf: configFile),
     let conf = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
     let id = (conf["linkBrowser"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
     id.range(of: idShape, options: .regularExpression) != nil, id.lowercased() != (Bundle.main.bundleIdentifier ?? "").lowercased(),
     let its = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) { return its }
  return NSWorkspace.shared.urlForApplication(withBundleIdentifier: safariID)
}
let door = URL(string: "http://127.0.0.1:4181/route")!
let tokenFile = crHome.appendingPathComponent("link-router/token")

// A link to a host the user's config names (~/.control-room/config.json `linkApps`: [{ host, app }]) opens in that app
// here even when Control Room is down (ruled 2026-11-20 9:45 AM CST; the same rule as routerlib.js decide: the exact
// host, any case; app = a bundle id). Read per link, so a config change needs no rebuild.
func appFor(_ url: URL) -> String? {
  guard ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host?.lowercased(),
        let data = try? Data(contentsOf: configFile),
        let conf = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
        let rows = conf["linkApps"] as? [Any] else { return nil }
  for row in rows {
    guard let r = row as? [String: Any], let h = r["host"] as? String, let a = r["app"] as? String else { continue }
    let id = a.trimmingCharacters(in: .whitespacesAndNewlines)
    if h.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == host,
       id.range(of: idShape, options: .regularExpression) != nil { return id }
  }
  return nil
}
func openHere(_ url: URL) {
  if let id = appFor(url), let its = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) {
    NSWorkspace.shared.open([url], withApplicationAt: its, configuration: NSWorkspace.OpenConfiguration())
    return
  }
  guard let app = browserHere() else { return }
  NSWorkspace.shared.open([url], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration())
}

func sender(_ e: NSAppleEventDescriptor) -> String {
  let pid = e.attributeDescriptor(forKeyword: AEKeyword(keySenderPIDAttr))?.int32Value ?? 0
  guard pid > 0, let app = NSRunningApplication(processIdentifier: pid) else { return "script" }
  return app.activationPolicy == .regular && app.bundleIdentifier != nil ? "app" : "script"
}

func route(_ url: URL, from: String) {
  guard let tok = try? String(contentsOf: tokenFile, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
        let body = try? JSONSerialization.data(withJSONObject: ["url": url.absoluteString, "from": from]) else { openHere(url); return }
  var req = URLRequest(url: door, timeoutInterval: 1.5)
  req.httpMethod = "POST"
  req.setValue(tok, forHTTPHeaderField: "X-Link-Router")
  req.setValue("application/json", forHTTPHeaderField: "Content-Type")
  req.httpBody = body
  URLSession.shared.dataTask(with: req) { _, res, _ in
    if (res as? HTTPURLResponse)?.statusCode != 200 { DispatchQueue.main.async { openHere(url) } }
  }.resume()
}

class Delegate: NSObject, NSApplicationDelegate {
  func applicationWillFinishLaunching(_ n: Notification) {
    NSAppleEventManager.shared().setEventHandler(self, andSelector: #selector(getURL(_:reply:)),
      forEventClass: AEEventClass(kInternetEventClass), andEventID: AEEventID(kAEGetURL))
  }
  // A local page (an .html file opened from Finder or `open`): macOS sends it to the default browser, which is this app.
  // It opens in the browser here, never routed.
  func application(_ sender: NSApplication, open urls: [URL]) {
    for url in urls { openHere(url) }
  }
  @objc func getURL(_ e: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
    guard let s = e.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue, let url = URL(string: s) else { return }
    guard ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { openHere(url); return }
    route(url, from: sender(e))
  }
}

let args = CommandLine.arguments
if let i = args.firstIndex(of: "--app-for") {
  if i + 1 < args.count, let u = URL(string: args[i + 1]), let id = appFor(u) { print(id) }
  exit(0)
}
if args.contains("--browser-here") {
  if let b = browserHere() { print(b.path) }
  exit(0)
}
if args.contains("--make-default") || args.contains("--restore") {
  let target = args.contains("--restore") ? browserHere() : Bundle.main.bundleURL
  guard let app = target else { FileHandle.standardError.write("No browser found.\n".data(using: .utf8)!); exit(1) }
  var failed = false
  let group = DispatchGroup()
  for scheme in ["http", "https"] {
    group.enter()
    NSWorkspace.shared.setDefaultApplication(at: app, toOpenURLsWithScheme: scheme) { err in
      if let err = err { failed = true; FileHandle.standardError.write("\(err.localizedDescription)\n".data(using: .utf8)!) }
      group.leave()
    }
  }
  group.notify(queue: .main) { exit(failed ? 1 : 0) }
  RunLoop.main.run()
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.setActivationPolicy(.prohibited)
app.run()

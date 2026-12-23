"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// The phone's door into main: starts and stops the phone server (setting phoneServer, default on) and owns the
// pairing calls, which only the app window can make (Settings › Devices: pair a phone, list them, remove one or all). A failure here
// leaves the desktop app as it is, with one line in the log. The pairing code goes to the window only, never to
// a log or a file.

// The lock-screen alerts' sender (push.js) lives here too: its subscriptions go with the phone's sign-in, so any
// sign-out (switching phone access off) and Forget phones drop them.
//
// deps: { ipc, fromApp(event), store, api (the window.cr functions), off (dev snapshot: never serve),
//         dir (the app's data dir: the hashed session table, the alert keys and subscriptions),
//         build() (the installed page code's id, stamped into the page as served: updates.js pageNow),
//         mailDoor (the mail add-on's own door, (req, res) → handled?, or null when it is off),
//         linkDoor (the link add-on's door for the user's other Macs, (req, res) → handled?, or null when it is off),
//         files (main/chatfiles.js: files in chat, served by id to a signed-in phone, or null),
//         shots (main/shots.js: the Screenshots folder's thumbnails and files, by bare name, to a signed-in phone, or null),
//         host (config phoneHost: the door's https name; "" → no door, no alerts), user (config userName: the passkey's name),
//         macName (config macName: the sign-in page's line under the title; "" → none),
//         direct (direct mode, SPEC "One phone, every Mac directly": { tailnet, others() → the linked Macs' origins read
//           live, addonPages() }, or null when it is off: main.js decides with phone/direct.js mode),
//         pages (config phonePages: the neutral page may pair, sign in with a token and hand its own alert key; pages.js),
//         homeKey?(host) → Promise<VAPID pair | null> (the link's alertKey from that Mac; with direct mode only: a phone
//           whose home is that Mac subscribes here with its key, push.js homes) }
function createPhoneDoor({ ipc, fromApp, store, api, off, dir, build, mailDoor = null, linkDoor = null, files = null, shots = null, host = "", user = "", macName = "", direct = null, homeKey = null, pages = false }) {
  let server = null, auth = null, alerts = null;
  try {
    if (!host) throw new Error("no phone host (config phoneHost)");
    auth = require("./auth").createAuth({ store, rpID: host, userName: user, direct, pages: pages === true, sessionsFile: dir && !off ? require("path").join(dir, "phone-sessions.json") : null });
  } catch (e) { console.error("phone: off:", e.message); }
  // A phone's home may be another Mac only in direct mode, and only a linked Mac of this tailnet (direct.others, read live).
  const homes = direct && typeof homeKey === "function"
    ? { trusted: (h) => { try { return direct.others().includes("https://" + h); } catch { return false; } }, fetchKey: homeKey } : null;
  try { if (auth && dir && !off) alerts = require("./push").createPush({ dir, subject: auth.origin, homes }); } catch (e) { console.error("alerts: off:", e.message); }
  if (auth && alerts) {
    const subscribe = alerts.subscribe;
    // Each subscription keeps the phone that made it; the neutral page's own alert key is taken only with phonePages on.
    alerts.subscribe = (raw, home, key) => (key !== undefined && key !== null ? (auth.pages ? subscribe(raw, auth.currentCred(), null, key) : { ok: false, error: "This Mac doesn't take the phone app's alert key yet. Update Switchboard." })
      : subscribe(raw, auth.currentCred(), home));
    auth.onSignOut((one) => { if (typeof one === "string") alerts.dropFor(one); else if (one === undefined) alerts.clear(); }); // false: a session with no passkey kept
  }

  function start() {
    if (server || !auth || off) return;
    try {
      const { createPhoneServer } = require("./server");
      const s = createPhoneServer({ api, auth, build, mailDoor, linkDoor, files, shots, macName, direct, appIcon: () => ((store && store.get("settings")) || {}).appIcon,
        signinLog: require("path").join(crHome(require("os").homedir()), "phone-signin.log"),
        chatLog: require("path").join(crHome(require("os").homedir()), "phone-chat.log") });
      server = s;
      s.listen().catch((e) => { console.error("phone: could not start:", e.message); if (server === s) server = null; });
    } catch (e) { console.error("phone: off:", e.message); server = null; }
  }

  // Switching it off signs every phone out.
  function stop() {
    if (auth) auth.signOutAll();
    if (server) { server.close(); server = null; }
  }

  ipc.handle("cr:pair-phone", (e) => {
    if (!fromApp(e)) return { ok: false, error: "Not from the app window." };
    if (!auth || !server) return { ok: false, error: "Phone access is off. Turn it on in Settings first." };
    const p = auth.openPairing();
    // phonePages: the QR the phone scans (pages.js), drawn here so the window needs no QR code of its own.
    return { ok: true, ...p, ...(p.qr ? { qrImage: require("./pages").qrImage(p.qr) } : {}) };
  });
  ipc.handle("cr:forget-phones", (e) => {
    if (!fromApp(e)) return { ok: false, error: "Not from the app window." };
    if (!auth) return { ok: false, error: "Phone access is not set up." };
    return { ok: true, forgot: auth.forgetAll() };
  });

  // Settings › Devices: the paired phones ({ id, device, addedAt, usedAt }, never a key), and one removed by itself
  // (auth.forget: signed out at once, the others stay). The app window only.
  ipc.handle("cr:phones", (e) => {
    if (!fromApp(e)) return { ok: false, error: "Not from the app window." };
    return { ok: true, phones: auth ? auth.phones() : [] };
  });
  ipc.handle("cr:forget-phone", (e, id) => {
    if (!fromApp(e)) return { ok: false, error: "Not from the app window." };
    if (!auth) return { ok: false, error: "Phone access is not set up." };
    return auth.forget(String(id || "")) ? { ok: true } : { ok: false, error: "That phone is no longer paired." };
  });

  // The app is relaunching (updates.js): the port is freed, every sign-in kept (the session table is on disk).
  function close() { if (server) { server.close(); server = null; } }

  // auth: the run door's Face ID check (run-actions.js phoneRunStart); null when the phone door could not be set up.
  // A phone page is open right now (its live stream is connected): the Inbox count reads faster (inbox.js).
  const watching = () => !!(server && server.clients() > 0);
  return { start, stop, close, alerts, auth, watching, push: (event, payload) => { if (server) server.push(event, payload); } };
}

module.exports = { createPhoneDoor };

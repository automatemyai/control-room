"use strict";
// The app's two identities (SPEC "The move: two builds"). One commit builds either: the OLD one every Mac runs today,
// and the NEW one a Mac moves to. An identity is what macOS and the updater tell apps apart by: the folder's name,
// the bundle id's last part, and the certificate that signs it. The binary inside (Contents/MacOS/Electron), the
// launchd labels, the ports and the link's wire are the same in both.
// No fs, no Electron: the build scripts, the app and the tests all read this one table.

const OLD = Object.freeze({ key: "old", app: "Control Room.app", name: "Control Room", id: "controlroom", cert: "Control Room Local" });
const NEW = Object.freeze({ key: "new", app: "Switchboard.app", name: "Switchboard", id: "switchboard", cert: "Switchboard Local",
  feed: "https://api.github.com/repos/automatemyai/switchboard/releases/latest" }); // where an old app gets the new one (main/movedoor.js)

// The NEW certificate's leaf hash (its SHA-1, as `codesign -d -r-` prints it). An old app moves only to an app signed
// by this certificate: the pin is the identity, never one file's checksum, so a fault in the new app is fixed by an
// ordinary release on the new feed. Made 2026-12-23 by scripts/make-signing-cert.mjs; the key's backup is the maker's.
const NEW_LEAF = "f916d4d0d8930722259243b8f42a4a97a5043f12";

// `--identity new` on a build script's command line; anything else is the old one.
function pick(argv) {
  const list = Array.isArray(argv) ? argv : [], i = list.indexOf("--identity");
  if (i < 0) return OLD;
  if (list[i + 1] === "new") return NEW;
  if (list[i + 1] === "old") return OLD;
  throw new Error("--identity is old or new");
}

// The identity a built app runs as, by its .app folder's name.
const ofBundle = (bundle) => (/(^|\/)Switchboard\.app\/?$/.test(String(bundle || "")) ? NEW : OLD);

// The new app's bundle id for an old app's: the same prefix. "" when `oldId` is not an old app's id.
function movedId(oldId) {
  const s = String(oldId || ""), tail = "." + OLD.id;
  return /^[A-Za-z0-9.-]+$/.test(s) && s.endsWith(tail) && s.length > tail.length ? s.slice(0, -OLD.id.length) + NEW.id : "";
}

const isLeaf = (leaf) => typeof leaf === "string" && /^[0-9a-f]{40}$/.test(leaf);

// What `codesign --verify -R=<this>` holds an app to. "" unless both parts read whole (nothing is checked against a
// requirement that was put together from a bad id or hash).
function requirement(id, leaf) {
  return /^[A-Za-z0-9.-]+$/.test(String(id || "")) && isLeaf(leaf) ? `identifier "${id}" and certificate leaf = H"${leaf}"` : "";
}

module.exports = { OLD, NEW, NEW_LEAF, pick, ofBundle, movedId, isLeaf, requirement };

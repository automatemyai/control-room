"use strict";
// Which files a lane may show the user in chat (SPEC "Files in chat"; the user's ruling 2026-11-06 7:59 AM CST). One pure
// rule over an absolute, normalized path; main runs it on the path as written AND on its fs.realpath, so a symlink can
// never lead out of the home folder or into a private one (main/chatfiles.js resolveFile).
// Allowed: any file under the user's home folder, except what looks like a password, key, token or sign-in store.
// → { ok: true } | { ok: false, reason: "outside" | "blocked" }

// Also the sign-in folders of the command-line tools on this Mac: GitHub (gh), Docker, Kubernetes, Google and Azure clouds.
const BLOCK_DIRS = new Set([".ssh", ".gnupg", "keychains", ".aws", "gh", ".docker", ".kube", "gcloud", ".azure"]);
const BLOCK_NAMES = new Set([".netrc", ".npmrc", ".pgpass"]);
const NAME_WORDS = ["secret", "token", "credential", "password", ".pem", ".key", ".p12", "id_rsa", "id_ed25519"];
// Browser sign-in stores under ~/Library (Application Support/<app>/…/Cookies, Login Data, Local Storage; ~/Library/Cookies).
const LIBRARY_STORE = /^(cookies|login data|local storage)/;

const NO = (reason) => ({ ok: false, reason });

function fileRule(p, { home }) {
  const h = String(home ?? "").replace(/\/+$/, "");
  if (typeof p !== "string" || !h.startsWith("/") || !p.startsWith(h + "/") || p.length === h.length + 1) return NO("outside");
  const segs = p.slice(h.length + 1).normalize("NFC").split("/");
  // Not normalized ("a//b", "./", "../"): refused outright rather than guessed at.
  if (segs.some((s) => s === "" || s === "." || s === "..")) return NO("blocked");
  const low = segs.map((s) => s.toLowerCase()), name = low[low.length - 1];
  if (low.some((s) => BLOCK_DIRS.has(s))) return NO("blocked");
  if (BLOCK_NAMES.has(name) || name === ".env" || name.startsWith(".env.")) return NO("blocked");
  if (NAME_WORDS.some((w) => name.includes(w))) return NO("blocked");
  // Claude Code's own sign-in: ~/.claude.json, and under ~/.claude anything named like credentials, auth or a token.
  if (low.length === 1 && name.startsWith(".claude.json")) return NO("blocked");
  if (low[0] === ".claude" && low.slice(1).some((s) => s.startsWith(".credentials") || /credential|auth|token/.test(s))) return NO("blocked");
  // Switchboard's own data (keys, the desk link, passkeys): only the user's attachments' folder is open.
  if ((low[0] === ".control-room" || low[0] === ".switchboard") && !(low[1] === "uploads" && low.length > 2)) return NO("blocked");
  if (low[0] === "library" && low.slice(1).some((s) => LIBRARY_STORE.test(s))) return NO("blocked");
  return { ok: true };
}

module.exports = { fileRule };

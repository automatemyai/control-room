#!/usr/bin/env node
// Refreshes the public source repo with the shared copy, so the code people can read matches the download
// (each release re-copies core into the shared repo through the leak gates).
//   node scripts/publish-source.mjs --repo <https url of the shared repo> --author "Name <email>" [--no-push] [--keep]
// Makes a fresh shared copy (scripts/shared-copy.mjs: word scan + gitleaks; any hit stops here), builds the phone app's
// neutral page into its app/ (scripts/build-pages-app.mjs), clones the repo,
// makes its files exactly the copy's (.git kept), commits "Control Room <package.json version>" as --author (also the
// committer, so this Mac's git identity never lands in a public repo) and pushes to the repo's default branch.
// Nothing changed → no commit, exit 0. --no-push: commit locally only and keep the folder (its path is printed).
// Push credentials: git's own; for a GitHub account other than this Mac's default, run under
// GH_TOKEN=<token> and the push uses `gh auth git-credential`, which reads it.
// Run before `gh release create`: a new tag is then made at this commit, so the release's source matches its image.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(import.meta.dirname, "..");

export function publishSource({ repo, author, push = true, keep = false, log = console.log }) {
  if (!/^https:\/\/[^/\s]+\/\S+$/.test(repo || "")) throw new Error("--repo must be an https link");
  const m = /^(.+?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec((author || "").trim());
  if (!m) throw new Error('--author must be "Name <email>"');
  const [, name, email] = m;
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-source-"));
  const copy = path.join(tmp, "copy"), clone = path.join(tmp, "repo");
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const git = (args, opts = {}) => execFileSync("git", ["-C", clone, ...args], { env, encoding: "utf8", ...opts });
  const cred = process.env.GH_TOKEN ? ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"] : [];
  const kept = keep || !push;
  try {
    execFileSync(process.execPath, [path.join(root, "scripts/shared-copy.mjs"), "--out", copy], { stdio: "inherit" });
    // The phone app's neutral page, built from the scanned copy into app/ (Pages serves the repo's root:
    // https://automatemyai.github.io/control-room/app/). Never committed here; a failed build stops the publish.
    execFileSync(process.execPath, [path.join(root, "scripts/build-pages-app.mjs"), "--src", path.join(copy, "src"),
      "--out", path.join(copy, "app"), "--version", version], { stdio: "inherit" });
    execFileSync("git", [...cred, "clone", "--quiet", repo, clone], { env, stdio: "inherit" });
    for (const f of fs.readdirSync(clone)) if (f !== ".git") fs.rmSync(path.join(clone, f), { recursive: true, force: true });
    fs.cpSync(copy, clone, { recursive: true });
    git(["add", "-A"]);
    const changed = git(["status", "--porcelain"]).trim();
    if (!changed) { log(`SOURCE UNCHANGED: ${repo} already matches ${version}`); return { changed: false }; }
    log(`source: ${changed.split("\n").length} paths differ from ${repo}`);
    git(["-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "--quiet", "--no-verify", "-m", `Control Room ${version}`],
      { env: { ...env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email } });
    const sha = git(["rev-parse", "--short", "HEAD"]).trim();
    if (!push) { log(`SOURCE COMMITTED, NOT PUSHED: ${sha} in ${clone}`); return { changed: true, sha, folder: clone }; }
    git([...cred, "push", "--quiet", "origin", "HEAD"], { stdio: "inherit" });
    log(`SOURCE PUBLISHED: ${sha} "Control Room ${version}" → ${repo}`);
    return { changed: true, sha };
  } finally {
    if (kept) log("kept " + tmp);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] || "")) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? "" : process.argv[i + 1] || ""; };
  try {
    publishSource({ repo: arg("--repo"), author: arg("--author"), push: !process.argv.includes("--no-push"), keep: process.argv.includes("--keep") });
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(e.status ? 1 : 2);
  }
}

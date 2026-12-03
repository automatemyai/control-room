// The packages main needs at run time: package.json "dependencies" and everything they depend on, as folders
// relative to the repo (node_modules/<name>, or a nested node_modules/<a>/node_modules/<b>). build-app.mjs copies
// them into the app bundle, which otherwise holds only src/ (the renderer's libraries are vendored into src/).
import fs from "node:fs";
import path from "node:path";

export function runtimeDeps(root) {
  const seen = new Set();
  const readPkg = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  // Node's lookup: the nearest node_modules/<name> from the requiring package's folder up to the repo.
  function resolve(name, from) {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const cand = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(cand, "package.json"))) return cand;
      if (dir === root || dir === path.dirname(dir)) throw new Error(`missing dependency ${name} (needed from ${path.relative(root, from) || "."})`);
    }
  }
  function walk(dir) {
    const pkg = readPkg(dir);
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      let found;
      try { found = resolve(name, dir); } catch (e) { if (pkg.optionalDependencies && name in pkg.optionalDependencies) continue; throw e; }
      const rel = path.relative(root, found);
      if (seen.has(rel)) continue;
      seen.add(rel);
      walk(found);
    }
  }
  walk(root);
  return [...seen].sort();
}

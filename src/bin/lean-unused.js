#!/usr/bin/env node
"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The keeper's 60-day deny list (src/keeper/lean-start.md, SPEC "Lean start"): reads this Mac's Claude Code transcripts
// (~/.claude/projects, every .jsonl below it, helpers included) and prints which connector tools were offered and never
// called in the last 60 days. Reads tool names only, never message text.
//
//   node src/bin/lean-unused.js          → prints the answer as JSON, changes nothing
//   node src/bin/lean-unused.js --write  → also merges it into ~/.control-room/lean-extra.json (backup first, then
//                                          read back); refused while the transcripts reach back less than 60 days
//   --keep "n8n,Canva"   connectors (or mcp__ tool names) the user keeps although unused
//   --deny "Slack"     connectors the user turns off whole although an agent used them
//   Both apply to the printed answer and to --write; a name that matches no offered connector refuses the write.
//   --agent <key>  per-agent mode (SPEC "Lean start" › Per-agent blocks): only the transcripts of that roster row's
//                  folder, its enabled plugins too, and only what the shared extra does not already turn off; --write
//                  puts the block in config leanStart.agents.<key> (backup, read back), refused while lean start is
//                  off. Agents sharing one folder share one answer (`sameFolder` names them). --keep/--deny also take
//                  a plugin's name.
//
// Claude Code deletes transcripts older than its cleanupPeriodDays (30 unless set), so a Mac on the default never
// reaches 60: the answer prints that setting so the keeper can offer to raise it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const L = require("../lib/leanstart");

const HOME = os.homedir();
const PROJECTS = path.join(HOME, ".claude", "projects");
const CR_DIR = path.join(crHome(HOME));

function transcripts(dir, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) transcripts(p, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

// One transcript → { at, offered, called, named }. Only lines that can hold a tool, skill or command name are parsed.
// named: "plugin:thing" names from Skill calls, helper agents and slash commands (per-agent mode's plugin use).
async function readOne(file, at, recent) {
  const offered = new Set(), called = new Set(), named = new Set();
  if (recent) {
    const rl = readline.createInterface({ input: fs.createReadStream(file, "utf8"), crlfDelay: Infinity });
    for await (const line of rl) {
      const delta = line.includes('"deferred_tools_delta"'), use = line.includes('"tool_use"'), cmd = line.includes("<command-name>");
      if (!delta && !use && !cmd) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const a = o && o.attachment;
      if (delta && a && a.type === "deferred_tools_delta") for (const n of a.addedNames || []) offered.add(n);
      const raw = o && o.message ? o.message.content : null;
      const content = Array.isArray(raw) ? raw : [];
      for (const c of content) {
        if (!c || c.type !== "tool_use" || typeof c.name !== "string") continue;
        called.add(c.name);
        const inp = c.input || {};
        for (const v of [inp.skill, inp.subagent_type]) if (typeof v === "string" && v.includes(":")) named.add(v);
      }
      if (cmd) {
        const texts = typeof raw === "string" ? [raw] : content.filter((c) => c && c.type === "text").map((c) => c.text);
        for (const t of texts) for (const m of String(t || "").matchAll(/<command-name>\/?([^<\s]+:[^<\s]+)<\/command-name>/g)) named.add(m[1]);
      }
    }
  }
  return { at, offered: [...offered], called: [...called], named: [...named] };
}

function cleanupDays() {
  try { const v = JSON.parse(fs.readFileSync(path.join(HOME, ".claude", "settings.json"), "utf8")).cleanupPeriodDays; return Number.isFinite(v) ? v : null; } catch { return null; }
}

function listArg(flag) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return [];
  return String(process.argv[i + 1] || "").split(",").map((x) => x.trim()).filter(Boolean);
}

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const absDir = (d) => (d.startsWith("~/") ? path.join(HOME, d.slice(2)) : d);
const folderName = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-"); // Claude Code's project folder name (lib/sessions.js)

async function main() {
  const write = process.argv.includes("--write");
  const now = Date.now(), since = now - L.UNUSED_DAYS * 24 * 60 * 60 * 1000;
  const ai = process.argv.indexOf("--agent");
  if (ai >= 0) return agentMode(String(process.argv[ai + 1] || ""), write, now, since);
  const sessions = [];
  for (const f of transcripts(PROJECTS)) {
    let at;
    try { at = fs.statSync(f).mtimeMs; } catch { continue; }
    sessions.push(await readOne(f, at, at >= since));
  }
  const u = L.applyPicks(L.unusedTools(sessions, now), { keep: listArg("--keep"), deny: listArg("--deny") });
  const { offered, ...shown } = u;
  const answer = { ...shown, groups: L.groupsOf(u), cleanupPeriodDays: cleanupDays(), extra: L.denyExtra(u) };
  if (!write) { process.stdout.write(JSON.stringify(answer, null, 2) + "\n"); return; }
  if (u.unknown.length) { process.stderr.write(`REFUSED: no offered connector matches ${u.unknown.join(", ")}; nothing written\n`); process.exit(65); }
  if (u.short) { process.stderr.write(`REFUSED: the transcripts reach back ${u.days} days, fewer than ${L.UNUSED_DAYS}; nothing written\n`); process.exit(65); }
  const file = path.join(CR_DIR, L.EXTRA_NAME);
  let text = null;
  try { text = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  const { extra, error } = L.parseExtra(text);
  if (error) { process.stderr.write(`REFUSED: ${error}; fix it first, nothing written\n`); process.exit(65); }
  if (text != null) fs.copyFileSync(file, `${file}.bak-${new Date(now).toISOString().slice(0, 10)}`);
  const next = JSON.stringify(L.merge(extra || {}, answer.extra), null, 2) + "\n";
  fs.writeFileSync(`${file}.tmp`, next, { mode: 0o644 });
  fs.renameSync(`${file}.tmp`, file);
  const back = fs.readFileSync(file, "utf8");
  if (back !== next) { process.stderr.write("FAILED: the file read back differently\n"); process.exit(1); }
  process.stdout.write(`WROTE ${file}: ${u.servers.length} connectors off, ${u.deny.length} tools denied (${u.sessions} sessions, ${u.days} days). Switchboard installs it at its next start.\n`);
}

// --agent <key>: that agent's own block, from its folder's transcripts only.
async function agentMode(key, write, now, since) {
  const cfgFile = path.join(CR_DIR, "config.json");
  const cfgText = (() => { try { return fs.readFileSync(cfgFile, "utf8"); } catch { return null; } })();
  let cfg = null;
  try { cfg = JSON.parse(cfgText); } catch { /* below */ }
  if (!cfg || typeof cfg !== "object") { process.stderr.write(`REFUSED: ${cfgFile} is missing or not JSON\n`); process.exit(65); }
  const rows = Array.isArray(cfg.roster) ? cfg.roster : [];
  const row = rows.find((r) => r && r.key === key);
  if (!row) { process.stderr.write(`REFUSED: no roster row has the key ${JSON.stringify(key)}\n`); process.exit(65); }
  if (typeof row.dir !== "string" || !row.dir) { process.stderr.write(`REFUSED: ${key} has no folder (roster dir), so its transcripts can't be told apart\n`); process.exit(65); }
  const dir = absDir(row.dir);
  const sameFolder = rows.filter((r) => r && r.key !== key && typeof r.dir === "string" && absDir(r.dir) === dir).map((r) => r.key);
  const sessions = [];
  for (const f of transcripts(path.join(PROJECTS, folderName(dir)))) {
    let at;
    try { at = fs.statSync(f).mtimeMs; } catch { continue; }
    sessions.push(await readOne(f, at, at >= since));
  }
  const enabled = L.enabledPluginsOf(readJson(path.join(HOME, ".claude", "settings.json")), readJson(path.join(dir, ".claude", "settings.json")),
    readJson(path.join(dir, ".claude", "settings.local.json")));
  const pluginNames = new Map(enabled.map((id) => [id.split("@")[0].toLowerCase(), id]));
  const isPlugin = (n) => pluginNames.has(String(n).toLowerCase());
  const keep = listArg("--keep"), deny = listArg("--deny");
  const u = L.applyPicks(L.unusedTools(sessions, now), { keep: keep.filter((n) => !isPlugin(n)), deny: deny.filter((n) => !isPlugin(n)) });
  const keepP = new Set(keep.filter(isPlugin).map((n) => pluginNames.get(n.toLowerCase())));
  const plugins = [...new Set([...L.unusedPlugins(sessions, enabled, now).filter((id) => !keepP.has(id)),
    ...deny.filter(isPlugin).map((n) => pluginNames.get(n.toLowerCase()))])].sort();
  const { extra } = L.parseExtra((() => { try { return fs.readFileSync(path.join(CR_DIR, L.EXTRA_NAME), "utf8"); } catch { return null; } })());
  const block = L.agentBlock(u, plugins, extra);
  const { offered, ...shown } = u;
  const answer = { agent: key, folder: dir, sameFolder, ...shown, groups: L.groupsOf(u), plugins, cleanupPeriodDays: cleanupDays(), block };
  if (!write) { process.stdout.write(JSON.stringify(answer, null, 2) + "\n"); return; }
  if (u.unknown.length) { process.stderr.write(`REFUSED: nothing offered matches ${u.unknown.join(", ")}; nothing written\n`); process.exit(65); }
  if (u.short) { process.stderr.write(`REFUSED: ${key}'s transcripts reach back ${u.days} days, fewer than ${L.UNUSED_DAYS}; nothing written\n`); process.exit(65); }
  if (!L.settingsOf(cfg).on) { process.stderr.write("REFUSED: lean start is off (config leanStart.on), so no agent launches with a block; nothing written\n"); process.exit(65); }
  if (!Object.keys(block).length) { process.stdout.write(`NOTHING: ${key} uses everything the shared list leaves on; config unchanged\n`); return; }
  fs.copyFileSync(cfgFile, `${cfgFile}.bak-${new Date(now).toISOString().slice(0, 10)}`);
  const ls = cfg.leanStart;
  const agents = ls.agents && typeof ls.agents === "object" && !Array.isArray(ls.agents) ? ls.agents : {};
  const next = { ...cfg, leanStart: { ...ls, agents: { ...agents, [key]: L.merge(agents[key] && typeof agents[key] === "object" ? agents[key] : {}, block) } } };
  const text = JSON.stringify(next, null, 2) + "\n";
  const mode = fs.statSync(cfgFile).mode & 0o777;
  fs.writeFileSync(`${cfgFile}.tmp`, text, { mode });
  fs.renameSync(`${cfgFile}.tmp`, cfgFile);
  if (fs.readFileSync(cfgFile, "utf8") !== text) { process.stderr.write("FAILED: config.json read back differently\n"); process.exit(1); }
  const n = (block.permissions ? block.permissions.deny.length : 0), sv = (block.deniedMcpServers || []).length, pl = Object.keys(block.enabledPlugins || {}).length;
  process.stdout.write(`WROTE ${cfgFile} leanStart.agents.${key}: ${sv} connectors off, ${n} tools denied, ${pl} plugins off (${u.sessions} sessions, ${u.days} days). Switchboard installs its file within seconds; the agent moves onto it when idle.\n`);
}

main().catch((e) => { process.stderr.write(`FAILED: ${String((e && e.message) || e)}\n`); process.exit(1); });

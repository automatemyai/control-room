#!/usr/bin/env node
// Template "quietBrowser" (keeper hook-templates.md), on PreToolUse for Bash: a command that would open a browser
// window IN FRONT (taking focus from whatever the user is typing in) is refused, with the quiet way to do it.
// Refused: Playwright Test with --headed, --ui or --debug, or PWDEBUG / HEADED set on it; `open` of a web link or of
// a browser app without -g (background). Allowed: headless runs, `open -g …`, and a window the user asked to see:
// start that one command with FOR_USER=1 (only when they asked for the window).
// Not seen: a script that opens a visible browser from inside its own code.
import { main, deny, segments, leadingEnv } from "./_lib.mjs";

const BROWSER_APP = /^(google chrome|chrome|safari|arc|firefox|brave browser|brave|microsoft edge|chromium|opera|vivaldi)(\.app)?$/i;

export function why(command) {
  for (const seg of segments(command)) {
    const { env, rest } = leadingEnv(seg);
    if (env.FOR_USER === "1") continue;
    const w = rest[0] === "npx" || rest[0] === "pnpm" || rest[0] === "yarn" || rest[0] === "bunx" ? rest.slice(1) : rest;
    if (w[0] === "playwright" && w[1] === "test") {
      if (w.some((x) => x === "--headed" || x === "--ui" || x === "--debug")) return "Playwright with a visible window";
      if (env.PWDEBUG || env.HEADED === "1") return "Playwright with a visible window";
    }
    if (rest[0] === "open" && !rest.includes("-g")) {
      const args = rest.slice(1);
      const ai = args.findIndex((x) => x === "-a" || x === "-na");
      if (ai >= 0 && BROWSER_APP.test(String(args[ai + 1] || "").replace(/^.*\//, ""))) return "a browser opened in front";
      if (args.some((x) => /^https?:\/\//i.test(x))) return "a web page opened in front";
    }
  }
  return null;
}

export function decide(input) {
  if (input.tool_name !== "Bash") return null;
  const w = why((input.tool_input || {}).command);
  if (!w) return null;
  return deny(`Refused: ${w} takes focus from the user. Run it headless, or add -g to open so it stays in the ` +
    `background. Only when the user asked to see this window: start the command with FOR_USER=1.`);
}

main(import.meta, "quietBrowser", decide);

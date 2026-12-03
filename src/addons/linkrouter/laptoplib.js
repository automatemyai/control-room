"use strict";
// "Open on laptop" (SPEC "Links"): this Mac asks the user's laptop, over SSH (Remote
// Login on the laptop), to open one web link, in its Dia profile (lib/linkroute.js) when it has one.
// 🚨 The trust link is as narrow as SSH allows: Control Room's own key (~/.control-room/laptop/, never the user's keys), and
// on the laptop that key is `restrict`ed to one forced command (LAPTOP_SCRIPT) that opens an http(s) link and nothing
// else, whatever this Mac sends. The laptop script checks the link again; this Mac only ever sends "<url> <space>".

const LinkRoute = require("./linkroute");

// A web link, normalized (spaces and controls encoded by URL), or null.
function webLink(url) {
  try {
    const u = new URL(String(url));
    if (!/^https?:$/.test(u.protocol)) return null;
    const href = u.href;
    return /^[^\s\u0000-\u001f\u007f]+$/.test(href) && href.length <= 4000 ? href : null;
  } catch { return null; }
}

// What this Mac sends (SSH_ORIGINAL_COMMAND on the laptop): "<url>" or "<url> <space>". null: not a web link.
function remoteCommand(url, rules) {
  const u = webLink(url);
  if (!u) return null;
  const s = LinkRoute.spaceFor(u, rules);
  return s ? `${u} ${s}` : u;
}

// A host name the user typed: "My-MacBook-Air.local", "ab@laptop.local". null: anything else.
function laptopHost(s) {
  const t = String(s ?? "").trim();
  return /^([a-z_][a-z0-9_.-]{0,31}@)?[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(t) ? t : null;
}

// The laptop's forced command. Splits on the first space; an unexpected space name just opens the plain way.
// A named space tries Dia's profile of that name first (the laptop's browser), then plain (the laptop's default browser). No Arc.
const LAPTOP_SCRIPT = [
  "#!/bin/zsh",
  "# Control Room's Open on laptop: the only thing its key may do on this Mac is open a web link.",
  'c=$SSH_ORIGINAL_COMMAND; u=${c%% *}; s=""',
  "[[ $c == *' '* ]] && s=${c#* }",
  "[[ $u =~ '^https?://[^[:space:][:cntrl:]]+$' ]] || { print -u2 'Not a web link.'; exit 2; }",
  "[[ $s =~ '^[[:alnum:] .-]{1,60}$' ]] || s=''",
  `[[ -n $s ]] && /usr/bin/osascript -l JavaScript ${LinkRoute.DIA_SCRIPT.map((l) => `-e '${l}'`).join(" ")} "$u" "$s" >/dev/null 2>&1 && exit 0`,
  'exec /usr/bin/open "$u"',
  "",
].join("\n");

// The one line the user pastes in the laptop's Terminal: writes the script, then adds this Mac's key (once) restricted to it.
function setupLine(pubKey) {
  const k = String(pubKey ?? "").trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ control-room-open-link$/.test(k)) return null;
  const b64 = Buffer.from(LAPTOP_SCRIPT).toString("base64");
  const entry = `restrict,command="/bin/zsh $HOME/.control-room/open-link.zsh" ${k}`;
  return `mkdir -p ~/.control-room && echo ${b64} | base64 -D > ~/.control-room/open-link.zsh && chmod 755 ~/.control-room/open-link.zsh`
    + ` && mkdir -p -m 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`
    + ` && { grep -qF '${k}' ~/.ssh/authorized_keys || echo '${entry}' >> ~/.ssh/authorized_keys; } && echo 'Open on laptop: ready'`;
}

module.exports = { remoteCommand, laptopHost, LAPTOP_SCRIPT, setupLine };

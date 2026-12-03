"use strict";
// The installed apps' bundle ids, so a shared copy names no one's company. One prefix for all of them:
// Control Room itself, its deep-link type, and each add-on's helper app. Config `appIdPrefix` (reverse-DNS, e.g.
// "com.example") sets it; unset or malformed = "local". The id is the app's identity to macOS (keychain Always
// Allow, the passkey, the Dock tile, the default browser), so a user who changes it re-grants those once.

const PART = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;
const DEFAULT = "local";

function appIdPrefix(cfg) {
  const p = cfg && cfg.appIdPrefix;
  if (typeof p !== "string" || p.length > 100) return DEFAULT;
  const parts = p.split(".");
  return parts.length >= 1 && parts.length <= 4 && parts.every((s) => PART.test(s)) ? p : DEFAULT;
}

// The id for one app: "<prefix>.<name>".
const appId = (cfg, name) => `${appIdPrefix(cfg)}.${name}`;

module.exports = { appIdPrefix, appId, DEFAULT };

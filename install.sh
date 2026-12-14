#!/bin/bash
# Control Room's one-line install, pasted by the user into Terminal on the Mac being set up:
#
#   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/automatemyai/control-room/main/install.sh)"
#   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/automatemyai/control-room/main/install.sh)" -- no-window
#
# It downloads the newest release's disk image, checks it (the release's SHA-256, the image, the app's signature),
# copies Control Room into Applications and opens it. A download made this way carries no quarantine mark, so macOS
# does not ask for "Open Anyway". With `no-window` it then walks the setup of a Mac nobody sits at
# (src/addons/link/setup-cli.js: named steps, each on a typed y) instead of opening a window.
# An app already in Applications is left as it is (it updates itself). Nothing here uses sudo.
set -euo pipefail

FEED="${CR_RELEASE_FEED:-https://api.github.com/repos/automatemyai/control-room/releases/latest}"
APP="${CR_INSTALL_TO:-/Applications}/Control Room.app"   # CR_INSTALL_TO: another folder, for a trial run
MODE="${1:-}"
say() { printf '%s\n' "$*"; }
stop() { say "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || stop "Control Room runs on a Mac."
[ "$(uname -m)" = "arm64" ] || stop "This download is for Apple silicon Macs. On an Intel Mac, build from source (the README's last section)."
# The app refuses an older macOS (its Info.plist's LSMinimumSystemVersion, set by scripts/build-app.mjs: keep the two
# numbers the same), so say it here, before anything is downloaded or changed.
MIN_OS=26
HAVE_OS="$(sw_vers -productVersion 2>/dev/null || true)"
case "${HAVE_OS%%.*}" in
  ''|*[!0-9]*) ;;
  *) [ "${HAVE_OS%%.*}" -ge "$MIN_OS" ] || stop "Control Room needs macOS $MIN_OS or newer. This Mac has macOS $HAVE_OS. Nothing was installed or changed.";;
esac
case "$MODE" in ""|no-window) ;; *) stop "Unknown choice: $MODE (leave it off, or no-window).";; esac
case "$FEED" in https://*) ;; *) stop "The release feed must be an https link.";; esac

# An app already there is never replaced, so say when it cannot run, and how to get a good one: a copy built for a
# newer macOS than this Mac's, or one with its program missing, only ever "fails again".
REDO="Move Control Room from Applications to the Trash (your settings are kept), then paste this line again."
if [ -d "$APP" ]; then
  APP_MIN="$(plutil -extract LSMinimumSystemVersion raw -o - "$APP/Contents/Info.plist" 2>/dev/null || true)"
  case "${APP_MIN%%.*}:${HAVE_OS%%.*}" in
    *[!0-9:]*|:*|*:) ;;
    *) [ "${HAVE_OS%%.*}" -ge "${APP_MIN%%.*}" ] || stop "The Control Room already in Applications is an old copy that needs macOS ${APP_MIN%%.*}; this Mac has macOS $HAVE_OS. $REDO";;
  esac
  [ -x "$APP/Contents/MacOS/Electron" ] || stop "The Control Room already in Applications is damaged and can't open. $REDO"
  say "Control Room is already in Applications; left as it is. If it won't open: $REDO"
else
  TMP="$(mktemp -d /tmp/cr-install.XXXXXX)"
  MNT=""
  cleanup() { [ -n "$MNT" ] && hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true; rm -rf "$TMP"; }
  trap cleanup EXIT
  say "Finding the newest release…"
  curl -fsSL -H "Accept: application/vnd.github+json" "$FEED" -o "$TMP/release.json" || stop "Couldn't read the release list."
  URL=""; SUM=""; i=0
  while NAME="$(plutil -extract "assets.$i.name" raw -o - "$TMP/release.json" 2>/dev/null)"; do
    case "$NAME" in *.dmg)
      URL="$(plutil -extract "assets.$i.browser_download_url" raw -o - "$TMP/release.json")"
      SUM="$(plutil -extract "assets.$i.digest" raw -o - "$TMP/release.json" 2>/dev/null || true)"
      break;;
    esac
    i=$((i + 1))
  done
  case "$URL" in https://*) ;; *) stop "The newest release has no disk image.";; esac
  case "$SUM" in sha256:*) SUM="${SUM#sha256:}";; *) stop "The release doesn't state the disk image's SHA-256, so it can't be checked. Nothing was installed.";; esac
  say "Downloading…"
  curl -fL --progress-bar "$URL" -o "$TMP/app.dmg" || stop "The download failed."
  GOT="$(shasum -a 256 "$TMP/app.dmg" | awk '{print $1}')"
  [ "$GOT" = "$SUM" ] || stop "The download doesn't match the release's SHA-256. Nothing was installed."
  hdiutil verify -quiet "$TMP/app.dmg" || stop "The disk image is damaged. Nothing was installed."
  MNT="$TMP/mnt"; mkdir "$MNT"
  hdiutil attach "$TMP/app.dmg" -nobrowse -readonly -mountpoint "$MNT" -quiet || { MNT=""; stop "The disk image didn't open."; }
  [ -d "$MNT/Control Room.app" ] || stop "The disk image holds no Control Room."
  codesign --verify --deep --strict "$MNT/Control Room.app" || stop "The app's signature doesn't check out. Nothing was installed."
  ditto "$MNT/Control Room.app" "$TMP/Control Room.app"
  mv "$TMP/Control Room.app" "$APP" || stop "Couldn't copy Control Room into Applications."
  say "Control Room is in Applications."
fi

if [ "$MODE" = "no-window" ]; then
  SETUP="$APP/Contents/Resources/app/src/addons/link/setup-cli.js"
  [ -f "$SETUP" ] || stop "This Control Room is older than the no-window setup. Open it and click Update, or: $REDO"
  ELECTRON_RUN_AS_NODE=1 exec "$APP/Contents/MacOS/Electron" "$SETUP"
else
  open -a "$APP"
  say "Control Room is open. Its setup page takes it from here."
fi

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
#
# The word `switchboard` after the `--` (alone, or with no-window) installs the app under its new name, Switchboard,
# from its own release list. Only for a Mac that has never had Control Room: a Mac that has it moves from inside that app.
set -euo pipefail

say() { printf '%s\n' "$*"; }
stop() { say "$*" >&2; exit 1; }
NAME="Control Room"; REPO="control-room"; MODE=""
for WORD in "$@"; do
  case "$WORD" in
    no-window) MODE="no-window";;
    switchboard) NAME="Switchboard"; REPO="switchboard";;
    *) stop "Unknown choice: $WORD (leave it off, or no-window, or switchboard).";;
  esac
done
FEED="${CR_RELEASE_FEED:-https://api.github.com/repos/automatemyai/$REPO/releases/latest}"
DIR="${CR_INSTALL_TO:-/Applications}"   # CR_INSTALL_TO: another folder, for a trial run
APP="$DIR/$NAME.app"

[ "$(uname -s)" = "Darwin" ] || stop "$NAME runs on a Mac."
[ "$(uname -m)" = "arm64" ] || stop "This download is for Apple silicon Macs. On an Intel Mac, build from source (the README's last section)."
# The app refuses an older macOS (its Info.plist's LSMinimumSystemVersion, set by scripts/build-app.mjs: keep the two
# numbers the same), so say it here, before anything is downloaded or changed.
MIN_OS=26
HAVE_OS="$(sw_vers -productVersion 2>/dev/null || true)"
case "${HAVE_OS%%.*}" in
  ''|*[!0-9]*) ;;
  *) [ "${HAVE_OS%%.*}" -ge "$MIN_OS" ] || stop "$NAME needs macOS $MIN_OS or newer. This Mac has macOS $HAVE_OS. Nothing was installed or changed.";;
esac
# Switchboard beside a Control Room that has not moved would be a second app over the same agents: refused. (After the
# move the old name is only a link to Switchboard, and Switchboard itself is then "already there" below.)
if [ "$NAME" = "Switchboard" ] && [ -d "$DIR/Control Room.app" ] && [ ! -L "$DIR/Control Room.app" ]; then
  stop "This Mac already has Control Room. It becomes Switchboard from inside that app, keeping its settings. Nothing was installed."
fi
case "$FEED" in https://*) ;; *) stop "The release feed must be an https link.";; esac

# An app already there is never replaced, so say when it cannot run, and how to get a good one: a copy built for a
# newer macOS than this Mac's, or one with its program missing, only ever "fails again".
REDO="Move $NAME from Applications to the Trash (your settings are kept), then paste this line again."
if [ -d "$APP" ]; then
  APP_MIN="$(plutil -extract LSMinimumSystemVersion raw -o - "$APP/Contents/Info.plist" 2>/dev/null || true)"
  case "${APP_MIN%%.*}:${HAVE_OS%%.*}" in
    *[!0-9:]*|:*|*:) ;;
    *) [ "${HAVE_OS%%.*}" -ge "${APP_MIN%%.*}" ] || stop "The $NAME already in Applications is an old copy that needs macOS ${APP_MIN%%.*}; this Mac has macOS $HAVE_OS. $REDO";;
  esac
  [ -x "$APP/Contents/MacOS/Electron" ] || stop "The $NAME already in Applications is damaged and can't open. $REDO"
  say "$NAME is already in Applications; left as it is. If it won't open: $REDO"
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
  [ -d "$MNT/$NAME.app" ] || stop "The disk image holds no $NAME."
  codesign --verify --deep --strict "$MNT/$NAME.app" || stop "The app's signature doesn't check out. Nothing was installed."
  ditto "$MNT/$NAME.app" "$TMP/$NAME.app"
  mv "$TMP/$NAME.app" "$APP" || stop "Couldn't copy $NAME into Applications."
  say "$NAME is in Applications."
fi

if [ "$MODE" = "no-window" ]; then
  SETUP="$APP/Contents/Resources/app/src/addons/link/setup-cli.js"
  [ -f "$SETUP" ] || stop "This $NAME is older than the no-window setup. Open it and click Update, or: $REDO"
  ELECTRON_RUN_AS_NODE=1 exec "$APP/Contents/MacOS/Electron" "$SETUP"
else
  open -a "$APP"
  say "$NAME is open. Its setup page takes it from here."
fi

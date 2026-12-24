# dmgbuild settings for the release image (scripts/release.mjs): the app on the left, Applications on the right,
# over build/dmg/background.png (+ @2x, drawn from background.svg by build/render-rect.swift).
# -Dapp=<path to the app, under either of its names>  -Dbackground=<path to background.png>
import os.path
format = "UDZO"
filesystem = "HFS+"
files = [defines["app"]]
symlinks = {"Applications": "/Applications"}
background = defines["background"]
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
window_rect = ((200, 160), (660, 428))  # 400 of picture + the title bar
icon_size = 128
text_size = 13
arrange_by = None
icon_locations = {os.path.basename(defines["app"]): (170, 165), "Applications": (490, 165)}

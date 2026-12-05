"""PyWebView launcher for the Novum Pipeline config editor: shows the compiled UI/dist/index.html
and exposes `API` to it as `window.pywebview.api`. Run with `python UI/launcher.py`."""
from __future__ import annotations

import os
import sys
from pathlib import Path
from threading import Timer

#----- Set before pywebview imports Qt. WSLg has no GPU passthrough, so the page renders in software. On Linux,
#      Mesa's GL and Vulkan probes then skip the GPU device too: one the user cannot open logs a dozen errors.
#      Qt's uncategorised warnings, here WebEngine's GBM and GPU-info notes, are muted -----#
os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--disable-gpu --log-level=3")
if sys.platform.startswith("linux"):
    os.environ.setdefault("LIBGL_ALWAYS_SOFTWARE", "1")
    os.environ.setdefault("VK_LOADER_DRIVERS_SELECT", "*lvp*")      # lavapipe, Mesa's software Vulkan
    os.environ.setdefault("QT_LOGGING_RULES", "default.warning=false")

import webview

from api import API

INDEX = Path(__file__).resolve().parent / "dist" / "index.html"


def main() -> None:
    if not INDEX.is_file():
        print("UI/dist/index.html is missing. Build it: cd UI && npm install && npm run build")
        sys.exit(1)
    min_w = 960
    api = API()
    window = webview.create_window("Novum Pipeline", str(INDEX), js_api=api,
                                   width=1280, height=820, min_size=(min_w, 1))

    #----- Snaps widths below min_w back, debounced: a resize mid-drag makes the window drift -----#
    timer: Timer | None = None

    def _snap_back(width, _height, *_args) -> None:
        nonlocal timer
        if timer is not None:      # the drag may have crossed back above the floor
            timer.cancel()
            timer = None
        if width >= min_w:
            return

        def _fire() -> None:
            try:                   # the live size: the height may have changed since
                if window.width < min_w:
                    window.resize(min_w, window.height)
            except Exception as exc:
                print(f"[launcher] min-width snap-back failed: {exc}")

        timer = Timer(0.12, _fire)
        timer.daemon = True
        timer.start()

    window.events.resized += _snap_back
    # Ask before a close would stop a running job or drop unsaved edits (closing fires before the check)
    window.events.closing += lambda: setattr(window, "confirm_close", api._jobs.running() or api._dirty)

    # Qt: GTK needs a system PyGObject that conda cannot see. private_mode=False keeps the theme
    # in localStorage (pywebview then serves dist/ on its fixed local port, a stable origin).
    try:
        webview.start(gui="qt", debug=False, private_mode=False, localization={
            "global.quitConfirmation": "Close the editor? Unsaved changes are lost, and a running job is stopped."})
    finally:
        api.shutdown()


if __name__ == "__main__":
    main()

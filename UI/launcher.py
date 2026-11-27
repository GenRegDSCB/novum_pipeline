"""PyWebView launcher for the Novum Pipeline config editor: shows ``UI/Novum Pipeline.html`` and
exposes ``API`` to it as ``window.pywebview.api``. Run with ``python UI/launcher.py``.
"""
from __future__ import annotations

import os
import signal
import subprocess
import time
from pathlib import Path
from threading import Lock, Timer

# Set before pywebview imports Qt. WSLg ignores Qt's scale factor, so tokens.css zooms the page.
os.environ.setdefault("QT_AUTO_SCREEN_SCALE_FACTOR", "1")
os.environ.setdefault("QT_ENABLE_HIGHDPI_SCALING", "1")
# WSLg has no GPU passthrough: skip Chromium's GPU init and the error it logs.
os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--disable-gpu --log-level=3")

import webview

from config_io import (load_config as _load_config, render_config as _render_config,
                       save_config as _save_config)


ROOT = Path(__file__).resolve().parent.parent
QUERIES_DIR = ROOT / "Data" / "Raw" / "RNAs"
TARGETS_DIR = ROOT / "Data" / "Raw" / "genomes"
CONFIG_PATH = ROOT / "Config" / "config.yaml"
HTML_PATH = ROOT / "UI" / "Novum Pipeline.html"
LOG_PATH = ROOT / "Data" / "Results" / ".pipeline.log"


#----- {name, path} per file in `directory`, the path spelled as a Browse pick spells it -----#
def _list_dir(directory: Path) -> list[dict]:
    if not directory.is_dir():
        return []
    return [{"name": entry.name, "path": _config_path(entry, folder=False)}
            for entry in sorted(directory.iterdir(), key=lambda p: p.name)
            if entry.is_file()]


#----- Where a file dialog opens: the nearest existing folder at or above `current` -----#
def _dialog_start(current: str) -> Path:
    p = Path(current) if current else ROOT
    p = p if p.is_absolute() else ROOT / p
    while not p.is_dir() and p != p.parent:
        p = p.parent
    return p if p.is_dir() else ROOT


#----- A picked path as config.yaml spells it: POSIX, ROOT-relative inside the repo, and with a
#      trailing "/" for folders -----#
def _config_path(picked: str | Path, folder: bool) -> str:
    p = Path(picked).resolve()
    try:
        text = p.relative_to(ROOT).as_posix()
    except ValueError:
        text = p.as_posix()
    return text.rstrip("/") + "/" if folder and text != "." else text


#----- Exposed to JS as `window.pywebview.api`. `_lock` serialises the run state, which the
#      status poll and Cancel can reach at the same time -----#
class API:
    def __init__(self) -> None:
        self._lock = Lock()
        self._set_run(None)

    #----- Sets the whole run state: idle when `proc` is None, else a fresh run -----#
    def _set_run(self, proc: "subprocess.Popen | None") -> None:
        self._proc = proc
        self._started_at: float | None = time.time() if proc else None
        self._finished_at: float | None = None
        self._cancelled = False

    #----- file pickers used by the React form -----#

    def list_queries(self) -> list[dict]:
        return _list_dir(QUERIES_DIR)

    def list_targets(self) -> list[dict]:
        return _list_dir(TARGETS_DIR)

    #----- Native dialog for a "file" or a "folder"; {"ok": False} when the user cancels -----#
    def pick_path(self, kind: str, current: str = "") -> dict:
        folder = kind == "folder"
        dialog = webview.FileDialog.FOLDER if folder else webview.FileDialog.OPEN
        picked = webview.windows[0].create_file_dialog(
            dialog, directory=str(_dialog_start(current)))
        if not picked:
            return {"ok": False}
        return {"ok": True, "path": _config_path(picked[0], folder)}

    #----- config load and save -----#

    def load_config(self) -> dict:
        return _load_config(CONFIG_PATH)

    #----- Write config.yaml, turning an OS error into a result the UI can show -----#
    def save_config(self, config: dict) -> dict:
        try:
            return _save_config(CONFIG_PATH, config)
        except OSError as exc:
            return {"ok": False, "error": str(exc)}

    #----- The text Save would write, for the YAML panel; writes nothing -----#
    def preview_config(self, config: dict) -> dict:
        try:
            return {"ok": True, "text": _render_config(CONFIG_PATH, config)[0]}
        except OSError as exc:
            return {"ok": False, "error": str(exc)}

    #----- pipeline lifecycle -----#

    #----- A run is live only while a process exists AND has not exited -----#
    def _is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    #----- Last `max_lines` of the run log, reading only its final `max_bytes` -----#
    @staticmethod
    def _read_log_tail(max_lines: int = 80, max_bytes: int = 65536) -> str:
        try:
            with LOG_PATH.open("rb") as fh:
                fh.seek(0, os.SEEK_END)
                fh.seek(max(0, fh.tell() - max_bytes))
                tail = fh.read().decode("utf-8", "replace")
        except OSError:
            return ""
        return "\n".join(tail.splitlines()[-max_lines:])

    #----- Saves the config, then launches snakemake against it -----#
    def run_pipeline(self, config: dict) -> dict:
        with self._lock:
            if self._is_running():
                return {
                    "ok": False,
                    "error": "Pipeline already running",
                    "pid": self._proc.pid,
                }
            save_result = self.save_config(config)
            if not save_result["ok"]:
                return save_result
            # Harvest a previous run that exited unpolled, so a failed launch reads as idle.
            self._set_run(None)
            try:
                LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
                # The child keeps its own copy of the fd.
                with LOG_PATH.open("w") as log:
                    proc = subprocess.Popen(
                        ["snakemake", "--use-conda", "--cores", "all"],
                        cwd=str(ROOT),
                        stdout=log,
                        stderr=subprocess.STDOUT,
                    )
            except FileNotFoundError as exc:
                return {"ok": False, "error": f"snakemake not found on PATH ({exc})"}
            except OSError as exc:
                return {"ok": False, "error": f"could not start snakemake ({exc})"}
            self._set_run(proc)
            return {
                "ok": True,
                "pid": proc.pid,
                "log_path": str(LOG_PATH),
            }

    #----- Polled ~1/s by the UI. A finished state stays until acknowledge_pipeline -----#
    def pipeline_status(self) -> dict:
        with self._lock:
            if self._proc is None:
                return {"state": "idle"}

            if self._proc.poll() is None:
                return {
                    "state": "running",
                    "pid": self._proc.pid,
                    "elapsed": time.time() - self._started_at,
                }

            if self._finished_at is None:          # first poll after the process exited
                self._finished_at = time.time()

            code = self._proc.returncode
            state = "cancelled" if self._cancelled else "succeeded" if code == 0 else "failed"
            result = {
                "state": state,
                "pid": self._proc.pid,
                "returncode": code,
                "elapsed": self._finished_at - self._started_at,
                "log_path": str(LOG_PATH),
            }
            if state in ("failed", "cancelled"):
                result["log_tail"] = self._read_log_tail()
            return result

    #----- SIGTERM the run; `_cancelled` makes its exit read as cancelled, not failed -----#
    def cancel_pipeline(self) -> dict:
        with self._lock:
            if not self._is_running():
                return {"ok": False, "error": "No pipeline running"}
            self._cancelled = True
            try:
                self._proc.send_signal(signal.SIGTERM)
            except OSError as exc:
                return {"ok": False, "error": str(exc)}
            return {"ok": True, "pid": self._proc.pid}

    #----- Drops the sticky terminal status so the UI returns to idle -----#
    def acknowledge_pipeline(self) -> dict:
        with self._lock:
            if self._is_running():
                return {"ok": False, "error": "Pipeline still running"}
            self._set_run(None)
            return {"ok": True}


#----- Builds the PyWebView window, wires the min-width snap-back, and starts the Qt loop -----#
def main() -> None:
    min_w = 960                     # the cards break at ~768 CSS px: 768 x --ui-zoom (tokens.css)
    api = API()
    window = webview.create_window(
        "Novum Pipeline",
        str(HTML_PATH),
        js_api=api,
        width=1280,
        height=820,
        min_size=(min_w, 1),
    )
    #----- Snaps widths below min_w back, debounced: a resize mid-drag makes the window drift -----#
    timer: Timer | None = None

    def _snap_back(width, _height, *_args) -> None:
        nonlocal timer
        # Cancel any pending snap: the drag may have crossed back above the floor.
        if timer is not None:
            timer.cancel()
            timer = None
        if width >= min_w:
            return

        def _fire() -> None:
            try:                    # the live size: the height may have changed since
                w = window.width
                h = window.height
            except Exception as exc:
                print(f"[launcher] min-width snap-back: live size read failed: {exc}")
                return
            if w >= min_w:
                return
            try:
                window.resize(min_w, h)
            except Exception as exc:
                print(f"[launcher] min-width snap-back failed: {exc}")

        timer = Timer(0.12, _fire)
        timer.daemon = True
        timer.start()

    window.events.resized += _snap_back

    # Qt: GTK needs a system PyGObject that conda cannot see. private_mode=False keeps the theme
    # across launches. start() returns on window close; a run left live would hold Snakemake's lock.
    try:
        webview.start(gui="qt", debug=False, private_mode=False)
    finally:
        api.cancel_pipeline()


if __name__ == "__main__":
    main()

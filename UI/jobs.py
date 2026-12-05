"""One child process at a time (a Snakemake run or a sample preparation), its log and progress.
pywebview calls the API from worker threads, so every method holds `_lock`."""
from __future__ import annotations

import os
import re
import signal
import subprocess
import time
from pathlib import Path
from threading import Lock

#----- Progress lines: Snakemake's step count, and fetch_genomes' "[  i/N] name ..." -----#
PROGRESS = {"run": re.compile(r"(\d+) of (\d+) steps \(\d+%\) done"),
            "prepare": re.compile(r"\[\s*(\d+)/(\d+)\]")}


def read_tail(path, max_bytes=65536):
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            fh.seek(max(0, fh.tell() - max_bytes))
            return fh.read().decode("utf-8", "replace")
    except OSError:
        return ""


#----- (done, total) from the last progress line in `text`, else (None, None) -----#
def progress(kind, text):
    matches = PROGRESS[kind].findall(text)
    return tuple(map(int, matches[-1])) if matches else (None, None)


class Jobs:
    def __init__(self):
        self._lock = Lock()
        self._reset()

    def _reset(self):
        self._proc = None
        self.kind, self.command, self.log_path = None, "", None
        self.started_at = None
        self._cancelled = False

    def _live(self):
        return self._proc is not None and self._proc.poll() is None

    def running(self):
        with self._lock:
            return self._live()

    #----- Launch `argv` with stdout+stderr in `log_path`; raises if a job is live or it cannot start -----#
    def start(self, kind, argv, cwd, log_path, display):
        with self._lock:
            if self._live():
                raise RuntimeError("Another job is still running.")
            self._reset()
            log_path = Path(log_path)
            log_path.parent.mkdir(parents=True, exist_ok=True)
            with log_path.open("w") as log:      # the child keeps its own copy of the fd
                # Its own process group, so cancel() reaches Snakemake's jobs too
                proc = subprocess.Popen([str(a) for a in argv], cwd=str(cwd), stdout=log,
                                        stderr=subprocess.STDOUT, start_new_session=True)
            self._proc, self.kind, self.command, self.log_path = proc, kind, display, log_path
            self.started_at = time.time()

    #----- The job's state for the UI's poll; a finished state stays until acknowledge() -----#
    def status(self):
        with self._lock:
            if self._proc is None:
                return {"state": "idle", "kind": None}
            code = self._proc.poll()
            state = ("running" if code is None else "cancelled" if self._cancelled
                     else "succeeded" if code == 0 else "failed")
            tail = read_tail(self.log_path)
            done, total = progress(self.kind, tail)
            log = "\n".join(tail.splitlines()[-200:])
            return {"state": state, "kind": self.kind, "command": self.command,
                    "log": log, "log_path": str(self.log_path),
                    "returncode": code, "done": done, "total": total}

    #----- Ctrl-C the job's group: Snakemake reads SIGTERM as "finish running jobs first" -----#
    def cancel(self):
        with self._lock:
            if not self._live():
                return {"ok": False, "error": "No job is running."}
            self._cancelled = True
            os.killpg(self._proc.pid, signal.SIGINT)
            return {"ok": True}

    def acknowledge(self):
        with self._lock:
            if self._live():
                return {"ok": False, "error": "The job is still running."}
            self._reset()
            return {"ok": True}

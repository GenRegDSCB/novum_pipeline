"""The bridge exposed to the React front end as `window.pywebview.api`. Every public method
returns a JSON-safe dict and never raises: an error becomes {"ok": False, "error": ...}."""
from __future__ import annotations

import csv
import functools
import json
import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path

from config_io import load_config, render_config, save_config
from config_model import emit, hydrate, validate
from jobs import Jobs
from pairs import parse_pairs as _parse_pairs   # data-prep/ is on sys.path via config_io

ROOT = Path(__file__).resolve().parent.parent
MAX_PAIRS_BYTES = 1 << 20
NOT_LOADED = ("The config file has not loaded, so it is not overwritten. "
              "Fix or reload Config/config.yaml first.")
CHANGED = "Config/config.yaml changed on disk since the editor loaded it. Reload it first."


#----- Wraps a public method so an exception reaches JS as {"ok": False, "error"} -----#
def _safe(method):
    @functools.wraps(method)
    def wrapper(*args, **kwargs):
        try:
            return method(*args, **kwargs)
        except Exception as exc:
            return {"ok": False, "error": str(exc) or type(exc).__name__}
    return wrapper


#----- "-" in prep_report.tsv means none -----#
def _field(value):
    return None if value in ("-", "") else value


class API:
    def __init__(self, root: Path = ROOT):
        self._root = Path(root)
        self._config_path = self._root / "Config" / "config.yaml"
        self._jobs = Jobs()
        self._loaded = False
        self._disk = None                     # the file's bytes as last loaded or written
        self._dirty = False                   # unsaved edits in the page: the launcher asks before closing
        self._prep_dir = None
        self._start_lock = threading.Lock()   # pywebview runs each JS call on its own thread

    #----- A picked path as config.yaml spells it: POSIX, root-relative, a folder ends in "/" -----#
    def _config_spelling(self, picked, folder=False):
        p = Path(os.path.abspath(picked))    # not resolve(): a symlinked input folder keeps its own name
        try:
            text = p.relative_to(self._root.resolve()).as_posix()
        except ValueError:
            text = p.as_posix()
        return text.rstrip("/") + "/" if folder and text != "." else text

    #----- Where a dialog opens: the nearest existing folder at or above `current` -----#
    def _dialog_start(self, current):
        p = Path(current) if current else self._root
        p = p if p.is_absolute() else self._root / p
        while not p.is_dir() and p != p.parent:
            p = p.parent
        return p if p.is_dir() else self._root

    #----- config -----#

    def _read_disk(self):
        return self._config_path.read_bytes() if self._config_path.is_file() else None

    #----- Save, refused when something else wrote the file since the editor loaded or wrote it -----#
    def _write(self, config):
        if not self._loaded:
            return {"ok": False, "error": NOT_LOADED}
        if self._read_disk() != self._disk:
            return {"ok": False, "error": CHANGED, "changed": True}
        result = save_config(self._config_path, config)
        self._disk = self._read_disk()
        return result

    @_safe
    def load_config(self):
        self._loaded = False
        self._disk = self._read_disk()
        raw = load_config(self._config_path)
        result = {"ok": True, **hydrate(raw or {}), "missing": raw is None}
        try:
            json.dumps(result, allow_nan=False)   # pywebview serializes after return, past _safe; the page's JSON has no inf
        except (TypeError, ValueError) as exc:
            return {"ok": False, "error": f"Config/config.yaml holds a value the editor cannot show: {exc}"}
        self._loaded = True
        return result

    @_safe
    def preview_config(self, state):
        return {"ok": True, "text": render_config(self._config_path, emit(state))[0]}

    @_safe
    def validate_config(self, state):
        return self._problems(state)[1]

    #----- What Save would write, and what stops Run: emit's refusals, the Snakefile's checks, missing inputs -----#
    def _problems(self, state):
        try:
            config = emit(state)
        except ValueError as exc:
            return None, {"errors": [{"step": "samples", "msg": str(exc)}]}
        result = validate(config)
        result["errors"] += self._missing_inputs(config)
        return config, result

    #----- Snakemake would stop at once on an input file that is not there -----#
    def _missing_inputs(self, config):
        what = {"queries": "miRNA file", "targets": "genome file"}
        return [{"step": "samples", "msg": f"Sample '{key}': the {what[block]} {path} does not exist."}
                for block in what for key, path in (config.get(block) or {}).items()
                if path and not (self._root / path).is_file()]

    @_safe
    def save_config(self, state):
        return self._write(emit(state))

    def set_dirty(self, flag):
        self._dirty = bool(flag)
        return {"ok": True}

    #----- files -----#

    @_safe
    def list_files(self):
        def files(folder):
            folder = self._root / folder
            if not folder.is_dir():
                return []
            return [p.relative_to(self._root).as_posix() for p in sorted(folder.iterdir(), key=lambda p: p.name)
                    if p.is_file() and not p.name.startswith(".")]
        return {"query": files("Data/Raw/RNAs"), "target": files("Data/Raw/genomes")}

    #----- A native file dialog: the picked path, or None when it was cancelled -----#
    def _file_dialog(self, folder, start):
        import webview                       # lazy: the launcher sets Qt env vars first
        picked = webview.windows[0].create_file_dialog(
            webview.FileDialog.FOLDER if folder else webview.FileDialog.OPEN, directory=str(start))
        return picked[0] if picked else None

    #----- A cancelled dialog is not an error: path / text is None -----#
    @_safe
    def pick_path(self, kind, current=""):
        folder = kind == "folder"
        picked = self._file_dialog(folder, self._dialog_start(current))
        return {"ok": True, "path": picked and self._config_spelling(picked, folder)}

    @_safe
    def open_pairs_file(self):
        picked = self._file_dialog(False, self._root)
        if not picked:
            return {"ok": True, "text": None}
        path = Path(picked)
        if path.stat().st_size > MAX_PAIRS_BYTES:
            return {"ok": False, "error": f"{path.name} is larger than 1 MiB; is it a pairs file?"}
        return {"ok": True, "text": path.read_text(encoding="utf-8", errors="replace")}

    @_safe
    def parse_pairs(self, text):
        groups, bad = _parse_pairs(text or "")
        return {"groups": [[taxon, mirnas] for taxon, mirnas in groups.items()],
                "bad": [lineno for lineno, _ in bad]}

    #----- jobs -----#

    def _drop_prep_dir(self):
        if self._prep_dir is not None:
            shutil.rmtree(self._prep_dir, ignore_errors=True)
            self._prep_dir = None

    #----- Both start methods hold _start_lock, so the running() check and the start are one step -----#
    @_safe
    def run_pipeline(self, state):
        with self._start_lock:
            if self._jobs.running():
                return {"ok": False, "error": "Another job is still running."}
            if not self._loaded:
                return {"ok": False, "error": NOT_LOADED}
            config, problems = self._problems(state)
            if problems["errors"]:
                return {"ok": False, "error": problems["errors"][0]["msg"]}
            if not shutil.which("snakemake"):    # before the save, so a failed start writes nothing
                return {"ok": False, "error": "snakemake not found on PATH"}
            saved = self._write(config)
            if not saved["ok"]:
                return saved
            self._drop_prep_dir()
            argv = ["snakemake", "--use-conda", "--cores", "all"]
            self._jobs.start("run", argv, self._root, self._root / "Data" / "Results" / ".pipeline.log",
                             " ".join(argv))
            return {"ok": True, "job": self._jobs.status()}

    #----- prepare_inputs.py against a scratch config, so Config/config.yaml is never written -----#
    @_safe
    def prepare_samples(self, text):
        with self._start_lock:
            if self._jobs.running():
                return {"ok": False, "error": "Another job is still running."}
            if not _parse_pairs(text or "")[0]:
                return {"ok": False, "error": "No valid taxon and miRNA pair was found."}
            self._drop_prep_dir()
            self._prep_dir = Path(tempfile.mkdtemp(prefix="novum-prepare-"))
            pairs = self._prep_dir / "pairs.txt"
            pairs.write_text(text)
            scratch = self._prep_dir / "config.yaml"
            scratch.write_text("queries:\ntargets:\n")
            self._jobs.start("prepare", [sys.executable, "-u", self._root / "data-prep" / "prepare_inputs.py",
                                         "--pairs", pairs, "--config", scratch],
                             self._root, self._prep_dir / "prepare.log",
                             "python data-prep/prepare_inputs.py --pairs pairs.txt")
            return {"ok": True, "job": self._jobs.status()}

    #----- A finished preparation: the samples it wrote and the report rows of this run -----#
    def _prepare_result(self):
        try:
            samples = hydrate(load_config(self._prep_dir / "config.yaml") or {})["samples"]
        except ValueError:
            samples = []
        by_key = {s["key"]: s for s in samples}
        rows = {}
        report = self._root / "data-prep" / "prep_report.tsv"
        if report.is_file() and report.stat().st_mtime >= self._jobs.started_at:
            with report.open(newline="", errors="replace") as fh:
                for f in csv.DictReader(fh, delimiter="\t", quoting=csv.QUOTE_NONE):
                    taxon = f.get("TAXON") or ""
                    row = rows.setdefault(taxon, {
                        "key": taxon, "gstatus": f.get("GENOME_STATUS"),
                        "accession": _field(f.get("ACCESSION")), "assembly": _field(f.get("ASSEMBLY_NAME")),
                        "genome_path": _field(f.get("GENOME_PATH")), "rna_status": f.get("RNA_STATUS"),
                        "mirnas": [], "sample": by_key.get(taxon)})
                    row["mirnas"].append({"raw": f.get("MIRNA_INPUT"), "status": f.get("MIRNA_STATUS"),
                                          "resolved": _field(f.get("MIRNA_RESOLVED"))})
        return {"samples": samples, "rows": list(rows.values())}

    @_safe
    def job_status(self):
        status = self._jobs.status()
        if status["kind"] == "prepare" and status["state"] != "running" and self._prep_dir:
            status["result"] = self._prepare_result()
        return status

    @_safe
    def cancel_job(self):
        return self._jobs.cancel()

    @_safe
    def acknowledge_job(self):
        result = self._jobs.acknowledge()
        if result["ok"]:
            self._drop_prep_dir()
        return result

    #----- Called by the launcher when the window closes: a live run would hold Snakemake's lock -----#
    def shutdown(self):
        try:
            if self._jobs.running():
                self._jobs.cancel()
            self._drop_prep_dir()
        except Exception:
            pass

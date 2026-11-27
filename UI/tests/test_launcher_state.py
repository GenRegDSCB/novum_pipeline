"""Covers launcher.API: the run states the overlay polls (a finished state stays until
acknowledge_pipeline), path spelling, file dialogs and window close. pywebview is stubbed.
"""

from __future__ import annotations

import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
sys.modules.setdefault("webview", types.SimpleNamespace(create_window=None, start=None))
sys.path.insert(0, str(ROOT / "UI"))

import launcher  # noqa: E402  (needs the stub above in place first)


class FakePopen:
    """Minimal Popen stand-in: `poll()` returns None until `finish()` sets a code."""

    def __init__(self, pid: int = 4242) -> None:
        self.pid = pid
        self.returncode = None
        self.signals: list[int] = []

    def poll(self):
        return self.returncode

    def finish(self, code: int = 0) -> None:
        self.returncode = code

    def send_signal(self, sig) -> None:
        self.signals.append(sig)


@pytest.fixture
def api():
    return launcher.API()


def _start(api, proc=None):
    proc = proc or FakePopen()
    api._set_run(proc)
    return proc


def test_starts_idle(api):
    assert api.pipeline_status() == {"state": "idle"}


def test_running_reports_pid_and_elapsed(api):
    proc = _start(api)
    status = api.pipeline_status()
    assert status["state"] == "running"
    assert status["pid"] == proc.pid
    assert status["elapsed"] >= 0


@pytest.mark.parametrize("code, expected", [(0, "succeeded"), (1, "failed"), (255, "failed")])
def test_exit_code_selects_terminal_state(api, code, expected):
    proc = _start(api)
    proc.finish(code)
    status = api.pipeline_status()
    assert status["state"] == expected
    assert status["returncode"] == code


def test_cancel_marks_the_exit_cancelled_not_failed(api):
    # SIGTERM exits non-zero; `_cancelled` keeps a user stop from reading as a failure.
    proc = _start(api)
    assert api.cancel_pipeline()["ok"] is True
    assert proc.signals, "cancel_pipeline should have signalled the process"
    proc.finish(-15)
    assert api.pipeline_status()["state"] == "cancelled"


def test_terminal_state_is_sticky_across_polls(api):
    # The 1 Hz poll relies on a finished run reporting its outcome, not idle.
    proc = _start(api)
    proc.finish(0)
    assert [api.pipeline_status()["state"] for _ in range(4)] == ["succeeded"] * 4


def test_elapsed_freezes_once_finished(api):
    proc = _start(api)
    proc.finish(0)
    first = api.pipeline_status()["elapsed"]
    assert api.pipeline_status()["elapsed"] == first


def test_acknowledge_returns_to_idle_only_when_stopped(api):
    proc = _start(api)
    assert api.acknowledge_pipeline() == {"ok": False, "error": "Pipeline still running"}
    proc.finish(0)
    assert api.acknowledge_pipeline() == {"ok": True}
    assert api.pipeline_status() == {"state": "idle"}


def test_cancel_without_a_run_is_refused(api):
    assert api.cancel_pipeline()["ok"] is False


def test_failed_run_carries_the_log_tail_and_success_does_not(api, monkeypatch):
    monkeypatch.setattr(launcher.API, "_read_log_tail", staticmethod(lambda **_: "boom"))
    proc = _start(api)
    proc.finish(2)
    assert api.pipeline_status()["log_tail"] == "boom"

    api2 = launcher.API()
    ok = _start(api2)
    ok.finish(0)
    assert "log_tail" not in api2.pipeline_status()


@pytest.fixture
def launchable(tmp_path, monkeypatch):
    # run_pipeline with the save, the log path and Popen stubbed; returns the procs launched.
    launched: list[FakePopen] = []

    def popen(*_a, stdout=None, **_k):
        launched.append(FakePopen(pid=len(launched) + 1))
        launched[-1].stdout = stdout
        return launched[-1]

    monkeypatch.setattr(launcher.API, "save_config", lambda self, cfg: {"ok": True})
    monkeypatch.setattr(launcher, "LOG_PATH", tmp_path / ".pipeline.log")
    monkeypatch.setattr(launcher.subprocess, "Popen", popen)
    return launched


def test_the_parent_holds_no_handle_on_the_run_log(api, launchable):
    # The child writes through its own copy of the fd; nothing is left for the parent to close.
    assert api.run_pipeline({})["ok"] is True
    assert launchable[0].stdout.closed


def test_relaunch_after_a_run_that_exited_unpolled(api, launchable):
    assert api.run_pipeline({})["ok"] is True
    launchable[0].finish(0)
    assert api.run_pipeline({})["ok"] is True
    assert api.pipeline_status()["pid"] == launchable[1].pid


def test_failed_relaunch_does_not_resurrect_the_previous_run(api, launchable, monkeypatch):
    api.run_pipeline({})
    launchable[0].finish(1)

    def missing(*_a, **_k):
        raise FileNotFoundError("snakemake")

    monkeypatch.setattr(launcher.subprocess, "Popen", missing)
    assert api.run_pipeline({})["ok"] is False
    assert api.pipeline_status() == {"state": "idle"}


def test_list_dir_paths_are_root_relative_posix(tmp_path, monkeypatch):
    # This path goes into config.yaml: repo-relative and POSIX on every platform.
    monkeypatch.setattr(launcher, "ROOT", tmp_path)
    directory = tmp_path / "Data" / "Raw" / "RNAs"
    directory.mkdir(parents=True)
    (directory / "b.fa").write_text(">b\n")
    (directory / "a.fa").write_text(">a\n")
    (directory / "sub").mkdir()

    assert launcher._list_dir(directory) == [
        {"name": "a.fa", "path": "Data/Raw/RNAs/a.fa"},
        {"name": "b.fa", "path": "Data/Raw/RNAs/b.fa"},
    ]


def test_list_dir_of_a_missing_directory_is_empty(tmp_path):
    assert launcher._list_dir(tmp_path / "nope") == []


#----- Native file dialogs: the path spelling that lands in config.yaml -----#

def test_picked_paths_outside_the_repo_stay_absolute(tmp_path):
    assert launcher._config_path(str(tmp_path / "q.fa"), folder=False) \
        == (tmp_path / "q.fa").resolve().as_posix()


def test_dialog_starts_at_the_nearest_existing_folder():
    assert launcher._dialog_start("Data/Raw/RNAs/missing.fa") == launcher.ROOT / "Data" / "Raw" / "RNAs"
    assert launcher._dialog_start("no/such/dir") == launcher.ROOT
    assert launcher._dialog_start("") == launcher.ROOT


class FakeWindow:
    def __init__(self, picked):
        self.picked, self.calls = picked, []

    def create_file_dialog(self, dialog, directory=""):
        self.calls.append((dialog, directory))
        return self.picked


@pytest.mark.parametrize("kind, picked, expected", [
    ("folder", ("{root}/Data/Results",), {"ok": True, "path": "Data/Results/"}),
    ("file", ("{root}/Config/config.yaml",), {"ok": True, "path": "Config/config.yaml"}),
    ("file", None, {"ok": False}),
])
def test_pick_path_opens_the_right_dialog(api, monkeypatch, kind, picked, expected):
    dialogs = types.SimpleNamespace(OPEN=10, FOLDER=20)
    window = FakeWindow(picked and tuple(p.format(root=launcher.ROOT) for p in picked))
    monkeypatch.setattr(launcher.webview, "FileDialog", dialogs, raising=False)
    monkeypatch.setattr(launcher.webview, "windows", [window], raising=False)
    assert api.pick_path(kind, "Data/Results/") == expected
    assert window.calls == [(dialogs.FOLDER if kind == "folder" else dialogs.OPEN,
                             str(launcher.ROOT / "Data" / "Results"))]


def test_a_launch_error_is_returned_not_raised(api, launchable, monkeypatch):
    # Raised, it froze the run screen: the page waits for an end state that never comes.
    def denied(*_a, **_k):
        raise PermissionError("Permission denied: '.pipeline.log'")

    monkeypatch.setattr(launcher.subprocess, "Popen", denied)
    res = api.run_pipeline({})
    assert res["ok"] is False
    assert "Permission denied" in res["error"]
    assert api.pipeline_status() == {"state": "idle"}


def test_preview_returns_the_text_save_would_write(api, tmp_path, monkeypatch):
    p = tmp_path / "config.yaml"
    p.write_text("threads: 1  # per job\n")
    monkeypatch.setattr(launcher, "CONFIG_PATH", p)
    assert api.preview_config({"threads": 4}) == {"ok": True, "text": "threads: 4  # per job\n"}


class Hook(list):
    """pywebview event stand-in: `+=` registers a handler."""

    def __iadd__(self, handler):
        self.append(handler)
        return self


def test_closing_the_window_cancels_a_live_run(monkeypatch):
    # start() returns on window close; a run left live would hold Snakemake's lock.
    procs = []

    def create_window(*_a, js_api, **_k):
        procs.append(_start(js_api))               # a run is live while the window is open
        return types.SimpleNamespace(events=types.SimpleNamespace(resized=Hook()))

    monkeypatch.setattr(launcher.webview, "create_window", create_window)
    monkeypatch.setattr(launcher.webview, "start", lambda **_k: None)
    launcher.main()
    assert procs[0].signals == [launcher.signal.SIGTERM]

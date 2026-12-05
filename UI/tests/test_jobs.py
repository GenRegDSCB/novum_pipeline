from __future__ import annotations

import sys
import time

import pytest

from jobs import Jobs, progress


def _wait(jobs, state, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        status = jobs.status()
        if status["state"] == state:
            return status
        time.sleep(0.05)
    raise AssertionError(f"never reached {state}: {jobs.status()}")


def _start(jobs, tmp_path, code, kind="run"):
    jobs.start(kind, [sys.executable, "-u", "-c", code], tmp_path, tmp_path / "job.log", "fake job")


def test_a_job_runs_then_succeeds_with_progress(tmp_path):
    jobs = Jobs()
    _start(jobs, tmp_path, "import time\nprint('1 of 4 steps (25%) done')\n"
                           "print('3 of 4 steps (75%) done')\ntime.sleep(0.5)")
    status = jobs.status()
    assert status["state"] == "running" and status["command"] == "fake job"
    assert jobs.acknowledge()["ok"] is False
    status = _wait(jobs, "succeeded")
    assert (status["done"], status["total"], status["returncode"]) == (3, 4, 0)
    assert "3 of 4" in status["log"]
    assert jobs.acknowledge()["ok"] is True
    assert jobs.status()["state"] == "idle"


def test_cancel_reads_cancelled(tmp_path):
    jobs = Jobs()
    _start(jobs, tmp_path, "import time\ntime.sleep(30)")
    with pytest.raises(RuntimeError):
        _start(jobs, tmp_path, "pass")
    assert jobs.cancel()["ok"] is True
    _wait(jobs, "cancelled")
    assert jobs.cancel()["ok"] is False


def test_non_zero_exit_reads_failed(tmp_path):
    jobs = Jobs()
    _start(jobs, tmp_path, "import sys\nprint('boom', file=sys.stderr)\nsys.exit(3)")
    status = _wait(jobs, "failed")
    assert status["returncode"] == 3 and "boom" in status["log"]


def test_progress_patterns():
    assert progress("prepare", "  [  1/12] 'a' ... ok\n  [ 10/12] 'b' ... ") == (10, 12)
    assert progress("run", "2 of 9 steps (22%) done\nx\n7 of 9 steps (78%) done") == (7, 9)
    assert progress("run", "nothing yet") == (None, None)

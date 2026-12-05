from __future__ import annotations

import os
import shutil
import json
import threading
import time
from pathlib import Path

import pytest

from api import API

SHIPPED = Path(__file__).resolve().parents[2] / "Config" / "config.yaml"


@pytest.fixture
def repo(tmp_path):
    (tmp_path / "Config").mkdir()
    shutil.copy(SHIPPED, tmp_path / "Config" / "config.yaml")
    return tmp_path


def _loaded_state(api):
    result = api.load_config()
    assert result["ok"] is True, result
    return {"cfg": result["cfg"], "samples": result["samples"]}


def test_save_is_refused_before_a_load_and_after_a_bad_load(repo):
    api = API(root=repo)
    state = {"cfg": {}, "samples": []}
    config = repo / "Config" / "config.yaml"
    assert api.save_config(state)["ok"] is False
    config.write_text("queries: [unterminated\n")
    result = api.load_config()
    assert result["ok"] is False and "Line 2" in result["error"]
    assert api.save_config(state)["ok"] is False
    assert api.run_pipeline(state)["ok"] is False
    assert config.read_text() == "queries: [unterminated\n"


def test_a_top_level_list_is_refused_and_a_missing_file_is_ok(repo):
    api = API(root=repo)
    config = repo / "Config" / "config.yaml"
    config.write_text("- a\n- b\n")
    assert api.load_config()["ok"] is False
    config.unlink()
    result = api.load_config()
    assert result["ok"] is True and result["missing"] is True and result["samples"] == []
    assert api.save_config({"cfg": result["cfg"], "samples": []})["ok"] is True


def test_load_then_save_keeps_the_file_and_preview_is_what_save_writes(repo):
    api = API(root=repo)
    state = _loaded_state(api)
    state["cfg"]["threads"] = 3
    preview = api.preview_config(state)["text"]
    result = api.save_config(state)
    assert result["ok"] is True and result["comments_kept"] is True
    written = (repo / "Config" / "config.yaml").read_text()
    assert written == preview
    comments = lambda text: [l[l.index("#"):] for l in text.splitlines() if "#" in l]
    assert comments(written) == comments(SHIPPED.read_text())


def test_save_refuses_a_repeated_sample_name(repo):
    api = API(root=repo)
    state = _loaded_state(api)
    state["samples"].append(dict(state["samples"][0]))
    assert api.save_config(state)["ok"] is False
    errors = api.validate_config(state)["errors"]
    assert [e["step"] for e in errors] == ["samples"]


def test_save_refuses_a_file_changed_since_the_load(repo):
    api = API(root=repo)
    state = _loaded_state(api)
    config = repo / "Config" / "config.yaml"
    config.write_text(config.read_text() + "# edited elsewhere\n")
    result = api.save_config(state)
    assert result["ok"] is False and result["changed"] is True
    assert config.read_text().endswith("# edited elsewhere\n")
    api.load_config()
    assert api.save_config(state)["ok"] is True
    assert api.save_config(state)["ok"] is True      # its own write is not a change


def test_a_picked_file_in_a_symlinked_folder_keeps_the_links_name(repo, tmp_path_factory):
    outside = tmp_path_factory.mktemp("disk")
    (repo / "Data" / "Raw").mkdir(parents=True)
    (repo / "Data" / "Raw" / "genomes").symlink_to(outside)
    picked = repo / "Data" / "Raw" / "genomes" / "g.fna"
    assert API(root=repo)._config_spelling(picked) == "Data/Raw/genomes/g.fna"


def test_list_files_skips_folders_and_dotfiles(repo):
    rnas = repo / "Data" / "Raw" / "RNAs"
    rnas.mkdir(parents=True)
    for name in ("b.fa", "a.fa", ".hidden"):
        (rnas / name).write_text(">x\nA\n")
    (rnas / "sub").mkdir()
    assert API(root=repo).list_files() == {"query": ["Data/Raw/RNAs/a.fa", "Data/Raw/RNAs/b.fa"],
                                           "target": []}


def test_list_files_keeps_a_symlinks_own_name(repo, tmp_path_factory):
    outside = tmp_path_factory.mktemp("outside") / "big.fna"
    outside.write_text(">x\nA\n")
    genomes = repo / "Data" / "Raw" / "genomes"
    genomes.mkdir(parents=True)
    (genomes / "big.fna").symlink_to(outside)
    assert API(root=repo).list_files()["target"] == ["Data/Raw/genomes/big.fna"]


@pytest.mark.parametrize("value, word", [("{rng_seed: 2026-01-01}", "date"), ("{max_target_length: .inf}", "inf")])
def test_a_value_json_cannot_carry_fails_the_load(repo, value, word):
    (repo / "Config" / "config.yaml").write_text(f"rnacalibrate: {value}\n")
    api = API(root=repo)
    result = api.load_config()
    assert result["ok"] is False and word in result["error"]
    json.dumps(result)
    assert api.save_config({"cfg": {}, "samples": []})["ok"] is False


def test_parse_pairs_shape(repo):
    result = API(root=repo).parse_pairs("Escherichia coli\thsa-miR-21-5p\nbad\nE. coli: x\n"
                                        "escherichia coli  hsa-let-7a\n")
    assert result == {"groups": [["escherichia_coli", ["hsa-miR-21-5p", "hsa-let-7a"]],
                                 ["e._coli", ["x"]]],
                      "bad": [2]}


REPORT = ("TAXON\tGENOME_STATUS\tACCESSION\tASSEMBLY_NAME\tGENOME_PATH\tRNA_STATUS\t"
          "MIRNA_INPUT\tMIRNA_STATUS\tMIRNA_RESOLVED\n"
          "escherichia_coli\tok\tGCF_000005845.2\tASM584v2\tData/Raw/genomes/e.fna\tmerged\tmiR-21\tresolved_via_fallback\thsa-miR-21-5p\n"
          "escherichia_coli\tok\tGCF_000005845.2\tASM584v2\tData/Raw/genomes/e.fna\tmerged\tmiR-x\tnot_found\t-\n"
          "nope_bacter\tno_assembly\t-\t-\t-\t-\tlet-7a\tok\thsa-let-7a\n")


def test_prepare_result_reads_the_scratch_config_and_this_runs_report(repo):
    api = API(root=repo)
    api._prep_dir = repo / "prep"
    api._prep_dir.mkdir()
    (api._prep_dir / "config.yaml").write_text(
        "queries:\n  escherichia_coli: Data/Raw/RNAs/escherichia_coli.fa\n"
        "targets:\n  escherichia_coli: Data/Raw/genomes/e.fna\n")
    report = repo / "data-prep" / "prep_report.tsv"
    report.parent.mkdir()
    report.write_text(REPORT)
    api._jobs.started_at = time.time() - 60
    result = api._prepare_result()
    sample = {"key": "escherichia_coli", "query": "Data/Raw/RNAs/escherichia_coli.fa",
              "target": "Data/Raw/genomes/e.fna"}
    assert result["samples"] == [sample]
    assert result["rows"] == [
        {"key": "escherichia_coli", "gstatus": "ok", "accession": "GCF_000005845.2",
         "assembly": "ASM584v2", "genome_path": "Data/Raw/genomes/e.fna", "rna_status": "merged",
         "mirnas": [{"raw": "miR-21", "status": "resolved_via_fallback", "resolved": "hsa-miR-21-5p"},
                    {"raw": "miR-x", "status": "not_found", "resolved": None}],
         "sample": sample},
        {"key": "nope_bacter", "gstatus": "no_assembly", "accession": None, "assembly": None,
         "genome_path": None, "rna_status": "-",
         "mirnas": [{"raw": "let-7a", "status": "ok", "resolved": "hsa-let-7a"}], "sample": None},
    ]
    # A report older than the job is a previous run's: no rows.
    old = time.time() - 3600
    os.utime(report, (old, old))
    assert api._prepare_result()["rows"] == []


def test_prepare_refuses_text_without_a_pair(repo):
    assert API(root=repo).prepare_samples("# only a comment\nbad\n")["ok"] is False


def test_two_prepare_calls_at_once_leave_the_live_job_its_folder(repo):
    (repo / "data-prep").mkdir()
    (repo / "data-prep" / "prepare_inputs.py").write_text(
        "import sys, time; time.sleep(0.3); open(sys.argv[sys.argv.index('--config') + 1]).read()\n")
    api = API(root=repo)
    running = api._jobs.running
    delays = iter([0.05, 0.2])        # the second call resumes after the first has started its job
    api._jobs.running = lambda: (running(), time.sleep(next(delays)))[0]
    results = []
    threads = [threading.Thread(target=lambda: results.append(api.prepare_samples("E. coli\tmiR-21\n")))
               for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(r["ok"] for r in results) == [False, True]
    assert Path(api.job_status()["log_path"]).parent == api._prep_dir
    while api.job_status()["state"] == "running":
        time.sleep(0.05)
    assert api.job_status()["state"] == "succeeded"
    api.acknowledge_job()                 # drops the temp folder


def test_run_is_refused_on_a_validator_error(repo):
    api = API(root=repo)
    state = _loaded_state(api)
    state["cfg"]["intarna"]["energy_set"] = "Turner98"
    before = (repo / "Config" / "config.yaml").read_text()
    result = api.run_pipeline(state)
    assert result["ok"] is False and "Turner98" in result["error"]
    assert (repo / "Config" / "config.yaml").read_text() == before
    assert api.job_status()["state"] == "idle"


def test_public_methods_never_raise(repo):
    api = API(root=repo)
    assert api.preview_config(None)["ok"] is False
    assert api.cancel_job()["ok"] is False
    assert api.acknowledge_job()["ok"] is True


def test_a_missing_input_file_is_an_error_on_samples(repo):
    api = API(root=repo)
    state = _loaded_state(api)
    state["samples"] = [{"key": "a", "query": "q.fa", "target": "t.fna"}]
    (repo / "q.fa").write_text(">x\nACGU\n")
    errors = api.validate_config(state)["errors"]
    assert errors == [{"step": "samples", "msg": "Sample 'a': the genome file t.fna does not exist."}]
    assert "t.fna does not exist" in api.run_pipeline(state)["error"]


def test_run_without_snakemake_leaves_the_config_unwritten(repo, monkeypatch):
    api = API(root=repo)
    state = _loaded_state(api)
    state["samples"] = [{"key": "a", "query": "q.fa", "target": "t.fna"}]
    (repo / "q.fa").write_text(">x\nACGU\n")
    (repo / "t.fna").write_text(">g\nACGT\n")
    before = (repo / "Config" / "config.yaml").read_text()
    monkeypatch.setenv("PATH", str(repo / "no-bin"))
    assert api.run_pipeline(state) == {"ok": False, "error": "snakemake not found on PATH"}
    assert (repo / "Config" / "config.yaml").read_text() == before


def test_shutdown_stops_a_live_job_and_drops_its_folder(repo):
    (repo / "data-prep").mkdir()
    (repo / "data-prep" / "prepare_inputs.py").write_text("import time; time.sleep(30)\n")
    api = API(root=repo)
    assert api.prepare_samples("E. coli\tmiR-21\n")["ok"] is True
    prep = api._prep_dir
    api.shutdown()
    assert not prep.exists()
    end = time.time() + 5
    while api._jobs.running() and time.time() < end:
        time.sleep(0.05)
    assert not api._jobs.running()

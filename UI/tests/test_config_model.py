from __future__ import annotations

import copy
from pathlib import Path

import pytest
import yaml

from config_model import DEFAULTS, emit, hydrate, validate

import _intarna_config  # on sys.path via config_model

ROOT = Path(__file__).resolve().parents[2]
SHIPPED = ROOT / "Config" / "config.yaml"


def _shipped():
    return yaml.safe_load(SHIPPED.read_text())


def _state(**cfg_changes):
    h = hydrate(_shipped())
    for dotted, value in cfg_changes.items():
        node = h["cfg"]
        *parents, last = dotted.split("__")
        for key in parents:
            node = node[key]
        node[last] = value
    return h


PIPELINE_DEFAULTS = [
    # (path, default, null_is_default)  source
    (("threads",), 1, True),                                  # Snakefile opt(config, "threads", 1)
    (("max_suboptimal_hits",), None, False),                  # Snakefile .get
    (("seed",), None, False),                                 # Snakefile .get
    (("rnacalibrate", "calibration_variant"), "both", False),  # Snakefile variants_for
    (("rnacalibrate", "k"), 10000, True),                     # Snakefile opt
    (("rnacalibrate", "max_target_length"), 50000, True),     # Snakefile opt
    (("rnacalibrate", "randomize_targets"), False, True),     # Snakefile opt
    (("rnacalibrate", "rng_seed"), None, False),              # Snakefile .get
    (("rnacalibrate", "length_anchors"), None, False),        # Snakefile .get: one whole-file null
    (("rnahybrid", "species"), "3utr_human", False),          # Snakefile .get default
    (("rnahybrid", "max_hybrid_energy"), None, False),        # no -e cutoff
    (("rnahybrid", "pvalue_threshold"), None, False),
    (("rnahybrid", "distribution"), None, False),
    (("intarna", "accessibility_variant"), "both", False),    # Snakefile variants_for
    (("intarna", "prediction_mode"), "H", True),              # intarna.py opt
    (("intarna", "model"), _intarna_config.INTARNA_DEFAULT_MODEL, True),
    (("intarna", "energy_set"), _intarna_config.INTARNA_DEFAULT_ENERGY_SET, True),
    (("intarna", "max_hybrid_energy"), None, False),          # no E_hybrid gate
    (("intarna", "accessibility_search_depth"),
     _intarna_config.INTARNA_DEFAULT_ACCESSIBILITY_SEARCH_DEPTH, True),
    (("intarna", "max_interaction_length"), 0, True),         # intarna.py opt
    (("intarna", "max_loop_size"), 10, True),                 # intarna.py opt
    (("intarna", "output", "overlap"), "B", True),            # intarna.py opt
    (("plots", "type"), None, False),                         # Snakefile: plots disabled
    (("plots", "basesize"), 12, True),                        # Snakefile opt
    (("plots", "pvalue_threshold"), None, False),             # build_plots.R: no cutoff
    (("plots", "per_mirna_top_n"), 12, True),                 # Snakefile opt
]


def test_defaults_are_the_pipeline_defaults():
    # Save writes DEFAULTS for a missing key, so it must be the pipeline's own default.
    obj = emit({"cfg": {}, "samples": [{"key": "s", "query": "q.fa", "target": "t.fna"}]})
    wrong = []
    for path, default, null_is_default in PIPELINE_DEFAULTS:
        written = obj
        for key in path:
            written = written[key]
        if written != default and not (null_is_default and written is None):   # opt() reads null as the default
            wrong.append((".".join(path), written, default))
    assert not wrong, f"default differs from the pipeline's: {wrong}"
    assert obj["results_dir"].rstrip("/") == "Data/Results"
    for block in ("helix", "seed", "accessibility"):
        assert all(v in (None, False) for v in obj["intarna"][block].values()), block
    for key in ("max_delta_energy", "min_unpaired_probability", "forbid_lonely_pairs", "forbid_gu_at_ends"):
        assert obj["intarna"]["output"][key] in (None, False), key


def test_shipped_config_round_trips():
    raw = _shipped()
    h = hydrate(raw)
    assert h["dropped"] == [] and h["legacy_query"] is False
    out = emit(h)
    assert list(out) == list(raw)
    expected = copy.deepcopy(raw)
    for key in ("locus", "gene", "protein"):
        expected["plots"][key] = expected["plots"][key] or []
    # bare `on` loads as True; the editor writes the string, which the pipeline reads the same
    for section, key in (("intarna", "accessibility_variant"), ("rnacalibrate", "calibration_variant")):
        if isinstance(expected[section][key], bool):
            expected[section][key] = "on" if expected[section][key] else "off"
    assert yaml.safe_load(yaml.safe_dump(out)) == expected


def test_emit_key_order_follows_defaults_in_every_section():
    out = emit({"cfg": {}, "samples": []})
    assert list(out) == ["queries", "targets", *DEFAULTS]
    assert list(out["intarna"]["helix"]) == list(DEFAULTS["intarna"]["helix"])


def test_legacy_query_is_broadcast_to_every_target():
    h = hydrate({"query": "Data/Raw/RNAs/all.fa", "targets": {"a": "a.fna", "b": "b.fna"}})
    assert h["legacy_query"] is True and h["dropped"] == []
    assert h["samples"] == [{"key": "a", "query": "Data/Raw/RNAs/all.fa", "target": "a.fna"},
                            {"key": "b", "query": "Data/Raw/RNAs/all.fa", "target": "b.fna"}]
    out = emit(h)
    assert "query" not in out and out["queries"] == {"a": "Data/Raw/RNAs/all.fa", "b": "Data/Raw/RNAs/all.fa"}


def test_samples_follow_targets_then_query_only_keys():
    h = hydrate({"queries": {"x": "x.fa", "a": "a.fa"}, "targets": {"a": "a.fna", "b": "b.fna"}})
    assert [(s["key"], s["query"], s["target"]) for s in h["samples"]] == [
        ("a", "a.fa", "a.fna"), ("b", "", "b.fna"), ("x", "x.fa", "")]


def test_coercions_give_one_type_per_key():
    cfg = hydrate({"rnacalibrate": {"calibration_variant": False, "length_anchors": 1500},
                   "intarna": {"accessibility_variant": True, "seed": {"target_range": 5}},
                   "seed": "2,8", "rnahybrid": None, "plots": {"type": 7, "gene": ["a", 3], "locus": None}})["cfg"]
    assert cfg["rnacalibrate"]["calibration_variant"] == "off"
    assert cfg["intarna"]["accessibility_variant"] == "on"
    assert cfg["rnacalibrate"]["length_anchors"] == "1500"
    assert cfg["intarna"]["seed"]["target_range"] == "5"
    assert cfg["rnahybrid"] == DEFAULTS["rnahybrid"]          # a null section keeps defaults
    assert cfg["plots"]["type"] == "7" and cfg["plots"]["gene"] == ["a", "3"] and cfg["plots"]["locus"] == []


def test_unknown_keys_are_reported_as_dropped():
    h = hydrate({"max_total_energy": -18, "intarna": {"extra_args": "--qAcc=N", "helix": {"x": 1}},
                 "queries": {}, "targets": {}})
    assert h["dropped"] == ["max_total_energy", "intarna.extra_args", "intarna.helix.x"]
    out = emit(h)
    assert "max_total_energy" not in out and "extra_args" not in out["intarna"]


def test_emit_keeps_only_named_plot_rows():
    h = _state(plots__gene=["  dnaK , 1 ", " , 2", "", "   ", "groL"])
    assert emit(h)["plots"]["gene"] == ["dnaK , 1", "groL"]


@pytest.mark.parametrize("samples", [
    [{"key": "a", "query": "q", "target": "t"}, {"key": " a ", "query": "q", "target": "t"}],
    [{"key": "  ", "query": "q", "target": "t"}],
])
def test_emit_refuses_empty_or_repeated_sample_names(samples):
    with pytest.raises(ValueError):
        emit({"cfg": {}, "samples": samples})


def test_emit_refuses_a_malformed_state():
    for bad in (None, {"cfg": {}}, {"cfg": {"intarna": 3}, "samples": []},
                {"cfg": {"threads": {"a": 1}}, "samples": []},
                {"cfg": {"plots": {"gene": "dnaK"}}, "samples": []}):
        with pytest.raises(ValueError):
            emit(bad)


def test_emit_writes_a_cleared_field_as_its_default():
    out = emit(_state(plots__type="", rnahybrid__distribution="  ", results_dir="", threads=""))
    assert (out["plots"]["type"], out["rnahybrid"]["distribution"]) == (None, None)
    assert (out["results_dir"], out["threads"]) == (DEFAULTS["results_dir"], DEFAULTS["threads"])
    assert validate(emit(_state(plots__type="")))["errors"] == []
    assert emit(_state(results_dir=" Data/Results/run2 "))["results_dir"] == "Data/Results/run2"


def test_threads_are_read_as_the_snakefile_reads_them():
    config = emit(hydrate(_shipped()))
    assert validate({**config, "threads": None})["errors"] == []
    assert [e["step"] for e in validate({**config, "threads": ""})["errors"]] == ["shared"]


def test_shipped_config_has_no_errors():
    assert validate(emit(hydrate(_shipped())))["errors"] == []


@pytest.mark.parametrize("changes, step", [
    ({"rnacalibrate__length_anchors": "300,150"}, "calibration"),
    ({"rnacalibrate__length_anchors": "1500,3000"}, "calibration"),
    ({"rnacalibrate__randomize_targets": False, "rnacalibrate__calibration_variant": "both",
      "rnacalibrate__length_anchors": "76,150,300"}, "calibration"),
    ({"seed": "2,15", "intarna__model": "B"}, "intarna"),
    ({"seed": "2,30", "intarna__model": "B"}, "shared"),
    ({"seed": "abc"}, "shared"),
    ({"intarna__accessibility__window": 100, "intarna__accessibility__query_window": 50}, "intarna"),
    ({"intarna__energy_set": "Turner98"}, "intarna"),
    ({"intarna__accessibility_variant": "maybe"}, "intarna"),
    ({"threads": "many"}, "shared"),
])
def test_validator_errors_land_on_their_step(changes, step):
    errors = validate(emit(_state(**changes)))["errors"]
    assert [e["step"] for e in errors] == [step], errors


def test_ladder_without_shuffling_passes_when_calibration_is_off():
    result = validate(emit(_state(rnacalibrate__randomize_targets=False, rnacalibrate__length_anchors="76,150,300",
                                  rnacalibrate__calibration_variant="off")))
    assert result["errors"] == []


def test_a_removed_key_is_an_error():
    config = emit(hydrate(_shipped()))
    config["max_total_energy"] = -18
    assert [e["step"] for e in validate(config)["errors"]] == ["shared"]


def test_a_sample_without_a_file_is_an_error():
    h = hydrate(_shipped())
    h["samples"][0]["target"] = ""
    assert [e["step"] for e in validate(emit(h))["errors"]] == ["samples"]

"""Guards the UI's mirrors of the Python/YAML config surface: block key order matches
config.yaml, JS constants match the Python ones, every key survives the real hydrateConfig ->
configToObject round trip, and the real .jsx stores what is typed. Most checks read the JS
source; the round-trip and component tests run it under `node`.
"""

from __future__ import annotations
import html
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parent.parent.parent  # repo root
sys.path.insert(0, str(ROOT / "Workflow" / "Scripts"))

import _intarna_config  # stdlib-only by contract, so importable from any env
import _rnacalibrate_config

NODE = shutil.which("node")
JS_ROUNDTRIP_HARNESS = Path(__file__).resolve().parent / "_js_roundtrip.js"
JSX_HARNESS = Path(__file__).resolve().parent / "_jsx_harness.js"
needs_node = pytest.mark.skipif(NODE is None, reason="node not found on PATH")

# The intarna sub-blocks nested in config.yaml; `top` sits at the intarna level, tested apart.
BLOCKS = ["helix", "seed", "accessibility", "output"]

def _shipped_config():
    return yaml.safe_load((ROOT / "Config" / "config.yaml").read_text())


def _data_js_source():
    return (ROOT / "UI" / "src" / "data.js").read_text()


def _config_js_source():
    return (ROOT / "UI" / "src" / "config.js").read_text()


#----- Text between the bracket at `pos` and its match, by nesting depth -----#
def _body_at(source, pos, open_ch, close_ch):
    depth, i = 1, pos + 1
    while depth:
        if source[i] == open_ch:
            depth += 1
        elif source[i] == close_ch:
            depth -= 1
        i += 1
    return source[pos + 1:i - 1]


#----- Body of a top-level `window.<name> = { … }` / `= [ … ]` assignment -----#
def _assignment_body(name, open_ch="[", close_ch="]"):
    source = _data_js_source()
    match = re.search(rf"window\.{re.escape(name)}\s*=\s*{re.escape(open_ch)}", source)
    assert match, f"could not locate window.{name} in data.js"
    return _body_at(source, match.end() - 1, open_ch, close_ch)


#----- Body of a `<name>: { … }` / `[ … ]` entry inside an extracted body. Scoped, because
#      INITIAL_CONFIG's top-level `seed:` would shadow `intarna.seed` -----#
def _nested_body(container, name, open_ch, close_ch):
    match = re.search(rf"\b{re.escape(name)}:\s*{re.escape(open_ch)}", container)
    assert match, f"could not locate {name}"
    return _body_at(container, match.end() - 1, open_ch, close_ch)


def _intarna_initial_config():
    return _nested_body(_assignment_body("INITIAL_CONFIG", "{", "}"), "intarna", "{", "}")


def _block_entries(name, table="INTARNA_BLOCKS"):
    body = _nested_body(_assignment_body(table, "{", "}"), name, "[", "]")
    # \w, not [npvc]: an entry with a drifted kind must still be found.
    return re.findall(r'\["([a-z_]+)",\s*"(\w+)"\]', body)


def _block_keys(name, table="INTARNA_BLOCKS"):
    return [key for key, _kind in _block_entries(name, table)]


def _initial_config_keys(name):
    body = _nested_body(_intarna_initial_config(), name, "{", "}")
    return re.findall(r"(?m)^\s*(\w+):", body)


def _config_yaml_keys(name):
    cfg = _shipped_config()
    return list(cfg["intarna"][name].keys())


@pytest.mark.parametrize("block", BLOCKS)
def test_ui_block_order_matches_config_yaml(block):
    assert _block_keys(block) == _config_yaml_keys(block)


@pytest.mark.parametrize("block", BLOCKS)
def test_initial_config_has_every_editable_block_key(block):
    # A key missing from INITIAL_CONFIG throws in hydrate and blanks the UI; "c" is never read.
    editable = [key for key, kind in _block_entries(block) if kind != "c"]
    missing = [k for k in editable if k not in _initial_config_keys(block)]
    assert not missing, (
        f"INITIAL_CONFIG.intarna.{block} is missing keys present in "
        f"INTARNA_BLOCKS.{block}: {missing}"
    )


def test_ui_top_block_matches_config_yaml_scalars():
    # Save rebuilds obj.intarna from INTARNA_BLOCKS, so a key missing here is deleted on save.
    cfg = _shipped_config()
    scalars = [key for key, value in cfg["intarna"].items()
               if not isinstance(value, dict)]
    assert _block_keys("top") == scalars


@pytest.mark.parametrize("block", ["rnacalibrate", "rnahybrid"])
def test_config_block_matches_config_yaml(block):
    # A key on disk but missing from CONFIG_BLOCKS is deleted on save, as rng_seed once was (F1).
    cfg = _shipped_config()
    assert _block_keys(block, "CONFIG_BLOCKS") == list(cfg[block].keys())


def test_shared_block_matches_config_yaml_top_level():
    # `shared` is written at the top level: after `threads`, contiguous and in order.
    cfg = _shipped_config()
    top = list(cfg.keys())
    keys = _block_keys("shared", "CONFIG_BLOCKS")
    start = top.index(keys[0])
    assert top[start:start + len(keys)] == keys


def _run_js_roundtrip(raw):
    # `raw` through the real hydrateConfig -> configToObject pair (_js_roundtrip.js).
    result = subprocess.run(
        [NODE, str(JS_ROUNDTRIP_HARNESS),
         str(ROOT / "UI" / "src" / "data.js"), str(ROOT / "UI" / "src" / "config.js")],
        input=json.dumps({"raw": raw}), capture_output=True, text=True,
    )
    assert result.returncode == 0, (
        f"node round-trip harness exited {result.returncode}; stderr:\n{result.stderr}"
    )
    return json.loads(result.stdout)


@needs_node
@pytest.mark.parametrize("rng_seed", [1, 0, None])
def test_rnacalibrate_block_round_trips_through_the_real_js(rng_seed):
    # A lost hydrate line (F1), an unwrapped {set, value}, a key gone from INITIAL_CONFIG.
    # 0 guards a falsy collapse; null alone would pass a lost hydrate line (its fallback is null).
    cfg = _shipped_config()
    cfg["rnacalibrate"]["rng_seed"] = rng_seed
    out = _run_js_roundtrip(cfg)
    assert out["obj"]["rnacalibrate"] == cfg["rnacalibrate"]


@needs_node
@pytest.mark.parametrize("anchors", ["80,200,500,1200", None])
def test_length_anchors_null_survives_the_round_trip(anchors):
    # null turns the ladder off (one whole-file fit), so it must not read as "absent".
    cfg = _shipped_config()
    cfg["rnacalibrate"]["length_anchors"] = anchors
    out = _run_js_roundtrip(cfg)
    assert out["obj"]["rnacalibrate"]["length_anchors"] == anchors


# Every key moved OFF its INITIAL_CONFIG default: with shipped values, a lost hydrate line
# would fall back to the very value compared, which is how F1 survived its own test.
OFF_DEFAULT = {
    "rnacalibrate": {"calibration_variant": "both", "k": 4321, "max_target_length": 12345,
                     "randomize_targets": False, "rng_seed": 99,
                     "length_anchors": "80,200,500,1200"},
    "rnahybrid": {"species": "3utr_fly", "max_hybrid_energy": -21.5, "max_internal_loop": 7,
                  "max_bulge_loop": 6, "pvalue_threshold": 0.02, "distribution": "3,4"},
}


@needs_node
@pytest.mark.parametrize("block", sorted(OFF_DEFAULT))
def test_config_blocks_round_trip_off_default_values(block):
    cfg = _shipped_config()
    # Calibration off: when it runs alone, rnahybrid.distribution is written as null.
    cfg["rnacalibrate"]["calibration_variant"] = "off"
    cfg[block].update(OFF_DEFAULT[block])
    out = _run_js_roundtrip(cfg)
    assert out["obj"][block] == cfg[block]


def _run_jsx(payload):
    # One _jsx_harness.js scenario against the shipped UI/ tree.
    result = subprocess.run(
        [NODE, str(JSX_HARNESS), str(ROOT / "UI")],
        input=json.dumps(payload), capture_output=True, text=True,
    )
    assert result.returncode == 0, (
        f"node jsx harness exited {result.returncode}; stderr:\n{result.stderr}"
    )
    return json.loads(result.stdout)


def _type_into(section, field, raw, typed):
    return _run_jsx({"scenario": "field", "section": section, "raw": raw,
                     "field": field, "typed": typed})


@needs_node
def test_distribution_pair_keeps_float_xi_theta():
    # -d takes two floats; parseInt once turned theta 0.29 into 0 and Save wrote `-d 1,0`.
    cfg = _shipped_config()
    cfg["rnacalibrate"]["calibration_variant"] = "off"
    cfg["rnahybrid"]["distribution"] = "3,4"
    out = _type_into("RNAHybridSection", "Distribution", cfg, [["a", "1.85"], ["b", "0.29"]])
    assert out["obj"]["rnahybrid"]["distribution"] == "1.85,0.29"
    assert out["props"]["pairLabels"] == ["xi", "theta"]
    assert "xi,theta" in out["props"]["doc"]
    assert [i["step"] for i in out["inputs"]] == ["any", "any"]


@needs_node
@pytest.mark.parametrize("partial", ["1e", ".", "-"])
def test_distribution_pair_ignores_partial_float_input(partial):
    # Mid-keystroke text is not a number; storing it would save `NaN,0.29` or `-,0.29`.
    cfg = _shipped_config()
    cfg["rnacalibrate"]["calibration_variant"] = "off"
    cfg["rnahybrid"]["distribution"] = "1.85,0.29"
    out = _type_into("RNAHybridSection", "Distribution", cfg, [["a", partial]])
    assert out["obj"]["rnahybrid"]["distribution"] == "1.85,0.29"


@needs_node
def test_seed_pair_stays_integer():
    # The float fix must not loosen the integer pairs: a seed is a nucleotide range.
    cfg = _shipped_config()
    cfg["seed"] = "2,7"
    out = _type_into("SharedParamsSection", "Seed", cfg, [["a", "3.5"]])
    assert out["obj"]["seed"] == "3,7"
    assert [i["step"] for i in out["inputs"]] == ["1", "1"]


@needs_node
@pytest.mark.parametrize("variant, written", [
    ("on", None), ("both", "1.85,0.29"), ("off", "1.85,0.29"),
])
def test_distribution_is_dropped_only_when_calibration_alone_runs(variant, written):
    # Under "both" the wo_calibration arm still runs on the static distribution.
    cfg = _shipped_config()
    cfg["rnacalibrate"]["calibration_variant"] = variant
    cfg["rnahybrid"]["distribution"] = "1.85,0.29"
    out = _run_js_roundtrip(cfg)
    assert out["obj"]["rnahybrid"]["distribution"] == written


@needs_node
@pytest.mark.parametrize("variant, locked", [("on", True), ("both", False), ("off", False)])
def test_species_and_distribution_lock_only_when_calibration_alone_runs(variant, locked):
    cfg = _shipped_config()
    cfg["rnacalibrate"]["calibration_variant"] = variant
    out = _type_into("RNAHybridSection", "Distribution", cfg, [])
    assert out["hasSelect"] is not locked          # the species picker
    assert out["props"]["forcedNull"] is locked
    assert ("overridden" in out["sectionText"]) is locked


@needs_node
def test_optional_param_count_includes_distribution_under_both():
    # The Hero meter drops the distribution only where it is locked.
    totals = {}
    for variant in ("on", "both"):
        cfg = _shipped_config()
        cfg["rnacalibrate"]["calibration_variant"] = variant
        totals[variant] = _run_js_roundtrip(cfg)["optional"]["total"]
    assert totals["both"] == totals["on"] + 1


# Failed loads: a parse error, a missing or empty file, a rejecting bridge, a silent one.
FAILED_LOADS = {
    "parse_error": {"__error__": "mapping values are not allowed here"},
    "empty": {},
    "bridge_rejects": {"__throw__": "bridge down"},
    "still_loading": {"__pending__": True},
}


@needs_node
@pytest.mark.parametrize("load", FAILED_LOADS.values(), ids=FAILED_LOADS.keys())
def test_app_never_writes_defaults_over_an_unloaded_config(load):
    # Before a load succeeds the form holds INITIAL_CONFIG; writing it would wipe the file.
    out = _run_jsx({"scenario": "app", "loads": [load], "actions": ["save", "run"]})
    assert out["saveCalls"] == []
    assert out["runCalls"] == []


@needs_node
@pytest.mark.parametrize("name", ["parse_error", "empty", "bridge_rejects"])
def test_failed_load_is_shown_until_reloaded(name):
    out = _run_jsx({"scenario": "app", "loads": [FAILED_LOADS[name]], "actions": []})
    assert "Reload" in out["text"]
    if name == "parse_error":
        assert FAILED_LOADS[name]["__error__"] in out["text"]


@needs_node
def test_app_writes_once_the_config_has_loaded():
    cfg = _shipped_config()
    out = _run_jsx({"scenario": "app", "loads": [cfg], "actions": ["save"]})
    assert [obj["queries"] for obj in out["saveCalls"]] == [cfg["queries"]]
    assert "Reload" not in out["text"]


@needs_node
def test_reload_after_a_failed_load_unblocks_writes():
    cfg = _shipped_config()
    out = _run_jsx({"scenario": "app", "loads": [FAILED_LOADS["parse_error"], cfg],
                    "actions": ["save", "reload", "save"]})
    assert out["loadCalls"] == 2
    assert [obj["queries"] for obj in out["saveCalls"]] == [cfg["queries"]]
    assert "Reload" not in out["text"]


@needs_node
def test_app_loads_when_the_bridge_methods_arrive_after_mount():
    # pywebview fills `api: {}` in a second step; mounted between them, App must still load.
    cfg = _shipped_config()
    out = _run_jsx({"scenario": "app", "bridge": "late", "loads": [cfg], "actions": ["save"]})
    assert out["loadCalls"] == 1
    assert [obj["queries"] for obj in out["saveCalls"]] == [cfg["queries"]]


def test_shipped_length_anchors_are_the_validated_ladder():
    # Seven cells, six fits: anchors above FIT_CEILING_NT are extrapolated, not fitted.
    import _rnacalibrate_config as rcc
    cfg = _shipped_config()
    anchors = rcc.parse_anchors(cfg["rnacalibrate"]["length_anchors"])
    assert anchors == rcc.DEFAULT_LENGTH_ANCHORS
    assert len(rcc.fitted_anchors(anchors)) == 6


def test_initial_config_has_every_top_block_key():
    # The per-block hydrate guard for intarna-level keys (indented exactly four spaces).
    keys = re.findall(r"(?m)^\s{4}(\w+):", _intarna_initial_config())
    missing = [key for key, kind in _block_entries("top") if kind != "c" and key not in keys]
    assert not missing, f"INITIAL_CONFIG.intarna is missing: {missing}"


def test_per_side_accessibility_keys_are_present():
    keys = _config_yaml_keys("accessibility")
    for key in ("query_window", "query_max_bp_span",
                "target_window", "target_max_bp_span"):
        assert key in keys, f"{key} missing from Config/config.yaml"


def test_js_accessibility_conflicts_mirror_python():
    # data.js's copy drives the "IntaRNA will abort" note, so it must match the fatal check.
    body = _assignment_body("ACCESSIBILITY_WINDOW_CONFLICTS")
    js_pairs = [tuple(p) for p in re.findall(r'\["(\w+)",\s*"(\w+)"\]', body)]
    assert js_pairs == list(_intarna_config.ACCESSIBILITY_WINDOW_CONFLICTS)


def test_js_accessibility_sides_cover_the_python_flag_table():
    # The per-side labels must name the flags intarna.py emits for those keys.
    body = _assignment_body("ACCESSIBILITY_SIDES")
    flag_for = dict(_intarna_config.ACCESSIBILITY_WINDOW_FLAGS)
    sides = re.findall(
        r'side:\s*"(\w+)".*?wFlag:\s*"(--\w+)",\s*lFlag:\s*"(--\w+)"', body
    )
    assert sides, "could not parse ACCESSIBILITY_SIDES"
    for side, w_flag, l_flag in sides:
        assert flag_for[f"{side}_window"] == w_flag
        assert flag_for[f"{side}_max_bp_span"] == l_flag


def test_js_energy_sets_mirror_python():
    # The dropdown is [{value, label}]; only `value` reaches config.yaml and fatal (b).
    body = _assignment_body("INTARNA_ENERGY_SETS")
    js_sets = tuple(re.findall(r'value:\s*"(\w+)"', body))
    assert js_sets == _intarna_config.INTARNA_ENERGY_SETS


def test_js_output_columns_default_matches_config_yaml():
    # Save always writes this constant over the file's columns, which the tidy and enhance
    # steps depend on.
    match = re.search(r'INTARNA_OUTPUT_COLUMNS_DEFAULT\s*=\s*\n?\s*"([^"]+)"', _data_js_source())
    assert match, "could not locate INTARNA_OUTPUT_COLUMNS_DEFAULT in data.js"
    cfg = _shipped_config()
    assert match.group(1) == cfg["intarna"]["output"]["columns"]


def test_js_default_helix_max_bp_mirrors_python():
    match = re.search(r"INTARNA_DEFAULT_HELIX_MAX_BP\s*=\s*(\d+)", _data_js_source())
    assert match, "could not locate INTARNA_DEFAULT_HELIX_MAX_BP in data.js"
    assert int(match.group(1)) == _intarna_config.INTARNA_DEFAULT_HELIX_MAX_BP


def test_js_recommended_length_anchors_mirror_python():
    # The form's recommended ladder, a third copy beside the Python constant and config.yaml.
    match = re.search(r'RECOMMENDED_LENGTH_ANCHORS\s*=\s*"([0-9,]+)"', _data_js_source())
    assert match, "could not locate RECOMMENDED_LENGTH_ANCHORS in data.js"
    assert match.group(1) == ",".join(
        str(a) for a in _rnacalibrate_config.DEFAULT_LENGTH_ANCHORS)


def test_js_default_search_depth_mirrors_python():
    # The AUTO (…) tag and the placeholder name the floor a null search depth falls back to.
    match = re.search(r"INTARNA_DEFAULT_ACCESSIBILITY_SEARCH_DEPTH\s*=\s*(\d+)", _data_js_source())
    assert match, "could not locate INTARNA_DEFAULT_ACCESSIBILITY_SEARCH_DEPTH in data.js"
    assert int(match.group(1)) == _intarna_config.INTARNA_DEFAULT_ACCESSIBILITY_SEARCH_DEPTH


#----- The pipeline's value for a key a config leaves out; `opt()` keys read null the same -----#
def _resolves_to(written, default, null_is_default):
    return written == default or (null_is_default and written is None)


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


@needs_node
def test_missing_keys_save_as_the_pipeline_defaults():
    # Save writes INITIAL_CONFIG for a missing key, so it must be the pipeline's own default.
    obj = _run_js_roundtrip({"queries": {"s": "q.fa"}, "targets": {"s": "t.fna"}})["obj"]
    wrong = []
    for path, default, null_is_default in PIPELINE_DEFAULTS:
        written = obj
        for key in path:
            written = written[key]
        if not _resolves_to(written, default, null_is_default):
            wrong.append((".".join(path), written, default))
    assert not wrong, f"fallback differs from the pipeline default: {wrong}"
    assert obj["results_dir"].rstrip("/") == "Data/Results"  # Snakefile opt + rstrip
    # Every other nullable/bool key of the nested IntaRNA blocks: unset means no flag at all.
    for block in ("helix", "seed", "accessibility"):
        assert all(v in (None, False) for v in obj["intarna"][block].values()), block
    for key in ("max_delta_energy", "min_unpaired_probability",
                "forbid_lonely_pairs", "forbid_gu_at_ends"):
        assert obj["intarna"]["output"][key] in (None, False), key


#----- Snakefile variants_for + _preferred_variant, restated: the w_* folder when it runs -----#
def _snakefile_layout(cal, acc):
    dirs = {"on": lambda w, wo: [w], "off": lambda w, wo: [wo], "both": lambda w, wo: [w, wo]}
    rh = dirs[cal]("w_calibration", "wo_calibration")
    it = dirs[acc]("w_accessibility", "wo_accessibility")
    return {"rnahybrid": rh, "intarna": it,
            "consensus": ["w_calibration" if "w_calibration" in rh else "wo_calibration",
                          "w_accessibility" if "w_accessibility" in it else "wo_accessibility"]}


@needs_node
@pytest.mark.parametrize("cal", ["on", "off", "both"])
@pytest.mark.parametrize("acc", ["on", "off", "both"])
def test_output_layout_and_consensus_mirror_the_snakefile(cal, acc):
    cfg = _shipped_config()
    cfg["rnacalibrate"]["calibration_variant"] = cal
    cfg["intarna"]["accessibility_variant"] = acc
    assert _run_js_roundtrip(cfg)["layout"] == _snakefile_layout(cal, acc)


@needs_node
def test_seed_target_range_takes_text():
    # --seedTRange wants "from-to,…"; a numeric input could not hold the dash.
    cfg = _shipped_config()
    cfg["seed"] = "2,7"
    cfg["intarna"]["seed"]["target_range"] = "5-9"
    out = _type_into("IntaRNASection", "Target range", cfg, [["value", "1-20,30-40"]])
    assert out["props"]["kind"] == "text"
    assert out["obj"]["intarna"]["seed"]["target_range"] == "1-20,30-40"


@needs_node
def test_rng_seed_has_a_control():
    cfg = _shipped_config()
    out = _type_into("RNACalibrateSection", "RNG seed", cfg, [["value", "7"]])
    assert out["obj"]["rnacalibrate"]["rng_seed"] == 7


@needs_node
def test_optional_param_count_includes_rng_seed_only_when_it_pins():
    totals = {}
    for randomize in (True, False):
        cfg = _shipped_config()
        cfg["rnacalibrate"]["randomize_targets"] = randomize
        totals[randomize] = _run_js_roundtrip(cfg)["optional"]["total"]
    assert totals[True] == totals[False] + 1


@needs_node
@pytest.mark.parametrize("threshold", [0.05, None])
def test_plots_pvalue_threshold_null_survives_the_round_trip(threshold):
    # null means "no cutoff" to build_plots.R, so it must not come back as a number.
    cfg = _shipped_config()
    cfg["plots"]["type"] = "all"
    cfg["plots"]["pvalue_threshold"] = threshold
    assert _run_js_roundtrip(cfg)["obj"]["plots"]["pvalue_threshold"] == threshold


@needs_node
def test_a_sample_key_used_twice_blocks_save_and_run():
    # Save writes a key -> file mapping, so a repeated key loses a row; "eco " is "eco".
    raw = {"queries": {"eco": "a.fa", "eco ": "b.fa"}, "targets": {"eco": "x.fna"}}
    assert _run_js_roundtrip(raw)["keys"]["repeated"] == ["eco"]
    out = _run_jsx({"scenario": "app", "loads": [raw], "actions": ["save", "run"]})
    assert out["runDisabled"] is True
    assert "used twice: [eco]" in out["barText"]
    assert out["saveCalls"] == [] and out["runCalls"] == []   # neither writes one row of two


@needs_node
def test_matching_unique_keys_leave_the_run_enabled():
    out = _run_jsx({"scenario": "app", "loads": [_shipped_config()], "actions": []})
    assert out["runDisabled"] is False
    assert "Ready" in out["barText"]


@needs_node
def test_legacy_single_query_is_saved_as_one_row_per_target():
    # Unread, the legacy `query:` was saved as an empty `queries:`, which the Snakefile rejects.
    out = _run_js_roundtrip({"query": "q.fa", "targets": {"a": "a.fna", "b": "b.fna"}})
    assert out["obj"]["queries"] == {"a": "q.fa", "b": "q.fa"}
    assert "query" not in out["obj"]


@needs_node
@pytest.mark.parametrize("section, label, path", [
    ("SharedParamsSection", "Threads per job", ("threads",)),
    ("RNACalibrateSection", "k (sample size)", ("rnacalibrate", "k")),
    ("RNACalibrateSection", "Maximum target length", ("rnacalibrate", "max_target_length")),
    ("PlotsSection", "Base font size", ("plots", "basesize")),
    ("PlotsSection", "Top-N miRNAs", ("plots", "per_mirna_top_n")),
])
@pytest.mark.parametrize("typed", ["", "0", "-2"])
def test_number_boxes_never_store_a_value_below_one(section, label, path, typed):
    # Number("") is 0, and IntaRNA reads --threads=0 as every CPU.
    cfg = _shipped_config()
    out = _type_into(section, label, cfg, [["value", typed]])
    saved, shipped = out["obj"], cfg
    for key in path:
        saved, shipped = saved[key], shipped[key]
    assert saved == shipped


@needs_node
def test_number_box_stores_a_valid_value():
    out = _type_into("SharedParamsSection", "Threads per job", _shipped_config(), [["value", "12"]])
    assert out["obj"]["threads"] == 12


@needs_node
@pytest.mark.parametrize("section, field, path, side, typed, stored", [
    ("SharedParamsSection", "Max suboptimal hits", ("max_suboptimal_hits",), "value", "0", 1),
    ("SharedParamsSection", "Max suboptimal hits", ("max_suboptimal_hits",), "value", "-2", 1),
    ("SharedParamsSection", "Seed", ("seed",), "a", "0", "1,7"),
    ("IntaRNASection", "Accessibility search depth", ("intarna", "accessibility_search_depth"),
     "value", "0", 1),
    ("IntaRNASection", "Max bp", ("intarna", "helix", "max_bp"), "value", "0", 2),
    ("IntaRNASection", "Max bp", ("intarna", "helix", "max_bp"), "value", "1", 1),  # toward "12"
])
def test_whole_number_boxes_bounce_what_typing_cannot_make_valid(section, field, path, side,
                                                                  typed, stored):
    # A cap of 0 reports nothing with exit 0: RNAhybrid -b 0, IntaRNA --outNumber=0.
    cfg = _shipped_config()
    block = cfg
    for key in path[:-1]:
        block = block[key]
    block[path[-1]] = "2,7" if side == "a" else 10
    saved = _type_into(section, field, cfg, [[side, typed]])["obj"]
    for key in path:
        saved = saved[key]
    assert saved == stored


@needs_node
@pytest.mark.parametrize("run, reason", [
    ({"__throw__": "Permission denied: '.pipeline.log'"}, "Permission denied"),
    ({"ok": False, "error": "snakemake not found on PATH"}, "snakemake not found"),
])
def test_a_launch_that_never_started_ends_on_its_reason(run, reason):
    # A launch error once left the screen on "running" for good.
    out = _run_jsx({"scenario": "app", "loads": [_shipped_config()], "actions": ["run"], "run": run})
    status = out["runStatus"]
    assert status["state"] == "failed"
    assert status["returncode"] is None
    assert reason in status["log_tail"]


@needs_node
@pytest.mark.parametrize("text", [
    (ROOT / "Config" / "config.yaml").read_text(),
    "#----- head -----#\nk: 'a #b'   # c\nl:\n- yes\nn: null\nm: -1.5e-3\nq: []\n",
])
def test_yaml_panel_colours_the_saved_text_without_changing_it(text):
    # The panel shows preview_config's text; the highlighter may only add markup.
    out = _run_jsx({"scenario": "highlight", "text": text})["html"]
    assert html.unescape(re.sub(r"<[^>]+>", "", out)) == text
    assert '<span class="y-comment">' in out
    assert '<span class="y-key">' in out


@needs_node
def test_yaml_panel_keeps_a_quoted_hash_in_the_value():
    out = _run_jsx({"scenario": "highlight", "text": "k: 'a #b'   # c"})["html"]
    assert out == ('<span class="y-key">k</span>: <span class="y-str">\'a #b\'</span>'
                   '   <span class="y-comment"># c</span>')

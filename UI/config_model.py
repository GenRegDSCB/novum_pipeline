"""The editor's config schema: hydrate a loaded config.yaml for the form, emit the form back as
the dict Save writes, and validate it the way the Snakefile does at DAG-build time. No Qt."""
from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "Workflow" / "Scripts"))
from _intarna_config import opt, reject_removed_keys, validate_intarna_config  # noqa: E402  stdlib-only
from _rnacalibrate_config import validate_rnacalibrate_config  # noqa: E402

DEFAULTS = json.loads((Path(__file__).resolve().parent / "src" / "defaults.json").read_text())

#----- Keys the form edits as text, as on/off/both, or as a list of rows -----#
TEXT_KEYS = {("seed",), ("rnahybrid", "distribution"), ("rnacalibrate", "length_anchors"),
             ("intarna", "seed", "target_range"), ("plots", "type")}
VARIANT_KEYS = {("rnacalibrate", "calibration_variant"), ("intarna", "accessibility_variant")}
ROW_KEYS = {("plots", "locus"), ("plots", "gene"), ("plots", "protein")}
SAMPLE_KEYS = {"queries", "targets", "query"}


#----- One type per key for the form: bare on/off bools, YAML ints in text fields, null rows -----#
def _coerce(path, value):
    if path in VARIANT_KEYS and isinstance(value, bool):
        return "on" if value else "off"
    if path in TEXT_KEYS and value is not None:
        return ",".join(map(str, value)) if isinstance(value, list) else str(value)
    if path in ROW_KEYS:
        if value is None:
            return []
        return [str(v) for v in value] if isinstance(value, list) else [str(value)]
    return value


#----- `defaults` overlaid with the known keys of `raw`; unknown keys go to `dropped` -----#
def _overlay(defaults, raw, path, dropped):
    out = copy.deepcopy(defaults)
    for key, value in raw.items():
        here = path + (key,)
        if key not in defaults:
            dropped.append(".".join(map(str, here)))
        elif isinstance(defaults[key], dict):
            if isinstance(value, dict):
                out[key] = _overlay(defaults[key], value, here, dropped)
        else:
            out[key] = _coerce(here, value)
    return out


#----- A loaded config as the form's state, plus what Save would drop -----#
def hydrate(raw):
    dropped = []
    cfg = _overlay(DEFAULTS, {k: v for k, v in raw.items() if k not in SAMPLE_KEYS}, (), dropped)
    queries = raw.get("queries") if isinstance(raw.get("queries"), dict) else None
    targets = raw.get("targets") if isinstance(raw.get("targets"), dict) else {}
    legacy_query = queries is None and raw.get("query") is not None
    if legacy_query:
        queries = {key: raw["query"] for key in targets}
    queries = queries or {}
    keys = list(targets) + [key for key in queries if key not in targets]
    text = lambda v: "" if v is None else str(v)
    samples = [{"key": str(k), "query": text(queries.get(k)), "target": text(targets.get(k))}
               for k in keys]
    return {"cfg": cfg, "samples": samples, "dropped": dropped, "legacy_query": legacy_query}


#----- The known keys of `cfg` in DEFAULTS order, a missing key at its default -----#
def _pick(defaults, cfg, path):
    out = {}
    for key, default in defaults.items():
        here = path + (key,)
        value = cfg.get(key, default)
        if isinstance(default, dict):
            if value is None:
                value = {}
            if not isinstance(value, dict):
                raise ValueError(f"{'.'.join(here)} must be a section, got {value!r}")
            out[key] = _pick(default, value, here)
        elif isinstance(value, dict):
            raise ValueError(f"{'.'.join(here)} must be a value, not a section")
        elif here in ROW_KEYS:
            if not isinstance(value, (list, type(None))):
                raise ValueError(f"{'.'.join(here)} must be a list of rows, got {value!r}")
            rows = [str(row).strip() for row in (value or [])]
            out[key] = [row for row in rows if row.split(",", 1)[0].strip()]
        elif isinstance(value, str):
            out[key] = value.strip() or default  # a cleared field: '' would reach the rules as a value
        else:
            out[key] = value
    return out


#----- The form's state as the dict Save writes; raises ValueError on input Save must refuse -----#
def emit(state):
    if not isinstance(state, dict) or not isinstance(state.get("cfg"), dict) \
            or not isinstance(state.get("samples"), list):
        raise ValueError("The editor sent a malformed config.")
    queries, targets = {}, {}
    for row in state["samples"]:
        if not isinstance(row, dict):
            raise ValueError("The editor sent a malformed sample row.")
        key = str(row.get("key") or "").strip()
        if not key:
            raise ValueError("A sample has no name. Name it or remove it.")
        if key in targets:
            raise ValueError(f"The sample name {key!r} is used twice. Each sample needs its own name.")
        queries[key] = str(row.get("query") or "").strip()
        targets[key] = str(row.get("target") or "").strip()
    return {"queries": queries, "targets": targets, **_pick(DEFAULTS, state["cfg"], ())}


#----- Snakefile's variants_for: is the "w_" variant of this arm run? -----#
def _with_variant(section, key):
    mode = section.get(key, "both")
    if mode not in ("on", "off", "both"):
        raise ValueError(f"{key} must be one of ['on', 'off', 'both'], got {mode!r}")
    return mode != "off"


#----- Snakefile's int(opt(config, "threads", 1)) -----#
def _threads(config):
    try:
        int(opt(config, "threads", 1))
    except (TypeError, ValueError):
        raise ValueError(f"threads must be a whole number, got {config.get('threads')!r}") from None


#----- An empty path, which snakemake would reject as missing input. emit already pairs every key -----#
def _samples(config):
    for key, target in config["targets"].items():
        if not target or not config["queries"][key]:
            raise ValueError(f"Sample {key!r} needs both a miRNA file and a genome file.")


#----- The Snakefile's DAG-build-time checks (lines 1-115), as errors per form step. Its warnings are
#      left to checks.js, which says them in plain words -----#
def validate(config):
    errors = []

    #----- fn's result, or `fallback` with the raised message recorded as an error -----#
    def check(step, fn, fallback=None):
        try:
            return fn()
        except (ValueError, TypeError, KeyError) as exc:
            msg = exc.args[0] if exc.args and isinstance(exc.args[0], str) else str(exc)
            errors.append({"step": "shared" if msg.startswith("top-level seed") else step,
                           "msg": msg})
            return fallback

    rnacalibrate = config.get("rnacalibrate") or {}
    intarna = config.get("intarna") or {}
    rnahybrid = config.get("rnahybrid") or {}
    check("samples", lambda: _samples(config))
    check("shared", lambda: _threads(config))
    check("shared", lambda: reject_removed_keys(config))
    calibration_on = check("calibration", lambda: _with_variant(rnacalibrate, "calibration_variant"), True)
    accessibility_on = check("intarna", lambda: _with_variant(intarna, "accessibility_variant"), True)
    check("intarna", lambda: validate_intarna_config(
        intarna, config.get("seed"),
        rnahybrid_max_hybrid_energy=rnahybrid.get("max_hybrid_energy"),
        max_suboptimal_hits=config.get("max_suboptimal_hits"),
        accessibility_on=accessibility_on))
    check("calibration", lambda: validate_rnacalibrate_config(rnacalibrate, calibration_on=calibration_on))
    return {"errors": errors}

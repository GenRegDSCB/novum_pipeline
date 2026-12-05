"""The JS checks restate a few pipeline constants for instant feedback; these must equal the Python ones."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Workflow" / "Scripts"))
import _intarna_config  # noqa: E402  stdlib-only by contract
import _rnacalibrate_config  # noqa: E402

CHECKS = (ROOT / "UI" / "src" / "checks.js").read_text()
SCHEMA = (ROOT / "UI" / "src" / "schema.js").read_text()


def _js_number(source, name):
    return float(re.search(rf"\b{name} = ([\d.]+)", source).group(1))


def test_window_conflict_pairs_match_the_validator():
    body = re.search(r"\[(\[\'window\'.*?)\]\s*\n\s*\.forEach", CHECKS, re.S).group(1)
    assert tuple(re.findall(r"\['(\w+)', '(\w+)'\]", body)) == _intarna_config.ACCESSIBILITY_WINDOW_CONFLICTS


def test_calibration_and_energy_constants_match():
    assert _js_number(CHECKS, "FIT_CEILING_NT") == _rnacalibrate_config.FIT_CEILING_NT
    assert _js_number(CHECKS, "MIN_FITTED_ANCHORS") == _rnacalibrate_config.MIN_FITTED_ANCHORS
    assert _js_number(SCHEMA, "ENERGY_OFFSET") == _intarna_config.INTARNA_RNAHYBRID_ENERGY_OFFSET
    assert "> 1)" in CHECKS and _intarna_config.ENERGY_OFFSET_TOLERANCE == 1.0


def test_energy_set_choices_match_the_validator():
    body = re.search(r"'intarna\.energy_set'.*?options: \[(.*?)\] \}", SCHEMA, re.S).group(1)
    assert tuple(re.findall(r"\['(\w+)', '", body)) == _intarna_config.INTARNA_ENERGY_SETS


def test_js_default_helix_max_bp_mirrors_python():
    assert f"max_bp ?? {_intarna_config.INTARNA_DEFAULT_HELIX_MAX_BP};" in CHECKS

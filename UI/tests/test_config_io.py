from __future__ import annotations
import os
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # UI/ on path

import config_io


def test_roundtrip_preserves_structure(tmp_path):
    cfg = {
        "queries": {"ecoli": "a.fa"}, "targets": {"ecoli": "g.fna"},
        "threads": 16, "max_suboptimal_hits": 1, "seed": None,
        "rnahybrid": {"max_hybrid_energy": -18},
        "intarna": {"accessibility_variant": "on",
                    "output": {"columns": "id1,id2,E", "overlap": "B"}},
        "plots": {"type": None}, "results_dir": "Data/Results/",
    }
    p = tmp_path / "config.yaml"
    assert config_io.save_config(p, cfg)["ok"] is True
    assert config_io.load_config(p) == cfg

def test_special_characters_survive_roundtrip(tmp_path):
    # The #10 regression: ':' '#' and a leading '-' must not corrupt the YAML.
    cfg = {"results_dir": "a: b # c", "note": "-leading", "variant": "on"}
    p = tmp_path / "config.yaml"
    config_io.save_config(p, cfg)
    assert config_io.load_config(p) == cfg

def test_missing_file_returns_empty(tmp_path):
    assert config_io.load_config(tmp_path / "nope.yaml") == {}

def test_bad_yaml_returns_error(tmp_path):
    p = tmp_path / "config.yaml"
    p.write_text("queries: [unterminated\n")
    assert "__error__" in config_io.load_config(p)

def test_helix_and_energy_set_survive_roundtrip(tmp_path):
    cfg = {
        "intarna": {
            "model": "B",
            "energy_set": "Turner99",
            "helix": {
                "min_bp": 3, "max_bp": 8, "max_internal_loop": None,
                "min_unpaired_probability": None, "max_energy": -1.5,
                "full_energy": True,
            },
        },
    }
    p = tmp_path / "config.yaml"
    assert config_io.save_config(p, cfg)["ok"] is True
    assert config_io.load_config(p) == cfg

def test_save_is_atomic_no_partial(tmp_path):
    p = tmp_path / "config.yaml"
    config_io.save_config(p, {"a": 1})
    # no leftover temp files in the directory
    assert [x.name for x in tmp_path.iterdir()] == ["config.yaml"]

def test_save_keeps_the_existing_files_mode(tmp_path):
    # A temp file + os.replace used to hand config.yaml the temp file's 0600.
    p = tmp_path / "config.yaml"
    for mode in (0o644, 0o640):
        p.write_text("a: 0\n")
        p.chmod(mode)
        config_io.save_config(p, {"a": 1})
        assert p.stat().st_mode & 0o777 == mode

def test_save_gives_a_new_file_the_umask_mode(tmp_path):
    old = os.umask(0o027)
    try:
        config_io.save_config(tmp_path / "config.yaml", {"a": 1})
    finally:
        os.umask(old)
    assert (tmp_path / "config.yaml").stat().st_mode & 0o777 == 0o640

SHIPPED = Path(__file__).resolve().parents[2] / "Config" / "config.yaml"



def test_save_keeps_every_comment_of_the_shipped_config(tmp_path):
    # PyYAML drops comments; the shipped file documents most keys in them.
    p = tmp_path / "config.yaml"
    p.write_text(SHIPPED.read_text())
    cfg = config_io.load_config(p)
    res = config_io.save_config(p, cfg)
    assert res["comments_kept"] is True
    comments = lambda text: [l[l.index("#"):] for l in text.splitlines() if "#" in l]
    assert comments(p.read_text()) == comments(SHIPPED.read_text())
    assert config_io.load_config(p) == cfg


def test_comments_follow_their_keys_through_value_changes(tmp_path):
    p = tmp_path / "config.yaml"
    p.write_text(
        "#----- header -----#\n"
        "a: 1          # inline a\n"
        "gone: 2       # dropped with its key\n"
        "block:\n"
        "  x: null     # inline x\n"
        "              # continuation of x\n"
        "\n"
        "  # header of y\n"
        "  y: true\n"
        "# trailing\n"
    )
    cfg = {"a": 10, "block": {"x": "on", "y": False, "z": 3}, "new": None}
    config_io.save_config(p, cfg)
    assert p.read_text() == (
        "#----- header -----#\n"
        "a: 10         # inline a\n"
        "block:\n"
        "  x: 'on'     # inline x\n"
        "              # continuation of x\n"
        "\n"
        "  # header of y\n"
        "  y: false\n"
        "  z: 3\n"
        "new: null\n"
        "# trailing\n"
    )
    assert config_io.load_config(p) == cfg


def test_a_hash_inside_a_quoted_value_is_not_a_comment(tmp_path):
    p = tmp_path / "config.yaml"
    p.write_text("results_dir: 'a: b # c'   # real comment\n")
    cfg = {"results_dir": "x # y"}
    config_io.save_config(p, cfg)
    assert p.read_text() == "results_dir: 'x # y'      # real comment\n"  # same column
    assert config_io.load_config(p) == cfg


def test_a_failed_merge_falls_back_to_the_plain_dump(tmp_path, monkeypatch):
    p = tmp_path / "config.yaml"
    p.write_text("a: 1  # kept?\n")
    monkeypatch.setattr(config_io, "_with_comments", lambda *args: None)
    res = config_io.save_config(p, {"a": 2})
    assert res["comments_kept"] is False
    assert p.read_text() == "a: 2\n"


def test_the_preview_is_the_text_save_writes(tmp_path):
    # The YAML panel shows render_config's text, so it must be byte-for-byte the saved file.
    p = tmp_path / "config.yaml"
    p.write_text(SHIPPED.read_text())
    cfg = config_io.load_config(p)
    cfg["threads"] = 3
    text, comments_kept = config_io.render_config(p, cfg)
    assert p.read_text() == SHIPPED.read_text()        # rendering writes nothing
    config_io.save_config(p, cfg)
    assert p.read_text() == text
    assert comments_kept is True

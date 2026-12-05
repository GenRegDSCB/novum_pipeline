"""End to end: the built page in Qt WebEngine, driven against the real API in a sandbox root.
prepare_inputs.py and snakemake are fakes, so nothing touches the network or the real config."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

UI = Path(__file__).resolve().parents[1]
ROOT = UI.parent
pytest.importorskip("PyQt6.QtWebEngineWidgets")
if not (UI / "dist" / "index.html").is_file():
    pytest.skip("UI/dist is not built (cd UI && npm run build)", allow_module_level=True)

FAKE_PREPARE = '''import sys, time
from pathlib import Path
args = sys.argv[1:]
config = Path(args[args.index("--config") + 1])
for i, name in enumerate(["veillonella_parvula", "clostridium_sgb6173"], 1):
    print(f"  [{i:>3}/2] {name!r} ... ", flush=True)
    time.sleep(0.3)
for name in ("Data/Raw/RNAs/veillonella_parvula.fa", "Data/Raw/genomes/GCF_000024945.1_ASM2494v1_cds_rna_from_genomic.fna"):
    Path(name).touch()
config.write_text("queries:\\n  veillonella_parvula: Data/Raw/RNAs/veillonella_parvula.fa\\n"
                  "targets:\\n  veillonella_parvula: Data/Raw/genomes/GCF_000024945.1_ASM2494v1_cds_rna_from_genomic.fna\\n")
Path("data-prep/prep_report.tsv").write_text(
    "TAXON\\tGENOME_STATUS\\tACCESSION\\tASSEMBLY_NAME\\tGENOME_PATH\\tRNA_STATUS\\tMIRNA_INPUT\\tMIRNA_STATUS\\tMIRNA_RESOLVED\\n"
    "veillonella_parvula\\tok\\tGCF_000024945.1\\tASM2494v1\\tData/Raw/genomes/GCF_000024945.1_ASM2494v1_cds_rna_from_genomic.fna\\tmerged\\thsa-miR-200b-3p\\tok\\thsa-miR-200b-3p\\n"
    "clostridium_sgb6173\\tno_assembly\\t-\\t-\\t-\\t-\\thsa-miR-1181\\tok\\thsa-miR-1181\\n")
'''
FAKE_SNAKEMAKE = '''#!/bin/sh
echo "Building DAG of jobs..."
for i in 1 2 3; do sleep 0.3; echo "$i of 3 steps ($((i * 33))%) done"; done
'''

SET = "var set = (el, v) => { Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };"
STEPS = [
    {"name": "loaded", "js": "document.querySelector('.status').textContent"},
    {"name": "go shared", "js": "document.querySelectorAll('.rail-steps button')[2].click(); 'ok'", "after": 400},
    {"name": "threads 4", "js": SET + "set(document.getElementById('f-threads'), '4'); document.querySelector('.save-state').textContent"},
    {"name": "set hits", "js": "document.querySelector('[data-path=\"max_suboptimal_hits\"] .nul-clear').click(); document.querySelector('[data-path=\"max_suboptimal_hits\"] .nul-set').focus(); document.querySelector('[data-path=\"max_suboptimal_hits\"] .nul-set').click(); 'ok'"},
    {"name": "hits box after Set", "js": "document.querySelector('[data-path=\"max_suboptimal_hits\"] input').value"},
    {"name": "save", "js": "document.getElementById('saveBtn').click(); 'ok'", "after": 600},
    {"name": "saved", "js": "document.querySelector('.save-state').textContent"},
    {"name": "preview", "js": "document.getElementById('yamlBtn').click(); 'ok'", "after": 700},
    {"name": "preview text", "js": "document.querySelector('.yaml').textContent.includes('threads: 4') && document.getElementById('yamlCard').open"},
    {"key": "Escape", "after": 400},
    {"name": "preview closed", "js": "document.getElementById('yamlCard').open"},
    {"name": "go prepare", "js": "document.querySelectorAll('.rail-steps button')[0].click(); 'ok'", "after": 400},
    {"name": "pairs", "js": SET + "set(document.querySelector('textarea'), 'Veillonella parvula\\thsa-miR-200b-3p\\nClostridium_SGB6173 hsa-miR-1181\\nlonely'); 'ok'", "after": 600},
    {"name": "count", "js": "document.querySelector('.toolbar .count').textContent"},
    {"name": "prepare", "js": "document.querySelector('.prep-actions .btn').click(); 'ok'", "after": 2500},
    {"name": "prepared", "js": "document.getElementById('runTitle').textContent + ' | ' + document.querySelector('.run-path').textContent"},
    {"name": "dismiss", "js": "document.querySelector('.run-actions .btn').click(); 'ok'", "after": 500},
    {"name": "focus after prepare", "js": "document.activeElement.id"},
    {"name": "results", "js": "document.querySelectorAll('.results tbody tr').length + ' ' + document.querySelector('.results .group-state').textContent"},
    {"name": "go run", "js": "document.querySelectorAll('.rail-steps button')[8].click(); 'ok'", "after": 900},
    {"name": "run", "js": "document.getElementById('runBtn').click(); 'ok'", "after": 2500},
    {"name": "ran", "js": "document.getElementById('runTitle').textContent + ' | ' + document.querySelector('.run-count').textContent"},
]


@pytest.fixture
def sandbox(tmp_path):
    (tmp_path / "Config").mkdir()
    config = tmp_path / "Config" / "config.yaml"
    config.write_text("# e2e marker\n" + (ROOT / "Config" / "config.yaml").read_text())   # a comment Save must keep
    for d in ("Data/Raw/RNAs", "Data/Raw/genomes", "Data/Results", "data-prep", "bin"):
        (tmp_path / d).mkdir(parents=True)
    config = yaml.safe_load((tmp_path / "Config" / "config.yaml").read_text())
    for path in [*config["queries"].values(), *config["targets"].values()]:
        (tmp_path / path).touch()                 # Run refuses an input file that does not exist
    (tmp_path / "data-prep" / "prepare_inputs.py").write_text(FAKE_PREPARE)
    snakemake = tmp_path / "bin" / "snakemake"
    snakemake.write_text(FAKE_SNAKEMAKE)
    snakemake.chmod(0o755)
    return tmp_path


def test_the_page_saves_prepares_and_runs(sandbox):
    steps = sandbox / "steps.json"
    steps.write_text(json.dumps(STEPS))
    env = {**os.environ, "QT_QPA_PLATFORM": "offscreen", "PATH": f"{sandbox / 'bin'}:{os.environ['PATH']}",
           "QTWEBENGINE_CHROMIUM_FLAGS": "--disable-gpu --log-level=3"}
    n = len(yaml.safe_load((sandbox / "Config" / "config.yaml").read_text())["targets"])
    out = subprocess.run([sys.executable, str(UI / "tests" / "qt_probe.py"), str(sandbox), str(steps)],
                         capture_output=True, text=True, env=env, timeout=150).stdout
    got = {r["step"]: r["result"] for r in map(json.loads, (l for l in out.splitlines() if l.startswith("{")))}
    errors = [l for l in out.splitlines() if l.startswith("CONSOLE[Error")]
    assert not errors, errors
    assert got["loaded"].startswith(f"Ready to run {n} sample")
    assert got["threads 4"] == "Unsaved changes"
    assert got["hits box after Set"] == "1"            # handoff #2: Set shows its value at once
    assert got["saved"] == "Saved"
    text = (sandbox / "Config" / "config.yaml").read_text()
    assert "threads: 4" in text and "# e2e marker" in text
    assert got["preview text"] is True and got["preview closed"] is False
    assert got["count"] == "2 bacteria, 2 miRNAs"         # counted by data-prep/pairs.py
    assert got["prepared"].startswith(f"Samples prepared | Replaced {n} sample")
    assert got["focus after prepare"] == "nextBtn"       # set once the dialog has closed
    assert got["results"] == "2 1 sample ready, 1 bacterium skipped"
    assert got["ran"] == "Run finished | 3 of 3 jobs done"

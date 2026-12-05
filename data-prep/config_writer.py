"""config_writer.py — surgically rewrite queries:/targets: blocks in config.yaml,
preserving every other line (comments, params, formatting)."""

import os
import re
import secrets
import stat
from pathlib import Path

import yaml

# The editor's Save (UI/config_io.py) dumps with these too, so both quote keys the same way
YAML_DUMP_OPTIONS = {"width": 1_000_000, "allow_unicode": True}


#----- Swaps one top-level key's entries for `mapping`, carrying the block's comments through -----#
def replace_block(lines: list[str], key: str, mapping: dict[str, str]) -> list[str]:
    key_re = re.compile(rf"^{re.escape(key)}:\s*$")          # top-level, anchored
    i = next((idx for idx, ln in enumerate(lines) if key_re.match(ln)), None)
    if i is None:
        raise ValueError(f"expected top-level '{key}:' in config")

    # The block runs to the next top-level KEY. A column-0 comment must not end it, or the
    # old entries below it survive as silent duplicate mapping keys (last wins).
    end = i + 1
    for j in range(i + 1, len(lines)):
        ln = lines[j]
        if ln.strip() == "" or ln[:1] in (" ", "\t") or ln.lstrip().startswith("#"):
            end = j + 1
            continue
        break

    # Entries are replaced wholesale; the block's blanks and comments are re-emitted below them.
    kept = [ln for ln in lines[i + 1 : end]
            if ln.strip() == "" or ln.lstrip().startswith("#")]
    # Quoted only where YAML needs it: [Ruminococcus] gnavus
    new_entries = ["  " + yaml.safe_dump({k: v}, **YAML_DUMP_OPTIONS).rstrip("\n")
                   for k, v in mapping.items()]
    return lines[: i + 1] + new_entries + kept + lines[end:]


#----- Writes text or bytes via a same-directory temp file + os.replace, so a crash never leaves a
#      partial file. 0o666 lets umask set a new file's mode; an existing file keeps its own -----#
def atomic_write(path, data: str | bytes) -> None:
    path = Path(os.path.realpath(path))      # through a symlink: replacing the link would orphan its target
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(8)}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o666)
    try:
        with os.fdopen(fd, "wb" if isinstance(data, bytes) else "w") as fh:
            if path.exists():
                os.chmod(tmp, stat.S_IMODE(path.stat().st_mode))
            fh.write(data)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


#----- The config text with queries: and targets: rewritten; raises before anything is written -----#
def path_blocks_text(config_path, queries: dict[str, str], targets: dict[str, str]) -> str:
    lines = Path(config_path).read_text().splitlines()
    lines = replace_block(lines, "queries", queries)
    lines = replace_block(lines, "targets", targets)
    return "\n".join(lines) + "\n"


#----- Rewrites queries: and targets: atomically -----#
def update_path_blocks(config_path, queries: dict[str, str], targets: dict[str, str]) -> None:
    atomic_write(config_path, path_blocks_text(config_path, queries, targets))

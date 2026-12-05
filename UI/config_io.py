"""Load and save Config/config.yaml for the UI bridge; stdlib + PyYAML only, so testable without Qt.
Save rebuilds the file from the UI's dict and carries the old file's comments across by key path."""
from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "data-prep"))
from config_writer import YAML_DUMP_OPTIONS, atomic_write  # noqa: E402  stdlib + PyYAML, like this module

# libyaml's C parser is ~12x faster on this config
try:
    from yaml import CSafeLoader as _Loader, CSafeDumper as _Dumper
except ImportError:                                  # pragma: no cover - env without libyaml
    from yaml import SafeLoader as _Loader, SafeDumper as _Dumper

#----- A block-mapping key line: indent, then a quoted or plain key, then ':' -----#
_KEY_LINE = re.compile(r"""^( *)('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^\s#'"\-?][^:#]*?):(?=\s|$)""")


#----- The on-disk config as a dict, None if the file is missing; ValueError with a plain message otherwise -----#
def load_config(path):
    p = Path(path)
    if not p.exists():
        return None
    try:
        data = yaml.load(p.read_text(), Loader=_Loader)
    except (OSError, UnicodeDecodeError) as exc:
        raise ValueError(f"Cannot read {p}: {exc}") from None
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        where = f"Line {mark.line + 1}, column {mark.column + 1}: " if mark else ""
        raise ValueError(f"{p.parent.name}/{p.name} is not valid YAML. {where}{getattr(exc, 'problem', None) or exc}.") from None
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise ValueError(f"{p.parent.name}/{p.name} must be a mapping of keys at the top level.")
    return data


#----- `new`, keeping each old value it only respells (the page's JSON turns -18.0 into -18; the form
#      edits a list ladder as text). Snakemake compares params by repr, so a respelling reruns jobs -----#
def _keep_spelling(new, old):
    if isinstance(new, dict) and isinstance(old, dict):
        return {k: _keep_spelling(v, old[k]) if k in old else v for k, v in new.items()}
    if isinstance(old, float) and type(new) is int and old == new:
        return old
    if isinstance(old, list) and isinstance(new, str) and ",".join(map(str, old)) == new:
        return old
    return new


#----- The text Save writes, and whether the old file's comments were kept -----#
def render_config(path, config):
    p = Path(path)
    old = p.read_text() if p.is_file() else ""
    try:
        config = _keep_spelling(config, yaml.load(old, Loader=_Loader))
    except yaml.YAMLError:
        pass
    text = yaml.dump(config, Dumper=_Dumper, sort_keys=False, default_flow_style=False,
                     **YAML_DUMP_OPTIONS)
    if "#" not in old:
        return text, True
    merged = _with_comments(text, old, config)
    return (merged, True) if merged else (text, False)


#----- Write `config` as render_config spells it, atomically -----#
def save_config(path, config):
    p = Path(path)
    text, comments_kept = render_config(p, config)
    p.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(p, text)
    return {"ok": True, "comments_kept": comments_kept}


#----- The key path a key line opens, popping the stack of enclosing (indent, key) -----#
def _key_path(stack, match):
    indent = len(match.group(1))
    key = match.group(2)
    if key[:1] in ("'", '"'):
        key = yaml.load(key, Loader=_Loader)
    while stack and stack[-1][0] >= indent:
        stack.pop()
    stack.append((indent, str(key)))
    return tuple(k for _, k in stack), indent


#----- Column of the end-of-line comment after a key's ':', else None. A '#' opens one only
#      after whitespace and outside a quoted value -----#
def _comment_column(rest):
    body = rest.lstrip()
    offset = len(rest) - len(body)
    if body.startswith("#"):
        return offset
    start = 0
    if body[:1] in ("'", '"'):
        quote, i = body[0], 1
        while i < len(body):
            if quote == '"' and body[i] == "\\":
                i += 2
                continue
            if body[i] == quote:
                if quote == "'" and body[i + 1:i + 2] == "'":
                    i += 2
                    continue
                break
            i += 1
        start = i + 1
    hit = re.search(r"\s#", body[start:])
    return None if hit is None else offset + start + hit.start() + 1


#----- The old file's comments by key path: lines `before` a key, its `inline` comment, and
#      deeper lines `after` it. `end` holds what trails the last key -----#
def _harvest_comments(old_text):
    before, inline, after = {}, {}, {}
    stack, pending, last = [], [], None

    def flush(next_indent):
        lead = 0
        while (last is not None and lead < len(pending) and pending[lead].strip()
               and len(pending[lead]) - len(pending[lead].lstrip()) > next_indent):
            lead += 1
        if lead:
            after.setdefault(last, []).extend(pending[:lead])
        rest = pending[lead:]
        pending.clear()
        return rest

    for line in old_text.splitlines():
        match = _KEY_LINE.match(line)
        if match is None:
            if not line.strip() or line.lstrip().startswith("#"):
                pending.append(line)
            continue
        path, indent = _key_path(stack, match)
        before[path] = flush(indent)
        column = _comment_column(line[match.end():])
        if column is not None:
            column += match.end()
            inline[path] = (column, line[column:].rstrip())
        last = path
    end = flush(0)
    return before, inline, after, end


#----- `new_text` with the old comments, or None unless it parses back to `config` -----#
def _with_comments(new_text, old_text, config):
    before, inline, after, end = _harvest_comments(old_text)
    out, stack = [], []
    for line in new_text.splitlines():
        match = _KEY_LINE.match(line)
        if match is None:
            out.append(line)
            continue
        path, _ = _key_path(stack, match)
        out.extend(before.get(path, ()))
        if path in inline:
            column, comment = inline[path]
            line = line + " " * max(2, column - len(line)) + comment
        out.append(line)
        out.extend(after.get(path, ()))
    out.extend(end)
    merged = "\n".join(out).rstrip("\n") + "\n"
    try:
        same = yaml.load(merged, Loader=_Loader) == config
    except yaml.YAMLError:
        same = False
    return merged if same else None

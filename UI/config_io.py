"""Load and save Config/config.yaml for the UI bridge; stdlib + PyYAML only, so testable without Qt.
Save rebuilds the file from the UI's dict and carries the old file's comments across by key path."""
from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "data-prep"))
from config_writer import atomic_write  # noqa: E402  stdlib-only

# libyaml's C parser is ~12x faster on this config; the pure-Python classes are a fallback.
try:
    from yaml import CSafeLoader as _Loader, CSafeDumper as _Dumper
except ImportError:                                  # pragma: no cover - env without libyaml
    from yaml import SafeLoader as _Loader, SafeDumper as _Dumper

#----- A block-mapping key line: indent, then a quoted or plain key, then ':' -----#
_KEY_LINE = re.compile(r"""^( *)('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^\s#'"\-?][^:#]*?):(?=\s|$)""")


#----- Parse the on-disk config into a plain dict; never raises to the UI -----#
def load_config(path):
    p = Path(path)
    try:
        text = p.read_text()
    except OSError:
        return {}
    try:
        data = yaml.load(text, Loader=_Loader)
    except yaml.YAMLError as exc:
        return {"__error__": str(exc)}
    return data if isinstance(data, dict) else {}


#----- The text Save writes, and whether the old file's comments were kept -----#
def render_config(path, config):
    p = Path(path)
    text = yaml.dump(config, Dumper=_Dumper, sort_keys=False, width=1_000_000,
                     default_flow_style=False, allow_unicode=True)
    old = p.read_text() if p.is_file() else ""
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
    return {"ok": True, "path": str(p), "comments_kept": comments_kept}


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

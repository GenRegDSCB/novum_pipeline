// Novum Pipeline — YAML panel highlighter for preview_config's text (what Save writes).

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const span = (cls, s) => (cls && s ? `<span class="${cls}">${esc(s)}</span>` : esc(s));

//----- A line: indent (and list dash), an optional `key:`, then the rest -----//
const LINE = /^(\s*(?:- )?)(?:('[^']*'|"[^"]*"|[^\s#'"][^:#]*?):(?=\s|$))?(.*)$/;

//----- Splits value from end-of-line comment: a '#' at the start or after a space, outside a
//      leading quoted value -----//
function splitComment(rest) {
  const lead = rest.length - rest.trimStart().length;
  let from = lead;
  const quote = rest[lead];
  if (quote === "'" || quote === '"') {
    const end = rest.indexOf(quote, lead + 1);   // shortcut: ignores escaped quotes; colour only
    from = end < 0 ? rest.length : end + 1;
  }
  const hit = rest.slice(from).search(/(?<=^|\s)#/);
  return hit < 0 ? [rest, ""] : [rest.slice(0, from + hit), rest.slice(from + hit)];
}

//----- Colour class of one value as PyYAML writes it; flow `[]` / `{}` stay plain -----//
const scalarClass = (v) =>
  /^['"]/.test(v) ? "y-str"
  : /^(null|~)$/.test(v) ? "y-null"
  : /^(true|false)$/.test(v) ? "y-bool"
  : /^[-+]?(\.\d+|\d[\d_]*(\.\d*)?)([eE][-+]?\d+)?$/.test(v) ? "y-num"
  : /^[[{]/.test(v) ? "" : "y-str";

//----- One line as HTML. Every character is kept, so the text shown is the text saved -----//
function highlightLine(line) {
  const [, lead, key, rest] = LINE.exec(line);
  const [value, comment] = splitComment(rest);
  const v = value.trim();
  const at = value.indexOf(v);
  return esc(lead) + (key ? span("y-key", key) + ":" : "")
       + esc(value.slice(0, at)) + span(scalarClass(v), v) + esc(value.slice(at + v.length))
       + span("y-comment", comment);
}

window.highlightYAML = (text) => text.split("\n").map(highlightLine).join("\n");

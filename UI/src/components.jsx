// Novum Pipeline — shared form components (React, Babel), published on `window` at the foot.

const { useState, useRef, useEffect, useMemo } = React;

//----- primitives -----//

//----- On/off switch -----//
function Toggle({ on, onChange, ariaLabel, disabled = false }) {
  return (
    <button
      type="button"
      className={`toggle ${on ? "on" : ""}`}
      onClick={() => onChange(!on)}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={on}
    />
  );
}

//----- Grey labeled subcard. `right` sits on the label row; `locked` gives the hatched fill of
//      a field another setting has taken over -----//
function Subcard({ label, hint, right, locked = false, children }) {
  return (
    <div className={`subcard ${locked ? "locked" : ""}`}>
      <div className="subcard-label">
        <span>{label}{hint && <em> · {hint}</em>}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

//----- Subcard holding one <select> over a list of {value, label} options -----//
function SelectSubcard({ label, hint, options, value, onChange }) {
  return (
    <Subcard label={label} hint={hint}>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </Subcard>
  );
}

//----- Subcard with one number input (`attrs`: min, step). An empty box or a value below min
//      is never stored, so the box goes back to the last value -----//
function NumberSubcard({ label, hint, value, onChange, ...attrs }) {
  const accept = (text) => {
    const n = Number(text);
    if (text !== "" && !(n < attrs.min)) onChange(n);
  };
  return (
    <Subcard label={label} hint={hint}>
      <input className="input mono" type="number" {...attrs} value={value}
             onChange={(e) => accept(e.target.value)} />
    </Subcard>
  );
}

//----- Subcard whose body is a wrapping row of PillToggles -----//
function PillGroup({ label, hint, children }) {
  return (
    <Subcard label={label} hint={hint}>
      <div className="pill-row">
        {children}
      </div>
    </Subcard>
  );
}

//----- Pill-style on/off toggle, for the IntaRNA flag groups and the plot types -----//
function PillToggle({ on, onChange, label }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className="btn sm"
      aria-pressed={on}
      style={{
        background: on ? "var(--accent-soft)" : "var(--surface)",
        color: on ? "var(--accent-ink)" : "var(--fg-2)",
        borderColor: on ? "var(--accent)" : "var(--line)",
      }}
    >
      {on ? "✓ " : ""}{label}
    </button>
  );
}

//----- Single-select segmented control: a radiogroup, one tab stop, arrow keys move -----//
function SegmentedControl({ options, value, onChange, ariaLabel }) {
  const ref = useRef(null);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const onKeyDown = (e) => {
    const dir = (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1
              : (e.key === "ArrowLeft" || e.key === "ArrowUp") ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (idx + dir + options.length) % options.length;
    onChange(options[next].value);
    ref.current?.querySelectorAll('[role="radio"]')[next]?.focus({ preventScroll: true });
  };
  return (
    <div className="variation-switch" role="radiogroup" aria-label={ariaLabel} ref={ref} onKeyDown={onKeyDown}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            className={active ? "active" : ""}
            onClick={() => onChange(o.value)}
            style={{ padding: "6px 14px" }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

//----- Wraps a group that is inert under the current settings; <fieldset disabled> takes its
//      controls out of the tab order. `className` is the inner layout class -----//
function DisableGroup({ disabled, className = "", children }) {
  return (
    <fieldset className="group-fieldset" disabled={disabled}>
      <div className={className}>{children}</div>
    </fieldset>
  );
}

//----- Note beside a group header: "muted" = inert, "warn" = the run misbehaves -----//
function InlineNote({ tone = "muted", children }) {
  return <span className={`hint italic inline ${tone === "warn" ? "warn" : ""}`}>{children}</span>;
}

//----- Focus for the run overlay and YAML panel: move in on open, trap Tab, close on Escape
//      when `onEscape` is given, and restore focus on close -----//
function useDialog(ref, open, { onEscape } = {}) {
  const prevFocus = useRef(null);
  const escRef = useRef(onEscape);
  escRef.current = onEscape;

  useEffect(() => {
    if (!open) return;
    const node = ref.current;
    if (!node) return;
    prevFocus.current = document.activeElement;
    const SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const focusables = () => Array.from(node.querySelectorAll(SEL));
    // preventScroll: a plain focus() scrolls the content toward the sliding panel.
    (focusables()[0] || node).focus({ preventScroll: true });

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (escRef.current) { e.stopPropagation(); escRef.current(); }
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus({ preventScroll: true });
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus({ preventScroll: true });
      }
    };
    node.addEventListener("keydown", onKeyDown);
    return () => {
      node.removeEventListener("keydown", onKeyDown);
      const prev = prevFocus.current;
      prevFocus.current = null;
      if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [open]);
}

//----- Catches render errors below it, so one exception does not blank the window -----//
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    this.setState({ error, info });
    console.error("UI error:", error, info);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{
        margin: 24, padding: 18,
        background: "var(--danger-a12)",
        border: "1px solid var(--danger)",
        borderRadius: "var(--r-sm)",
        fontFamily: "var(--font-mono)",
        fontSize: 12.5,
        color: "var(--fg)",
        whiteSpace: "pre-wrap",
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>UI render error</div>
        <div>{String(this.state.error)}</div>
        {this.state.info?.componentStack && (
          <div style={{ color: "var(--fg-3)", marginTop: 8 }}>
            {this.state.info.componentStack}
          </div>
        )}
        <button className="btn sm" style={{ marginTop: 12 }}
          onClick={() => this.setState({ error: null, info: null })}>
          Reset
        </button>
      </div>
    );
  }
}

//----- Native file or folder dialog: the picked path, or null on cancel. Without the launcher
//      it falls back to a text prompt -----//
async function browsePath(kind, current, placeholder) {
  const api = window.pywebview?.api;
  if (typeof api?.pick_path !== "function") {
    return prompt(`Select ${kind} (simulated)`, current || placeholder || "");
  }
  const res = await api.pick_path(kind, current || "");
  return res?.ok ? res.path : null;
}

//----- Single free-text path plus a Browse button (the results directory) -----//
function PathInput({ value, onChange, placeholder }) {
  return (
    <div className="field-row">
      <input
        className="input mono"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
      <button
        className="btn"
        type="button"
        onClick={async () => {
          const pick = await browsePath("folder", value, placeholder);
          if (pick != null) onChange(pick);
        }}
        title="Browse…"
      >
        <FolderIcon /> Browse…
      </button>
    </div>
  );
}

//----- Add/update/remove for a list section; `minLength` rows are always kept -----//
function makeListEditor(items, setItems, makeItem, minLength = 0) {
  return {
    add: () => setItems([...items, makeItem()]),
    update: (idx, patch) => {
      const copy = items.slice();
      copy[idx] = { ...copy[idx], ...patch };
      setItems(copy);
    },
    remove: (idx) => {
      if (items.length <= minLength) return;
      const copy = items.slice();
      copy.splice(idx, 1);
      setItems(copy);
    },
  };
}

//----- Editor for the three plots pair-lists: a required value plus an optional miRNA -----//
function PairListEditor({ heading, noun, valueHeader, valuePlaceholder, items, editor }) {
  return (
    <div>
      <div className="row-head">
        <div className="eyebrow strong">{heading} · {items.length}</div>
        <div className="spacer" />
        <button className="btn sm" onClick={editor.add}><PlusIcon /> Add {noun}</button>
      </div>
      <div className="eyebrow pair-row head">
        <span>{valueHeader}</span>
        <span>miRNA <span style={{ textTransform: "none", fontWeight: 400 }}>· optional</span></span>
        <span></span>
      </div>
      <div className="stack xs">
        {items.map((it, i) => {
          // Save drops a row with no value, so a lone miRNA is flagged.
          const orphanMirna = !!(it.mirna && it.mirna.trim() && !(it.value && it.value.trim()));
          return (
            <div key={it.id} className="pair-row">
              <input
                className="input mono"
                value={it.value}
                placeholder={valuePlaceholder}
                onChange={(e) => editor.update(i, { value: e.target.value })}
                style={{ borderColor: orphanMirna ? "var(--danger)" : undefined }}
                aria-invalid={orphanMirna}
              />
              <input
                className="input mono"
                value={it.mirna}
                placeholder="miRNA (optional), e.g. hsa-miR-1226-5p"
                onChange={(e) => editor.update(i, { mirna: e.target.value })}
              />
              <button className="btn sm danger-ghost" onClick={() => editor.remove(i)} aria-label={`Remove ${noun}`}>
                <TrashIcon />
              </button>
            </div>
          );
        })}
        {items.length === 0 && (
          <div className="hint italic">No {heading.toLowerCase()} — list will be empty.</div>
        )}
      </div>
    </div>
  );
}

//----- launcher bridge -----//

//----- A launcher directory listing as [items, refresh]. items: undefined = no bridge, null =
//      loading, [] = empty, [...] = files; KeyedFileRow reads exactly these -----//
function useApiList(method) {
  const [items, setItems] = useState(undefined);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const fetchOnce = () => {
      const api = window.pywebview?.api;
      if (typeof api?.[method] !== "function") return false;
      setItems(null);
      Promise.resolve(api[method]())
        .then((data) => { if (!cancelled) setItems(Array.isArray(data) ? data : []); })
        .catch(() => { if (!cancelled) setItems([]); });
      return true;
    };

    if (fetchOnce()) return () => { cancelled = true; };

    // No bridge yet: stay `undefined` (the preview form) until pywebviewready fires.
    const onReady = () => fetchOnce();
    window.addEventListener("pywebviewready", onReady);
    return () => { cancelled = true; window.removeEventListener("pywebviewready", onReady); };
  }, [method, epoch]);

  return [items, () => setEpoch((n) => n + 1)];
}

//----- keyed file/path row -----//

//----- One Queries or Targets row: a dropdown over the listed folder, or a path box without
//      the launcher. A path outside the folder stays selectable and is marked -----//
function KeyedFileRow({
  keyVal, pathVal, onKey, onPath, onRemove, canRemove,
  placeholderKey, placeholderPath, items, emptyHint,
}) {
  const usePicker = items !== undefined;
  const loading = items === null;
  const listed = items || [];
  const outside = pathVal && !loading && !listed.some((f) => f.path === pathVal);
  const options = outside ? [{ name: `${pathVal} · not in folder`, path: pathVal }, ...listed] : listed;
  const empty = options.length === 0;   // read only after `loading`

  return (
    <div className="keyed-row">
      <input
        className="input mono"
        value={keyVal}
        placeholder={placeholderKey}
        onChange={(e) => onKey(e.target.value)}
        aria-label="Key"
      />
      {usePicker ? (
        <select
          className="select"
          value={pathVal || ""}
          onChange={(e) => onPath(e.target.value)}
          disabled={loading || empty}
          aria-label="File"
        >
          <option value="" disabled>
            {loading ? "Loading…" : empty ? (emptyHint || "No files") : "— select a file —"}
          </option>
          {options.map((f) => (
            <option key={f.path} value={f.path}>{f.name}</option>
          ))}
        </select>
      ) : (
        <input
          className="input mono"
          value={pathVal}
          placeholder={placeholderPath}
          onChange={(e) => onPath(e.target.value)}
          spellCheck={false}
          aria-label="Path"
        />
      )}
      <button
        className="btn sm"
        type="button"
        onClick={async () => {
          const pick = await browsePath("file", pathVal, placeholderPath);
          if (pick != null) onPath(pick);
        }}
        title="Browse…"
        aria-label="Browse…"
      >
        <FolderIcon />
      </button>
      <button
        className="btn sm danger-ghost"
        onClick={onRemove}
        disabled={!canRemove}
        title="Remove"
        aria-label="Remove"
      >
        <TrashIcon />
      </button>
    </div>
  );
}

//----- icons -----//

//----- Inline SVG icons, sized to sit inside a .btn beside its label -----//
function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M1.5 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.5h5a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12V4.5Z"
        stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
    </svg>
  );
}
function PlusIcon() { return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>; }
function TrashIcon() { return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M3 5h10M6.5 5V3.5A.5.5 0 0 1 7 3h2a.5.5 0 0 1 .5.5V5M4.5 5l.5 8a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1l.5-8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function CodeIcon() { return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M6 4.5L2.5 8 6 11.5M10 4.5L13.5 8 10 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function PlayIcon() { return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 2.5v7l6-3.5-6-3.5Z" fill="currentColor"/></svg>; }
function SaveIcon() { return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M3 3h8.5L13 4.5V13a.5.5 0 0 1-.5.5h-9A.5.5 0 0 1 3 13V3Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/><path d="M5.5 3v3h4V3M5.5 13v-4h4v4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>; }
function SunIcon() { return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.3 3.3l1 1M11.7 11.7l1 1M3.3 12.7l1-1M11.7 4.3l1-1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>; }
function MoonIcon() { return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3c0-.5.07-1 .2-1.5A6 6 0 1 0 14.5 9.3c-.5.13-1 .2-1.5.2Z" fill="currentColor"/></svg>; }
function CopyIcon() { return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden><rect x="4" y="4" width="9" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.3"/><path d="M3 10.5V3.5A.5.5 0 0 1 3.5 3h7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>; }
function CheckIcon({ size = 14 }) { return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden><path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function XIcon({ size = 14 }) { return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>; }
function StopIcon() { return <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden><rect x="2.5" y="2.5" width="7" height="7" rx="1" fill="currentColor"/></svg>; }

//----- nullable numeric input -----//

//----- A config field that can be null: the toggle off writes null. A `forcedNull` field is
//      taken over by another setting and shown locked, keeping its typed value -----//
function NullableField({
  name, doc, value, onChange,
  kind = "number",        // "number" | "integer" | "pair" | "text"
  pairLabels,             // ["start nt", "end nt"] etc.
  pairNumber = "integer", // "integer" | "float": what each side of a pair accepts
  forcedNull = false,
  forcedNullHint,
  nullHint,
  autoTag,                // OFF-state tag; names the value the tool falls back to
  pattern,                // "text" only: a RegExp a non-blank value must match
  placeholder,            // "text" only
  min,
  max
}) {
  const on = !forcedNull && value.set;
  // `<input type=number>` doesn't clamp typed input. Bounce to `min` only what more typing
  // cannot make valid (below `lowest`): "1" on the way to "12" stays, a whole-number 0 does not.
  const clamp = (n, lowest) => (min != null && min >= 0 && n < min && n < lowest ? min : n);
  const toInt = (s) => {
    if (s === "" || s === "-") return s;
    const n = parseInt(s, 10);
    return Number.isFinite(n) ? clamp(n, 1) : "";
  };
  // undefined = partial input ("1e", ".", "-"), ignored: stored, it would reach the YAML.
  const toFloat = (s) => {
    if (s === "") return s;
    const n = Number(s);
    return Number.isFinite(n) ? clamp(n, 0) : undefined;
  };
  const pairFloat = pairNumber === "float";
  let body;
  if (forcedNull) {
    body = <div className="ghost-input">{forcedNullHint || "null · provided elsewhere"}</div>;
  } else if (!on) {
    body = <div className="ghost-input">{nullHint || "null · loose"}</div>;
  } else if (kind === "text") {
    const text = value.value ?? "";
    const invalid = !!(pattern && text.trim() && !pattern.test(text.trim()));
    body = (
      <input
        className="input mono"
        type="text"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        style={{ borderColor: invalid ? "var(--danger)" : undefined }}
        aria-invalid={invalid}
        onChange={(e) => onChange({ ...value, value: e.target.value })}
      />
    );
  } else if (kind === "pair") {
    // `.pair-input` is a 3-column grid, so the separator must stay the middle child.
    body = (
      <div className="pair-input">
        {["a", "b"].map((side, i) => (
          <React.Fragment key={side}>
            {i === 1 && <span className="pair-sep">,</span>}
            <input
              className="input mono"
              type="number"
              step={pairFloat ? "any" : "1"}
              inputMode={pairFloat ? "decimal" : "numeric"}
              min={min}
              max={max}
              placeholder={pairLabels?.[i]}
              value={value[side] ?? ""}
              onChange={(e) => {
                const next = pairFloat ? toFloat(e.target.value) : toInt(e.target.value);
                if (next !== undefined) onChange({ ...value, [side]: next });
              }}
            />
          </React.Fragment>
        ))}
      </div>
    );
  } else {
    body = (
      <input
        className="input mono"
        type="number"
        inputMode={kind === "integer" ? "numeric" : "decimal"}
        step={kind === "integer" ? "1" : "any"}
        min={min}
        max={max}
        value={value.value}
        onChange={(e) => {
          const next = kind === "integer" ? toInt(e.target.value) : toFloat(e.target.value);
          if (next !== undefined) onChange({ ...value, value: next });
        }}
      />
    );
  }

  return (
    <div className={`nullable ${on ? "on" : ""} ${forcedNull ? "locked" : ""}`}>
      <div className="top">
        <div className="name">
          {name}{doc && <em> · {doc}</em>}
        </div>
        <div className="tag-row">
          <span className="auto-tag">
            {forcedNull ? "LOCKED · null" : (on ? "SET" : (autoTag || "AUTO (null)"))}
          </span>
          <Toggle
            on={on}
            onChange={(v) => onChange({ ...value, set: v })}
            disabled={forcedNull}
            ariaLabel={`Enable ${name}`}
          />
        </div>
      </div>
      {body}
    </div>
  );
}

//----- feedback / status -----//

//----- Spinner; `state` swaps it for a tick or a cross at the end, "sm" fits a button -----//
function Spinner({ state = "running", size = "md" }) {
  const cls = ["spinner", size === "md" ? "" : size,
               state === "success" ? "done success" : "",
               state === "failure" ? "done failure" : ""].filter(Boolean).join(" ");
  return (
    <div className={cls} role="status" aria-live="polite" aria-label="Working">
      {size !== "sm" && <span className="seed" />}
      {state === "success" && (
        <span className="glyph-overlay"><CheckIcon size={36} /></span>
      )}
      {state === "failure" && (
        <span className="glyph-overlay"><XIcon size={32} /></span>
      )}
    </div>
  );
}

//----- Bottom-right status pill. `tone` ∈ "neutral" | "success" | "danger" -----//
function Toast({ tone = "neutral", children }) {
  const cls = `toast ${tone === "neutral" ? "" : tone}`;
  return <div className={cls}>{children}</div>;
}

//----- "1 query" / "3 queries": the one place for these plurals -----//
function countOf(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

//----- Run scope, e.g. "3 queries × 2 targets · 16 threads per job" -----//
function formatScope(queries, targets, threads) {
  return `${countOf(queries, "query", "queries")} × ${countOf(targets, "target", "targets")}`
       + ` · ${threads} threads per job`;
}

//----- mm:ss, or h:mm:ss past an hour; undefined reads as 0 -----//
function formatElapsed(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}

//----- In-bar live indicator shown while a run (or a save) is mid-flight -----//
function ActivityRail({ label, elapsed, tone = "live" }) {
  const cls = `activity-rail ${tone === "live" ? "" : tone} ${tone === "saving" ? "solid" : ""}`;
  return (
    <span className={cls}>
      <span className="live-dot" aria-hidden />
      <span>{label}</span>
      {elapsed != null && <span className="elapsed">· {formatElapsed(elapsed)}</span>}
    </span>
  );
}

//----- The four overlay faces, built once: the overlay re-renders on every poll -----//
const RUN_VIEWS = {
  running: {
    glyph: "running",
    headline: "Hybridization in progress",
    sub: ({ queries, targets, threads }) =>
      `Running snakemake · ${formatScope(queries, targets, threads)}`,
  },
  succeeded: {
    glyph: "success",
    headline: "Pipeline complete",
    sub: () => "Snakemake finished cleanly. Outputs are in your results directory.",
  },
  failed: {
    glyph: "failure",
    headline: "Pipeline failed",
    sub: ({ code }) => (code == null ? "Snakemake did not start. The reason is below."
      : `Snakemake exited with code ${code}. The end of the run log is below.`),
  },
  cancelled: {
    glyph: "failure",
    headline: "Pipeline cancelled",
    sub: () => "The run was stopped before it finished.",
  },
};

//----- Modal for the life of a run: spinner, then the outcome and any log tail -----//
function RunOverlay({ open, status, onCancel, onClose, threads, queries, targets }) {
  const state = status?.state || "running";
  const elapsed = status?.elapsed || 0;
  const code = status?.returncode;
  const running = state === "running";
  const logTail = (state === "failed" || state === "cancelled") ? status?.log_tail : null;

  const cardRef = useRef(null);
  const logRef = useRef(null);
  // Esc dismisses only on a terminal state; while running, the only exit is Cancel.
  useDialog(cardRef, open, { onEscape: running ? null : onClose });

  // The failing rule is at the end of the log, so show the tail first.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logTail]);

  const view = RUN_VIEWS[state] || RUN_VIEWS.running;

  return (
    <div className={`run-overlay ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="run-card" role="dialog" aria-modal="true" aria-label={view.headline} tabIndex={-1} ref={cardRef}>
        <div className="glyph-wrap">
          <Spinner state={view.glyph} size={running ? "lg" : "md"} />
        </div>
        <div className="ttl">{view.headline}</div>
        <div className="sub">{view.sub({ queries, targets, threads, code })}</div>
        <div className="meta">
          <span>elapsed <span className="v">{formatElapsed(elapsed)}</span></span>
          {status?.pid && <span>pid <span className="v">{status.pid}</span></span>}
          {!running && code != null && (
            <span>exit <span className="v">{code}</span></span>
          )}
        </div>
        {logTail && (
          <div className="run-log-wrap">
            <pre className="run-log" ref={logRef} tabIndex={0} aria-label="Pipeline log, last lines">{logTail}</pre>
            {status?.log_path && <div className="run-log-path">Full log: {status.log_path}</div>}
          </div>
        )}
        <div className="ctas">
          <button
            className={running ? "btn sm" : "btn primary sm"}
            onClick={running ? onCancel : onClose}
            aria-label={running ? "Cancel run" : "Dismiss"}
          >
            {running
              ? <React.Fragment><StopIcon /> Cancel run</React.Fragment>
              : <React.Fragment><CheckIcon size={12} /> Dismiss</React.Fragment>}
          </button>
        </div>
      </div>
    </div>
  );
}

//----- layout -----//

//----- Page header, with the "optional params set" meter -----//
function Hero({ cfg }) {
  const { set, total } = window.countOptionalParams(cfg);
  return (
    <div className="hero">
      <div className="hero-body">
        <h1 className="ttl">RNA → bacterial target hybridization</h1>
        <p className="sub">Build your pipeline config, then hit run.</p>
      </div>
      <div className="hero-meter" title="Optional parameters you've set; the rest stay automatic">
        <span className="v">{set}<span className="sep">/</span>{total}</span>
        <span className="l">optional params set</span>
      </div>
    </div>
  );
}

//----- Sticky footer: readiness left, actions right, and the activity rail during a run -----//
function ActionsBar({
  cfg, onSave, onRun, onToggleYAML, theme, onTheme,
  pipelineState, elapsed, saving,
}) {
  const queriesOk = cfg.queries.length >= 1 && cfg.queries.every((q) => q.key.trim() && q.path.trim());
  const targetsOk = cfg.targets.length >= 1 && cfg.targets.every((t) => t.key.trim() && t.path && t.path.trim());
  const keys = window.sampleKeyIssues(cfg);
  const keysMatch = !keys.missing.length && !keys.extra.length && !keys.repeated.length;
  const ready = queriesOk && targetsOk && keysMatch && cfg.results_dir.trim();

  const running = pipelineState === "running";
  const canRun = ready && pipelineState === "idle" && !saving;

  let status;
  if (running) {
    status = <ActivityRail label="Pipeline running" elapsed={elapsed} />;
  } else if (saving) {
    status = <ActivityRail label="Saving config" tone="saving" />;
  } else if (ready) {
    status = (
      <div className="status">
        <span className="status-dot" />
        <span>Ready · {formatScope(cfg.queries.length, cfg.targets.length, cfg.threads)}</span>
      </div>
    );
  } else if (queriesOk && targetsOk && !keysMatch) {
    status = (
      <div className="status">
        <span className="status-dot warn" />
        <span style={{ color: "var(--danger)" }}>
          {keys.repeated.length
            ? `each sample key once · used twice: [${keys.repeated.join(", ")}]`
            : `queries/targets keys must match · Missing in queries: [${keys.missing.join(", ")}]; extra in queries: [${keys.extra.join(", ")}]`}
        </span>
      </div>
    );
  } else {
    status = (
      <div className="status">
        <span className="status-dot warn" />
        <span>Resolve required fields to run</span>
      </div>
    );
  }

  return (
    <div className="actions-bar">
      {status}
      <button
        className="btn ghost sm"
        onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
        title="Toggle theme"
        aria-label="Toggle theme"
        style={{ marginLeft: 10 }}
      >
        {theme === "dark" ? <SunIcon /> : <MoonIcon />}
      </button>
      <div className="spacer" />
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn" onClick={onToggleYAML}>
          <span className="accent-dot" />
          <CodeIcon /> config.yaml
        </button>
        <button className="btn" onClick={onSave} data-busy={saving} disabled={running}>
          {saving ? <Spinner size="sm" /> : <SaveIcon />}
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          className="btn primary"
          onClick={onRun}
          disabled={!canRun}
          data-busy={running}
        >
          {running ? <Spinner size="sm" /> : <PlayIcon />}
          {running ? "Running…" : "Run pipeline"}
        </button>
      </div>
    </div>
  );
}

//----- Slide-up YAML panel: what Save would write (api.preview_config), fetched on open since
//      the panel is modal. Without the launcher it shows JSON -----//
function YAMLDrawer({ open, onClose, cfg, onSave }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!open) return;
    const obj = window.configToObject(cfg);
    const api = window.pywebview?.api;
    if (typeof api?.preview_config !== "function") {
      setText(JSON.stringify(obj, null, 2));
      return;
    }
    let live = true;
    const show = (t) => { if (live) setText(t); };
    api.preview_config(obj)
      .then((res) => show(res?.ok ? res.text : `# preview failed · ${res?.error || "unknown error"}`))
      .catch((exc) => show(`# preview failed · ${exc?.message || exc}`));
    return () => { live = false; };
  }, [open, cfg]);
  const html = useMemo(() => window.highlightYAML(text), [text]);
  const copy = () => navigator.clipboard?.writeText(text);

  const drawerRef = useRef(null);
  useDialog(drawerRef, open, { onEscape: onClose });

  return (
    <React.Fragment>
      <div className={`yaml-backdrop ${open ? "open" : ""}`} onClick={onClose} />
      <aside
        className={`yaml-drawer ${open ? "open" : ""}`}
        aria-hidden={!open}
        role="dialog"
        aria-modal="true"
        aria-label="Generated config"
        tabIndex={-1}
        ref={drawerRef}
      >
        <div className="head">
          <div>
            <div className="ttl">Generated config</div>
            <div className="path">Config/config.yaml</div>
          </div>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="body">
          <pre className="yaml-panel" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
        <div className="foot">
          <button className="btn sm" onClick={copy}><CopyIcon /> Copy</button>
          <button className="btn primary sm" onClick={onSave}><SaveIcon /> Save to disk</button>
        </div>
      </aside>
    </React.Fragment>
  );
}

//----- Publish to window: each text/babel script runs in its own scope -----//
Object.assign(window, {
  Toggle, Subcard, SelectSubcard, NumberSubcard, PillGroup, PillToggle, SegmentedControl, DisableGroup, InlineNote, ErrorBoundary,
  PathInput, KeyedFileRow, PairListEditor,
  FolderIcon, PlusIcon, TrashIcon, CodeIcon, PlayIcon, SaveIcon, SunIcon, MoonIcon, CopyIcon,
  CheckIcon, XIcon, StopIcon,
  NullableField, useApiList, makeListEditor,
  Spinner, Toast, ActivityRail, RunOverlay,
  Hero, ActionsBar, YAMLDrawer,
  formatElapsed, formatScope, countOf,
});

//----- Field controls, a field row, and a group of rows -----//
import { useEffect, useRef, useState } from 'react';
import { DEFAULTS, changedPaths } from './schema.js';
import { get, plural, rowName, worst } from './util.js';

export const cls = (...names) => names.filter(Boolean).join(' ');

const svg = d => ({ className = 'ico' } = {}) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: d }} />
);
export const Icon = {
  x: svg('<path d="M7 7l10 10M17 7L7 17"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  chev: svg('<path d="M9 5l7 7-7 7"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  code: svg('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>'),
  save: svg('<path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  pointer: svg('<path d="M5 5l14 6-6 2-2 6z"/>'),
  hand: svg('<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>'),
};

const inRange = (f, v) => Number.isFinite(v) && (f.min == null || v >= f.min) && (f.max == null || v <= f.max)
  && ((f.step ?? 1) !== 1 || Number.isInteger(v));
const toNum = t => (String(t).trim() === '' ? NaN : Number(t));
const Unit = ({ f }) => (f.unit ? <span className="unit">{f.unit}</span> : null);

//----- The allowed values, shown while a number box holds one outside them; leaving the box restores the stored value -----//
function RangeHint({ f, id }) {
  const what = (f.step ?? 1) === 1 ? 'A whole number' : 'A number';
  const range = f.min != null && f.max != null ? ` from ${f.min} to ${f.max}` : f.min != null ? `, ${f.min} or more` : f.max != null ? `, ${f.max} or less` : '';
  return <p className="hint" id={id + '-hint'}>{what}{range}.</p>;
}

//----- A text input that shows what is typed while it has focus, so stored values never fight the cursor -----//
export function DraftInput({ value, onText, ...rest }) {
  const [draft, setDraft] = useState(null);
  return (
    <input type="text" spellCheck="false" autoComplete="off" {...rest} value={draft ?? value ?? ''}
      onFocus={e => setDraft(e.target.value)} onBlur={() => setDraft(null)}
      onChange={e => { setDraft(e.target.value); onText(e.target.value); }} />
  );
}

function NumBox({ f, id, value, off, onChange }) {
  const [draft, setDraft] = useState(null);
  const ok = draft == null || inRange(f, toNum(draft));
  return (<>
    <div className="box">
      <input type="number" id={id} min={f.min} max={f.max} step={f.step ?? 1} disabled={off}
        aria-invalid={!ok} aria-describedby={ok ? undefined : id + '-hint'} value={draft ?? String(value ?? '')}
        onFocus={e => setDraft(e.target.value)} onBlur={() => setDraft(null)}
        onChange={e => { setDraft(e.target.value); if (inRange(f, toNum(e.target.value))) onChange(toNum(e.target.value)); }} />
      <Unit f={f} />
    </div>
    {!ok && <RangeHint f={f} id={id} />}
  </>);
}

function TextBox({ f, id, value, off, onChange }) {
  const bad = value != null && !f.pattern.test(value);
  return (
    <div className="box">
      <DraftInput id={id} placeholder={f.placeholder} disabled={off} aria-invalid={bad} value={value}
        onText={t => onChange(t.trim() === '' ? null : t.trim())} />
      <Unit f={f} />
    </div>
  );
}

//----- Nullable: a dashed "the pipeline decides" box until the user sets a value -----//
function Nullable({ f, id, value, off, onChange }) {
  const parts = f.t === 'pair' ? f.parts : [null];
  const isNum = f.t !== 'nultext';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);      // the typed text, only while an input has focus
  const [invalid, setInvalid] = useState(false);
  const inputs = useRef([]), setBtn = useRef(null), wantFocus = useRef(null);   // 'input' after Set, 'set' after Clear
  const stored = value == null ? [] : String(value).split(',');
  const shown = draft ?? parts.map((_, k) => stored[k] ?? '');
  const isNull = value == null && !editing && draft == null;   // a box being typed in stays open, even while blank

  useEffect(() => {
    if (wantFocus.current !== (isNull ? 'set' : 'input')) return;
    wantFocus.current = null;
    if (isNull) return setBtn.current?.focus();
    inputs.current[0]?.focus(); inputs.current[0]?.select?.();
  });

  const onInput = (k, text, badInput) => {
    const next = shown.map((t, j) => (j === k ? text : t));
    setDraft(next);
    if (badInput) return setInvalid(true);   // "-" on its way to "-20" reads as "", but it is not a cleared box
    if (next.every(t => t.trim() === '')) { setInvalid(false); onChange(null); return; }
    if (!isNum) { setInvalid(false); onChange(next[0].trim()); return; }
    const nums = next.map(toNum), ok = nums.every(v => inRange(f, v));
    setInvalid(!ok);
    if (ok) onChange(nums.length === 1 ? nums[0] : nums.join(','));
  };
  const leave = e => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setEditing(false); setDraft(null); setInvalid(false);
  };
  const patternBad = !isNum && value != null && !f.pattern.test(value);

  return (<>
    <div className={cls('box nul', isNull && 'is-null')} onBlur={leave}>
      <button ref={setBtn} type="button" className="nul-set" disabled={off} aria-label={`Set ${f.label}. Now: ${f.nullText}`}
        onClick={() => { setEditing(true); setDraft(null); wantFocus.current = 'input'; if (f.suggest != null) onChange(f.suggest); }}>
        <span className="nul-text">{f.nullText}</span><span className="nul-cue" aria-hidden="true">Set</span>
      </button>
      <div className="nul-inputs">
        {parts.map((part, k) => [
          k > 0 && <span key={'s' + k} className="sep">,</span>,
          <input key={k} ref={n => (inputs.current[k] = n)} id={k ? undefined : id} disabled={off}
            type={isNum ? 'number' : 'text'} min={f.min} max={f.max} step={isNum ? f.step ?? 1 : undefined}
            spellCheck={isNum ? undefined : 'false'} autoComplete="off"
            aria-label={part ? `${f.label}, ${part}` : undefined} placeholder={part ?? undefined}
            aria-invalid={invalid || patternBad} aria-describedby={invalid ? id + '-hint' : undefined}
            value={shown[k]} onFocus={() => draft == null && setDraft(shown)}
            onChange={e => onInput(k, e.target.value, e.target.validity.badInput)} />,
        ])}
      </div>
      <Unit f={f} />
      <button type="button" className="nul-clear" disabled={off} aria-label={`Clear ${f.label}`} title="Clear and let the pipeline decide"
        onClick={() => { setEditing(false); setDraft(null); setInvalid(false); wantFocus.current = 'set'; onChange(null); }}>
        <Icon.x />
      </button>
    </div>
    {invalid && <RangeHint f={f} id={id} />}
  </>);
}

//----- One group of toggles: on/off pills for booleans, and the figure chips. Each item: { key, label, on, toggle } -----//
function PillGroup({ id, items, off }) {
  return (
    <div className="pills" role="group" aria-labelledby={id + '-l'}>
      {items.map(it => (
        <label key={it.key} className="pill">
          <input type="checkbox" checked={it.on} disabled={off} onChange={e => it.toggle(e.target.checked)} />
          <Icon.check className="ico tick" /><span>{it.label}</span>
        </label>
      ))}
    </div>
  );
}

function chipItems(f, value, onChange) {
  const all = f.options.map(o => o[0]);
  const chosen = value == null ? [] : value === 'all' ? all : String(value).split(',').map(x => x.trim());
  return f.options.map(([key, label]) => ({
    key, label, on: chosen.includes(key),
    toggle: on => {
      const set = new Set(chosen); on ? set.add(key) : set.delete(key);
      const list = all.filter(k => set.has(k));
      onChange(list.length === 0 ? null : list.length === all.length ? 'all' : list.join(','));
    },
  }));
}

function Rows({ f, value, off, onChange }) {
  const list = useRef(null), focusLast = useRef(false);
  const write = (i, name, mirna) => {
    const next = [...value];
    next[i] = mirna.trim() ? `${name.trim()},${mirna.trim()}` : name.trim();
    onChange(next);
  };
  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    list.current?.lastElementChild?.querySelector('input')?.focus();
  });
  return (
    <div className="rowlist">
      <div className="rows" ref={list}>
        {value.map((v, i) => {
          const [name, mirna = ''] = v.split(',');
          return (
            <div className="row-item" key={i}>
              <div className="box">
                <DraftInput placeholder={f.placeholder} aria-label={`${f.label}, row ${i + 1}`} aria-invalid={!rowName(v) && !!mirna.trim()} disabled={off} value={name}
                  onText={t => write(i, t, mirna)} />
              </div>
              <div className="box">
                <DraftInput placeholder="miRNA (optional)" aria-label={`miRNA for ${f.noun} row ${i + 1}`} disabled={off} value={mirna}
                  onText={t => write(i, name, t)} />
              </div>
              <button type="button" className="btn icon ghost" aria-label={`Remove ${f.noun} row ${i + 1}`} disabled={off}
                onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon.trash /></button>
            </div>
          );
        })}
      </div>
      {!value.length && <p className="empty">No {f.noun}s yet.</p>}
      <button type="button" className="btn small ghost" disabled={off}
        onClick={() => { focusLast.current = true; onChange([...value, '']); }}><Icon.plus />Add {f.noun}</button>
    </div>
  );
}

function Control({ f, id, cfg, off, change }) {
  const value = f.p ? get(cfg, f.p) : undefined;
  const set = v => change(f.p, v);
  switch (f.t) {
    case 'num': return <NumBox f={f} id={id} value={value} off={off} onChange={set} />;
    case 'nul': case 'pair': case 'nultext': return <Nullable f={f} id={id} value={value} off={off} onChange={set} />;
    case 'text': return <TextBox f={f} id={id} value={value} off={off} onChange={set} />;
    case 'select': return (
      <div className="box select">
        <select id={id} value={value} disabled={off} onChange={e => set(e.target.value)}>
          {f.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          {value != null && !f.options.some(([v]) => v === value) && <option value={value}>{value} (not a choice here)</option>}
        </select>
      </div>
    );
    case 'switch': return <input type="checkbox" role="switch" id={id} className="switch" checked={f.get ? f.get(cfg) : !!value} disabled={off}
      onChange={e => (f.set ? change(f.set(e.target.checked)) : set(e.target.checked))} />;
    case 'variant': return (
      <div className="variant" role="radiogroup" aria-labelledby={id + '-l'}>
        {Object.entries(f.options).map(([v, o]) => (
          <label key={v} className="opt">
            <input type="radio" name={id} value={v} checked={v === value} disabled={off} onChange={() => set(v)} />
            <span className="opt-title">{o.title}</span><span className="opt-folder mono">{o.folder}</span>
          </label>
        ))}
      </div>
    );
    case 'pills': return <PillGroup id={id} off={off} items={f.items.map(it => ({
      key: it.p || it.label, label: it.label,
      on: it.get ? it.get(cfg) : !!get(cfg, it.p),
      toggle: on => (it.set ? change(it.set(on)) : change(it.p, on)),
    }))} />;
    case 'chips': return <PillGroup id={id} off={off} items={chipItems(f, value, set)} />;
    case 'rows': return <Rows f={f} value={value} off={off} onChange={set} />;
    default: throw new Error(`unknown field type ${f.t}`);
  }
}

const LABELLED_BY = new Set(['variant', 'pills', 'chips', 'rows']);
const WIDE = new Set(['variant', 'chips', 'rows']);
const SHOWS_DEFAULT = new Set(['num', 'select', 'switch', 'text', 'variant']);

function fmtValue(f, v) {
  if (v == null) return 'none';
  if (f.t === 'select') return (f.options.find(o => o[0] === v) || [v, v])[1];
  if (f.t === 'switch') return v ? 'on' : 'off';
  if (f.t === 'variant') return f.options[v].title;
  return String(v);
}

//----- A field row: label and help on the left, the control on the right -----//
function FieldRow({ f, cfg, groupOff, mark, change }) {
  const id = 'f-' + (f.p || f.id).replace(/\W/g, '-');
  const off = groupOff || f.off?.(cfg) || '';
  const lock = f.lock?.(cfg) || '';
  const note = (off && off !== groupOff ? off : '') || f.note?.(cfg) || '';
  const changed = SHOWS_DEFAULT.has(f.t) && !lock && changedPaths(f, cfg).length > 0;
  return (
    <div className={cls('field', WIDE.has(f.t) && 'wide', off && 'is-off', mark && 'is-' + mark)} data-path={f.p || f.id}>
      <div>
        {LABELLED_BY.has(f.t)
          ? <span className="label" id={id + '-l'}>{f.label}</span>
          : <label className="label" htmlFor={id}>{f.label}</label>}
        {f.help && <p className="help">{f.help}</p>}
        {note && <p className="note">{note}</p>}
      </div>
      <div className="field-ctl">
        {lock
          ? <div className="box locked"><Icon.lock /><span>{lock}</span></div>
          : <Control f={f} id={id} cfg={cfg} off={!!off && mark !== 'error'} change={change} />}
        {changed && (
          <p className="default">Pipeline default: {fmtValue(f, get(DEFAULTS, f.p))}.{' '}
            <button type="button" className="link" aria-label={`Reset ${f.label}`} onClick={() => change(f.p, get(DEFAULTS, f.p))}>Reset</button>
          </p>
        )}
      </div>
    </div>
  );
}

//----- A group: a plain section, or a fold that remembers whether it is open while the page stays mounted -----//
export function Group({ g, cfg, marks, change }) {
  const off = g.off?.(cfg) || '';
  const n = g.fields.reduce((k, f) => k + changedPaths(f, cfg).length, 0);
  const state = off ? 'Not used in this run' : n ? `${plural(n, 'setting')} changed` : g.fold ? 'Pipeline defaults' : '';
  const level = worst(g.fields.map(f => marks.get(f.p)));
  const body = <>
    {g.desc && <p className="group-desc">{g.desc}</p>}
    {off && <p className="group-why">{off}</p>}
    {g.fields.map(f => <FieldRow key={f.p || f.id} f={f} cfg={cfg} groupOff={off} mark={marks.get(f.p)} change={change} />)}
  </>;
  if (g.fold) return (
    <details className={cls('group fold', off && 'is-off', level && 'has-' + level)}>
      <summary className="group-head"><Icon.chev className="ico chev" /><h3>{g.title}</h3><span className="group-state">{state}</span></summary>
      <div className="group-body">{body}</div>
    </details>
  );
  return (
    <section className={cls('group', !g.title && 'plain', off && 'is-off')}>
      {g.title && <div className="group-head"><h3>{g.title}</h3><span className="group-state">{state}</span></div>}
      {body}
    </section>
  );
}

//----- The YAML preview, the job window (run and prepare), and the toast -----//
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon, cls } from './fields.jsx';
import { plural } from './util.js';

//----- Opens and closes a native modal <dialog> with `open`; it grows out of, and back into, `fromId` -----//
function useModal(open, fromId) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (open && !d.open) {
      d.style.transformOrigin = '';
      d.showModal();
      const btn = fromId && document.getElementById(fromId);
      if (btn?.offsetWidth) {
        const b = btn.getBoundingClientRect(), r = d.getBoundingClientRect();
        const z = b.width / btn.offsetWidth;   // client rects are zoomed, transform-origin is not
        // The entry scale is about the centre, so the centre gives the card's unscaled corner
        const left = r.left + r.width / 2 - (d.offsetWidth * z) / 2, top = r.top + r.height / 2 - (d.offsetHeight * z) / 2;
        d.style.transformOrigin = `${(b.left + b.width / 2 - left) / z}px ${(b.top + b.height / 2 - top) / z}px`;
      }
    } else if (!open && d.open) d.close();
  }, [open]);
  return ref;
}

function colourLine(line) {
  if (/^\s*#/.test(line)) return <span className="y-com">{line}</span>;
  const m = line.match(/^(\s*-?\s*)([^:#]+:)?(\s*)([^#]*?)(\s*#.*)?$/);
  if (!m) return line;
  const [, lead, key, sp, val, com] = m;
  const kind = val === 'null' ? 'y-null' : /^-?[\d.]+$|^(true|false)$/.test(val) ? 'y-num' : 'y-str';
  return <>{lead}{key && <span className="y-key">{key}</span>}{sp}{val && <span className={kind}>{val}</span>}{com && <span className="y-com">{com}</span>}</>;
}
const colourYaml = text => text.split('\n').map((line, i) => <Fragment key={i}>{i > 0 && '\n'}{colourLine(line)}</Fragment>);

//----- The YAML preview: exactly what Save writes. No scrollbars; the hand (H) drags, the pointer (V) selects -----//
export function YamlDialog({ open, text, onClose, onSave, saveOff, toast, status }) {
  const ref = useModal(open, 'yamlBtn');
  const pane = useRef(null), drag = useRef(null);
  const [hand, setHand] = useState(true);
  useEffect(() => { if (open) pane.current.focus(); }, [open]);   // not Close: Enter right after opening must not shut it

  const edges = () => {
    const p = pane.current;
    if (!p) return;
    const x = p.scrollWidth - p.clientWidth, y = p.scrollHeight - p.clientHeight;
    p.classList.toggle('can-pan', x > 0 || y > 0);
    p.classList.toggle('more-l', p.scrollLeft > 0);
    p.classList.toggle('more-r', p.scrollLeft < x - 1);
    p.classList.toggle('more-t', p.scrollTop > 0);
    p.classList.toggle('more-b', p.scrollTop < y - 1);
  };
  useLayoutEffect(edges, [text, open, hand]);   // a new className drops the classes edges() set
  const coloured = useMemo(() => colourYaml(text), [text]);
  useEffect(() => {
    const ro = new ResizeObserver(edges);
    ro.observe(pane.current);
    return () => ro.disconnect();
  }, []);

  // pywebview's Qt window denies the async Clipboard API, so copy the selection inside the click
  const copy = () => {
    getSelection().selectAllChildren(pane.current);
    const ok = document.execCommand('copy');
    if (ok) getSelection().removeAllRanges();
    toast(ok ? 'Copied the YAML.' : 'Copy is blocked here. The text is selected, so press Ctrl+C.');
  };
  const onKeyDown = e => {
    if (/^[vh]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) setHand(e.key.toLowerCase() === 'h');
  };
  const down = e => {
    const p = pane.current;
    if (e.pointerType !== 'mouse' || e.button !== 0 || !hand || !p.classList.contains('can-pan')) return;
    drag.current = { x: e.clientX, y: e.clientY, left: p.scrollLeft, top: p.scrollTop };
    p.setPointerCapture(e.pointerId); p.classList.add('dragging');
  };
  const move = e => {
    if (!drag.current) return;
    pane.current.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    pane.current.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  };
  const up = () => { drag.current = null; pane.current.classList.remove('dragging'); };

  return (
    // Chromium 140 has closedby, so no click-outside fallback: the desktop app only runs there
    <dialog ref={ref} id="yamlCard" className="card yaml-card" closedby="any" aria-labelledby="yamlTitle" onClose={onClose} onKeyDown={onKeyDown}>
      <header className="card-head">
        <div><h2 id="yamlTitle">config.yaml</h2><p>Exactly what Save writes, comments included.</p></div>
        <button className="btn icon ghost" type="button" aria-label="Close the YAML preview" onClick={onClose}><Icon.x /></button>
      </header>
      <pre ref={pane} className={cls('yaml mono', hand && 'hand')} tabIndex={0} aria-label="config.yaml text"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onScroll={edges}>{coloured}</pre>
      <footer className="card-foot">
        <div className="tools" role="group" aria-label="Mouse mode">
          <button className="btn small icon ghost" type="button" aria-pressed={!hand} aria-keyshortcuts="V" aria-label="Select text" title="Select text (V)"
            onClick={() => setHand(false)}><Icon.pointer /></button>
          <button className="btn small icon ghost" type="button" aria-pressed={hand} aria-keyshortcuts="H" aria-label="Drag the text" title="Drag the text (H)"
            onClick={() => setHand(true)}><Icon.hand /></button>
        </div>
        <p className="card-status" role="status">{status}</p>
        <button className="btn ghost" type="button" onClick={copy}>Copy</button>
        <button className="btn" type="button" onClick={onSave} disabled={saveOff}>Save to disk</button>
      </footer>
    </dialog>
  );
}

//----- The job window: Snakemake or prepare_inputs.py. It cannot be dismissed while the job runs -----//
const TITLES = {
  run: { running: 'Running the pipeline', succeeded: 'Run finished', cancelled: 'Run cancelled' },
  prepare: { running: 'Preparing samples', cancelled: 'Preparation cancelled' },
};
export function JobDialog({ open, job, note, onCancel, onDismiss }) {
  const ref = useModal(open, null);
  const log = useRef(null);
  useLayoutEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [job?.log]);
  useEffect(() => { if (open) log.current.focus(); }, [open]);   // not Cancel: a second Enter on Run must not stop the job
  const j = job ?? { state: 'running', kind: 'run', log: '' };
  const running = j.state === 'running';
  const title = TITLES[j.kind][j.state]
    ?? (j.kind === 'run' ? `Snakemake stopped with exit code ${j.returncode}`
      : j.result?.samples?.length ? 'Samples prepared' : j.result?.rows?.length ? 'Nothing could be prepared' : 'Preparation failed');
  const good = j.state === 'succeeded' || (j.kind === 'prepare' && j.result?.samples?.length);
  const count = j.total ? (j.kind === 'run' ? `${j.done} of ${j.total} jobs done` : `${j.done} of ${plural(j.total, 'bacterium', 'bacteria')} looked up`) : '';
  return (
    // Escape is off while the job runs; after it ends, Escape dismisses like the button
    <dialog ref={ref} className={cls('card run-panel', !running && (good ? 'done' : 'failed'))} closedby={running ? 'none' : undefined}
      aria-labelledby="runTitle" onCancel={e => { e.preventDefault(); if (!running) onDismiss(); }}>
      <h2 id="runTitle">{title}</h2>
      <p className="run-cmd mono">{j.command}</p>
      <div className="ladder" role="progressbar" aria-labelledby="runTitle" aria-valuemax={j.total || undefined}
        aria-valuenow={j.total ? j.done : undefined} aria-valuetext={count || undefined}>
        <div className="ladder-fill" style={{ width: `${j.total ? (100 * j.done) / j.total : good ? 100 : 0}%` }} />
      </div>
      <p className="run-count">{count}</p>
      <pre ref={log} className="log mono" tabIndex={0} role="region" aria-label="Log">{j.log}</pre>
      {!running && note && <p className="run-path">{note}</p>}
      {!running && j.kind === 'run' && j.state !== 'succeeded' && j.log_path && <p className="run-path">Full log: <span className="mono">{j.log_path}</span></p>}
      <div className="run-actions">
        {running
          ? <button key="cancel" className="btn danger" type="button" onClick={onCancel}>{j.kind === 'run' ? 'Cancel run' : 'Cancel'}</button>
          : <button key="dismiss" className="btn primary" type="button" onClick={onDismiss} aria-describedby="runTitle" autoFocus>Dismiss</button>}
      </div>
    </dialog>
  );
}

//----- A manual popover: shown last, it sits above an open dialog in the top layer, where z-index cannot reach -----//
export function Toast({ toast }) {
  const ref = useRef(null), stop = useRef(() => {});
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!toast || toast.inDialog) return;
    const el = ref.current;
    stop.current();
    el.hidePopover(); el.showPopover();
    setMsg(toast.msg);   // after it shows, so the live region reads it out
    // Cleared on hide, so the same message again is a change the live region reads
    const hide = () => { stop.current(); el.hidePopover(); setMsg(''); };
    if (toast.sticky) {
      addEventListener('pointerdown', hide, true); addEventListener('keydown', hide, true);
      stop.current = () => { removeEventListener('pointerdown', hide, true); removeEventListener('keydown', hide, true); };
    } else {
      const t = setTimeout(hide, 3200);
      stop.current = () => clearTimeout(t);
    }
  }, [toast]);
  return <div ref={ref} popover="manual" className="toast" role="status">{msg}</div>;
}

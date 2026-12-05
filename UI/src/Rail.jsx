//----- The sidebar: the open file, the steps strung on a duplex, and the file actions -----//
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STEPS } from './schema.js';
import { Icon } from './fields.jsx';
import { THEME_KEY, worst } from './util.js';

const SAID = { ok: 'ready', warn: 'has a warning', error: 'needs a fix' };
const XS = 50, XP = 22, XL = 6;   // step strand, paired mate strand, how far an error loop swings out

//----- Each step's mark: a step with an error loops its mate strand out; the Run step sums every step -----//
function stepStatus(all) {
  return STEPS.map(st => {
    const mine = st.id === 'run' ? all : all.filter(x => x.step === st.id);
    return worst(mine.map(x => x.level)) || 'ok';
  });
}

function Duplex({ ys, status, step, visited }) {
  if (!ys) return <svg className="duplex" aria-hidden="true" />;
  const xs = status.map(s => (s === 'error' ? XL : XP));
  const reach = (ys[1] - ys[0]) * 0.45, y0 = ys[0] - reach, y1 = ys[ys.length - 1] + reach;
  let d = `M${XP} ${y0}`, px = XP, py = y0;
  [...ys.map((y, i) => [xs[i], y]), [XP, y1]].forEach(([x, y]) => {
    const m = (y - py) / 2;
    d += ` C${px} ${py + m} ${x} ${y - m} ${x} ${y}`; px = x; py = y;
  });
  return (
    <svg className="duplex" aria-hidden="true">
      <path className="bb" style={{ d: `path("M${XS} ${y0} V${y1}")` }} />
      <path className="bb" style={{ d: `path("${d}")` }} />
      {ys.map((y, i) => <path key={'p' + i} className={`pair ${status[i]}`} style={{ d: `path("M${XS - 7} ${y} H${status[i] === 'error' ? XS - 7 : XP + 6}")` }} />)}
      {ys.map((y, i) => (
        <circle key={'s' + i} className={`base step${i === step ? ' current' : visited.has(i) ? ' visited' : ''}`}
          cx={XS} cy={y} style={{ r: i === step ? '8px' : '5.5px' }} />
      ))}
      {ys.map((y, i) => <circle key={'m' + i} className={`base mate ${status[i]}`} cy={y} style={{ cx: xs[i] + 'px', r: '5px' }} />)}
      {[[XS, y0 - 6, '5′'], [XS, y1 + 13, '3′'], [XP, y0 - 6, '3′'], [XP, y1 + 13, '5′']].map(([x, y, t], k) => (
        <text key={'e' + k} className="end" x={x} y={y}>{t}</text>
      ))}
    </svg>
  );
}

//----- Theme: follows the system until toggled; a choice equal to the system's is dropped, not stored -----//
const dark = matchMedia('(prefers-color-scheme: dark)');
const storeTheme = v => {
  try { v ? localStorage.setItem(THEME_KEY, v) : localStorage.removeItem(THEME_KEY); } catch { /* storage blocked: the toggle still works for this visit */ }
};
const rendered = () => document.body.dataset.scheme || (dark.matches ? 'dark' : 'light');

function ThemeButton() {
  const [scheme, setScheme] = useState(rendered);
  useEffect(() => {
    const sync = () => setScheme(rendered());
    dark.addEventListener('change', sync);
    return () => dark.removeEventListener('change', sync);
  }, []);
  const toggle = () => {
    const target = scheme === 'dark' ? 'light' : 'dark';
    const system = dark.matches ? 'dark' : 'light';
    if (target === system) delete document.body.dataset.scheme;
    else document.body.dataset.scheme = target;
    storeTheme(target === system ? null : target);
    setScheme(target);
  };
  return (
    <button id="themeBtn" className="btn ghost" type="button" onClick={toggle}>
      <Icon.moon /><span>{scheme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
    </button>
  );
}

export function Rail({ all, step, visited, saveState, saveDirty, go, openYaml, save, saveOff }) {
  const list = useRef(null);
  const [ys, setYs] = useState(null);
  const status = stepStatus(all);
  const measure = () => {
    const btns = [...(list.current?.querySelectorAll('button') ?? [])];
    if (!btns.length || !btns[0].offsetHeight) return;
    const next = btns.map(b => b.offsetTop + b.offsetHeight / 2);
    setYs(prev => (prev && prev.every((y, i) => y === next[i]) ? prev : next));
  };
  useLayoutEffect(measure, []);   // later moves come through the ResizeObserver
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(list.current);
    return () => ro.disconnect();
  }, []);
  return (
    <nav className="side" aria-label="Setup steps">
      <div className="doc">
        <span className="doc-name mono">Config/config.yaml</span>
        <span className={'save-state' + (saveDirty ? ' is-dirty' : '')}>{saveState}</span>
      </div>
      <div className="rail-track">
        <Duplex ys={ys} status={status} step={step} visited={visited} />
        <ol className="rail-steps" ref={list}>
          {STEPS.map((st, i) => (
            <li key={st.id}>
              <button type="button" aria-label={`${st.label}, ${SAID[status[i]]}`} title={`${st.label}: ${SAID[status[i]]}`}
                aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}>
                <span className="rail-label">{st.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="side-actions">
        <button id="yamlBtn" className="btn ghost" type="button" onClick={openYaml}><Icon.code /><span>Preview YAML</span></button>
        <button id="saveBtn" className="btn ghost" type="button" onClick={save} disabled={saveOff}>
          <Icon.save /><span>Save</span><span className="kbd">Ctrl+S</span>
        </button>
        <ThemeButton />
      </div>
    </nav>
  );
}

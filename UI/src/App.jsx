//----- The window: state, load and save, the pipeline's own validation, navigation, and the jobs -----//
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULTS, STEPS, stepIndex } from './schema.js';
import { checks } from './checks.js';
import { plural, put, same } from './util.js';
import { call } from './api.js';
import { Rail } from './Rail.jsx';
import { StepPage } from './pages.jsx';
import { JobDialog, Toast, YamlDialog } from './dialogs.jsx';
import { Icon, cls } from './fields.jsx';

let nextId = 1;
const withIds = rows => rows.map(r => ({ ...r, id: nextId++ }));
//----- What the Python side reads: the config and the sample rows, without the row ids -----//
const toState = s => ({ cfg: s.cfg, samples: s.samples.map(({ key, query, target }) => ({ key, query, target })) });
const stepFromHash = () => Math.max(0, stepIndex(location.hash.slice(1)));
//----- After `ms` of quiet, start() and apply its reply, unless `deps` changed meanwhile; a null start skips -----//
const useLatest = (ms, deps, start, apply) => useEffect(() => {
  if (!start) return;
  let live = true;
  const t = setTimeout(() => start().then(r => live && apply(r)).catch(() => {}), ms);
  return () => { live = false; clearTimeout(t); };
}, deps);

function initial() {
  const step = stepFromHash();
  return {
    load: 'loading', loadError: '', changed: false, dropped: [], legacy: false, missing: false,
    cfg: structuredClone(DEFAULTS), samples: [], dirty: false, rev: 0,
    step, visited: new Set([step]),
    files: { query: [], target: [] },
    prep: { text: '', groups: [], bad: [], results: null, doneText: null },
    py: { errors: [] },
    yamlOpen: false, yamlText: '',
    jobOpen: false, job: null, jobNote: '',
  };
}

//----- A finished preparation replaces the samples, unless nothing resolved -----//
function applyPrep(s, job) {
  const rows = job.result?.rows ?? [], ready = job.result?.samples ?? [];
  const n = plural(s.samples.length, 'sample');
  const prep = { ...s.prep, results: rows.length ? rows : s.prep.results };
  if (job.state === 'cancelled') return { ...s, prep, jobNote: `Your ${n} did not change. Genomes downloaded so far stay in Data/Raw/genomes/.` };
  if (!ready.length) return { ...s, prep, jobNote: rows.length ? `No bacterium could be prepared, so your ${n} did not change.` : `Your ${n} did not change. The log above says why.` };
  return {
    ...s, prep, samples: withIds(ready), dirty: true, rev: s.rev + 1,
    jobNote: `Replaced ${n} with ${ready.length}. Save writes them to config.yaml. Details are in data-prep/prep_report.tsv.`,
  };
}

export function App() {
  const [s, setS] = useState(initial);
  const [toastMsg, setToast] = useState(null);
  const sRef = useRef(s);
  sRef.current = s;
  const sheets = useRef([]), pending = useRef(null), afterJob = useRef(null);
  // An error stays until the next toast or click. With the YAML preview open, the message shows inside it
  const toast = useCallback((msg, sticky = false) => setToast({ msg, sticky, inDialog: sRef.current.yamlOpen }), []);
  // Blank settings while the file loads would flash errors
  const all = useMemo(() => (s.load === 'loading' ? [] : checks(s)), [s.load, s.cfg, s.samples, s.prep.bad, s.prep.results, s.dropped, s.legacy, s.py]);
  // Each field's worst level, for the row marks
  const marks = useMemo(() => {
    const m = new Map();
    all.forEach(x => x.path && m.get(x.path) !== 'error' && m.set(x.path, x.level));
    return m;
  }, [all]);
  const errors = all.filter(x => x.level === 'error'), warns = all.length - errors.length;

  //----- Load config.yaml and the input folders; a failed load keeps Save and Run off -----//
  // An unchanged listing keeps its object, so the sample rows' option lists are not rebuilt
  const refreshFiles = useCallback(() => call('list_files').then(files => setS(x => (same(x.files, files) ? x : { ...x, files }))).catch(() => {}), []);
  const load = useCallback(async () => {
    const retry = sRef.current.load === 'failed';
    setS(x => ({ ...x, load: 'loading' }));
    refreshFiles();
    const status = call('job_status').catch(() => ({}));
    try {
      const r = await call('load_config');
      setS(x => ({
        ...x, load: 'ok', loadError: '', changed: false, cfg: r.cfg, samples: withIds(r.samples), dropped: r.dropped, legacy: r.legacy_query,
        missing: r.missing, dirty: r.missing, rev: x.rev + 1,
      }));
      if (r.missing) toast('Config/config.yaml does not exist yet. Save creates it.');
      else if (retry) toast('Loaded Config/config.yaml.');
      // A job outlives a page reload; a preparation that ended meanwhile still fills Samples
      const job = await status;
      if (job.state && job.state !== 'idle')
        setS(x => (job.kind === 'prepare' && job.state !== 'running' ? applyPrep({ ...x, job, jobOpen: true }, job) : { ...x, job, jobOpen: true }));
    } catch (e) {
      setS(x => ({ ...x, load: 'failed', loadError: e.message }));
    }
  }, []);
  useEffect(() => { load(); requestAnimationFrame(() => document.body.classList.add('ready')); }, []);

  //----- The pipeline's own validators, on what Save would write; they have the last word on Run -----//
  // The last reply stands until a newer one lands
  useLatest(300, [s.cfg, s.samples, s.load], s.load === 'ok' && (() => call('validate_config', toState(s))), py => setS(x => (same(x.py, py) ? x : { ...x, py })));
  useEffect(() => { call('set_dirty', s.dirty).catch(() => {}); }, [s.dirty]);

  // The pairs list is read by data-prep/pairs.py itself, so the counts match what Prepare will do
  useLatest(150, [s.prep.text], () => call('parse_pairs', s.prep.text), r => setS(x => ({ ...x, prep: { ...x.prep, groups: r.groups, bad: r.bad } })));

  //----- The preview follows every edit while it is open. It opens only with its text, so it opens at full size -----//
  const preview = () => call('preview_config', toState(sRef.current)).then(r => r.text, e => `# The preview failed: ${e.message}`);
  const openYaml = useCallback(() => preview().then(yamlText => setS(x => ({ ...x, yamlText, yamlOpen: true }))).catch(() => {}), []);
  useLatest(120, [s.cfg, s.samples], s.yamlOpen && preview, yamlText => setS(x => ({ ...x, yamlText })));

  //----- Navigation: the page, then (after it shows) the field a check points at -----//
  const go = useCallback((i, path) => {
    if (i < 0 || i >= STEPS.length) return;
    pending.current = { i, path, moved: i !== sRef.current.step };
    setS(x => ({ ...x, step: i, visited: new Set(x.visited).add(i) }));
  }, []);
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const sheet = sheets.current[p.i];
    const row = p.path && sheet?.querySelector(`[data-path="${p.path}"]`);
    if (row) {
      const fold = row.closest('details');
      if (fold) fold.open = true;
      setTimeout(() => {
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        // a set nullable field hides its Set button, so take the first control that shows
        [...row.querySelectorAll('textarea,input,select,button')].find(n => !n.disabled && n.checkVisibility())?.focus({ preventScroll: true });
      }, p.moved ? 220 : 0);
    } else if (p.moved) {
      sheet.scrollTop = 0;
      sheet.querySelector('h2')?.focus({ preventScroll: true });
    }
  });
  useEffect(() => { history.replaceState(null, '', '#' + STEPS[s.step].id); }, [s.step]);

  //----- Save and Run. A reply only clears "unsaved" if nothing changed while it was on its way -----//
  // The file no longer holds unknown keys or the old query: key, so their warnings go too
  const refused = prefix => e => { if (e.changed) setS(x => ({ ...x, changed: true })); toast(prefix + e.message, true); };
  const saved = (sent, extra = {}) => setS(x => ({ ...x, ...extra, dropped: [], legacy: false, missing: false, dirty: x.rev === sent.rev ? false : x.dirty }));
  const save = useCallback(async () => {
    const x = sRef.current;
    if (x.load !== 'ok') return toast('Save is off until config.yaml loads. Use Reload first.');
    const r = await call('save_config', toState(x)).catch(refused('Not saved: '));
    if (!r) return;
    saved(x);
    toast(x.missing ? 'Created Config/config.yaml.' : r.comments_kept ? 'Saved Config/config.yaml. Its comments are kept.' : 'Saved Config/config.yaml. Its old comments could not be placed, so they were dropped.');
  }, []);
  const run = async () => {
    const x = sRef.current;
    const r = await call('run_pipeline', toState(x)).catch(refused(''));
    if (r) saved(x, { jobOpen: true, jobNote: '', job: r.job });
  };

  //----- Poll the job while its window is open; a finished preparation fills Samples once -----//
  useEffect(() => {
    if (!s.jobOpen || s.job?.state !== 'running') return;
    const t = setInterval(async () => {
      const job = await call('job_status').catch(() => null);
      if (!job || job.state === 'idle') return;
      // Snakemake is often silent for minutes: an unchanged reply skips the render
      setS(x => (x.job?.state === 'running' && job.state !== 'running' && job.kind === 'prepare' ? applyPrep({ ...x, job }, job)
        : x.job?.state === job.state && x.job.log === job.log && x.job.done === job.done ? x : { ...x, job }));
      if (job.kind === 'prepare' && job.state !== 'running') refreshFiles();
    }, 500);
    return () => clearInterval(t);
  }, [s.jobOpen, s.job?.state]);

  //----- Every handler the pages call; stable, so memoised rows stay memoised -----//
  const actions = useMemo(() => {
    const edit = fn => setS(x => ({ ...fn(x), dirty: true, rev: x.rev + 1 }));
    const change = (p, v) => edit(x => ({
      ...x, cfg: typeof p === 'object' ? Object.entries(p).reduce((c, [k, val]) => put(c, k, val), x.cfg) : put(x.cfg, p, v),
    }));
    const setPrepText = text => setS(x => ({ ...x, prep: { ...x.prep, text } }));
    const updateSample = (id, patch) => edit(x => ({ ...x, samples: x.samples.map(r => (r.id === id ? { ...r, ...patch } : r)) }));
    return {
      go, change, setPrepText, updateSample,
      openPairs: async () => {
        const r = await call('open_pairs_file').catch(e => toast(e.message, true));
        if (r?.text != null) setPrepText(r.text);
      },
      prepare: async () => {
        const text = sRef.current.prep.text;
        const r = await call('prepare_samples', text).catch(e => toast(e.message, true));
        if (r) setS(x => ({ ...x, prep: { ...x.prep, doneText: text }, jobOpen: true, jobNote: '', job: r.job }));
      },
      removeSample: id => edit(x => ({ ...x, samples: x.samples.filter(r => r.id !== id) })),
      addSample: () => {
        edit(x => ({ ...x, samples: [...x.samples, ...withIds([{ key: '', query: '', target: '' }])] }));
        setTimeout(() => document.querySelector('#sample-rows > :last-child input')?.focus());
      },
      refreshFiles: () => refreshFiles().then(() => toast('File lists refreshed from Data/Raw/RNAs/ and Data/Raw/genomes/.')),
      browseSample: async (id, kind, current) => {
        const r = await call('pick_path', 'file', current).catch(e => toast(e.message, true));
        if (r?.path) updateSample(id, { [kind]: r.path });
      },
      browseResults: async () => {
        const r = await call('pick_path', 'folder', sRef.current.cfg.results_dir).catch(e => toast(e.message, true));
        if (r?.path) change('results_dir', r.path);
      },
    };
  }, []);

  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!sRef.current.jobOpen) save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const dismissJob = async () => {
    afterJob.current = s.job?.kind;
    await call('acknowledge_job').catch(() => {});
    setS(x => ({ ...x, jobOpen: false, job: null }));
  };
  // Runs after the dialog's own layout effect has closed it, so the page is no longer inert
  useEffect(() => {
    const kind = afterJob.current;
    if (s.jobOpen || !kind) return;
    afterJob.current = null;
    if (kind === 'prepare') document.querySelector('.results')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    document.getElementById(kind === 'prepare' ? 'nextBtn' : 'runBtn')?.focus({ preventScroll: true });
  }, [s.jobOpen]);

  //----- Footer -----//
  const last = s.step === STEPS.length - 1, loaded = s.load === 'ok';
  const skip = STEPS[s.step].id === 'prepare' && !s.prep.results;
  let status;
  if (s.load === 'loading') status = <><span className="dot warn" />Loading Config/config.yaml…</>;
  else if (!loaded) status = <><span className="dot error" />Config/config.yaml did not load. Reload it before you save or run.</>;
  else if (errors.length) {
    const x = errors[0], i = stepIndex(x.step);
    status = <><span className="dot error" />{plural(errors.length, 'problem')} to fix. {x.msg}{' '}
      <button type="button" className="link" onClick={() => go(i, x.path)}>Go to {STEPS[i].label}</button></>;
  } else status = <><span className="dot ok" />Ready to run {plural(s.samples.length, 'sample')} with {plural(s.cfg.threads, 'thread')} per job.{warns ? ` ${plural(warns, 'warning')}.` : ''}</>;

  return (
    <div className="app">
      <Rail all={all} step={s.step} visited={s.visited} go={go} save={save} saveOff={s.jobOpen}
        saveState={!loaded ? (s.load === 'loading' ? 'Loading' : 'Not loaded') : s.dirty ? 'Unsaved changes' : 'Saved'}
        saveDirty={s.dirty || s.load === 'failed'} openYaml={openYaml} />
      <div className="pane">
        {s.changed && (
          <div className="banner" role="alert">
            <p><strong>Config/config.yaml changed outside the editor.</strong> Save and Run stop, so that change is not overwritten. Reload loads it; your unsaved edits here are lost.</p>
            <button className="btn" type="button" onClick={load}>Reload</button>
          </div>
        )}
        {s.load === 'failed' && (
          <div className="banner" role="alert">
            <p><strong>Config/config.yaml could not be read.</strong> {s.loadError} Save and Run stay off, so the file is never overwritten with blank settings.</p>
            <button className="btn" type="button" onClick={load}>Reload</button>
          </div>
        )}
        <main className="stage">
          <div className="track">
            {STEPS.map((st, i) => (
              <StepPage key={st.id} st={st} i={i} step={s.step} s={s} all={all} marks={marks} actions={actions}
                sheetRef={n => (sheets.current[i] = n)} />
            ))}
          </div>
        </main>
        <footer className="bottom">
          <p className="status">{status}</p>
          {s.step > 0 && (
            <button id="backBtn" className="btn" type="button" onClick={() => go(s.step - 1)}>
              <Icon.back /><span className="btn-label">{STEPS[s.step - 1].label}</span>
            </button>
          )}
          {!last && (
            <button id="nextBtn" className={cls('btn', !skip && 'primary')} type="button" onClick={() => go(s.step + 1)}>
              <span className="btn-label">{skip ? 'Skip' : 'Continue'} to {STEPS[s.step + 1].label}</span><Icon.chev />
            </button>
          )}
          {last && (
            <button id="runBtn" className="btn primary" type="button" disabled={errors.length > 0 || !loaded || s.jobOpen} onClick={run}>
              Run pipeline
            </button>
          )}
        </footer>
      </div>
      <YamlDialog open={s.yamlOpen} text={s.yamlText} toast={toast} onSave={save} saveOff={s.jobOpen}
        status={toastMsg?.inDialog ? toastMsg.msg : ''}
        onClose={() => { setS(x => ({ ...x, yamlOpen: false })); setToast(m => (m?.inDialog ? null : m)); }} />
      <JobDialog open={s.jobOpen} job={s.job} note={s.jobNote} onCancel={() => call('cancel_job').catch(() => {})} onDismiss={dismissJob} />
      <Toast toast={toastMsg} />
    </div>
  );
}

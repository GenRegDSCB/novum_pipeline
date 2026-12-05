//----- The step pages: a frame shared by all, the settings pages, and the four custom bodies -----//
import { memo, useMemo } from 'react';
import { CDS, DEFAULTS, GENOME_SAID, PAIR_EXAMPLE, RNA_SAID, STEPS, changedPaths, consensusPick, stepIndex, variantFolders } from './schema.js';
import { base, dupKeys, get, plural, saved } from './util.js';
import { DraftInput, Group, Icon, cls } from './fields.jsx';

//----- One step: sticky header, its checks, its body. A hidden page skips re-rendering until it is shown -----//
export const StepPage = memo(function StepPage({ st, i, step, s, all, marks, actions, sheetRef }) {
  const mine = st.id === 'run' ? [] : all.filter(x => x.step === st.id);
  const errors = mine.filter(x => x.level === 'error').length, warns = mine.length - errors;
  const Body = BODIES[st.render];
  return (
    <section className={cls('slide', i !== step && 'is-side', i < step && 'is-before', i > step && 'is-after')}
      aria-label={st.title} inert={i !== step}>
      <div className="sheet" ref={sheetRef}>
        <header className="sheet-head">
          <div><h2 tabIndex={-1}>{st.title}</h2><p className="lede">{st.lede}</p></div>
          <div className="sheet-state">
            {errors > 0 && <span className="chip error">{plural(errors, 'problem')}</span>}
            {warns > 0 && <span className="chip warn">{plural(warns, 'warning')}</span>}
          </div>
        </header>
        {mine.length > 0 && (
          <ul className="checks">
            {mine.map((x, k) => (
              <li key={k} className={`check ${x.level}`}>
                {x.path ? <button type="button" onClick={() => actions.go(i, x.path)}>{x.msg}</button> : <span>{x.msg}</span>}
              </li>
            ))}
          </ul>
        )}
        {Body
          ? <Body s={s} all={all} marks={marks} actions={actions} />
          : st.groups.map((g, k) => <Group key={k} g={g} cfg={s.cfg} marks={marks} change={actions.change} />)}
      </div>
    </section>
  );
}, (a, b) => a.step === b.step && a.i !== a.step);

//----- Prepare samples: the pairs list, an example under it, then what each bacterium got -----//
function PreparePage({ s, actions }) {
  const { prep } = s;
  const nMirnas = prep.groups.reduce((k, [, m]) => k + m.length, 0);
  const rows = prep.results;
  const ready = rows ? rows.filter(r => r.sample).length : 0;
  return (
    <div>
      <div className="toolbar">
        <button type="button" className="btn small" onClick={actions.openPairs}><Icon.folder />Open pairs file…</button>
        <span className="count">{prep.groups.length ? `${plural(prep.groups.length, 'bacterium', 'bacteria')}, ${plural(nMirnas, 'miRNA')}` : ''}</span>
      </div>
      <div data-path="prep-list">
        <div className="box area">
          <textarea className="mono" rows={12} spellCheck="false" aria-label="Pairs, one bacterium and one miRNA per line"
            aria-describedby="prep-example" placeholder="Paste or type the pairs here." value={prep.text}
            onChange={e => actions.setPrepText(e.target.value)} />
        </div>
        <p className="help">One pair per line. For example:</p>
        <pre className="example mono" id="prep-example">{PAIR_EXAMPLE}</pre>
      </div>
      <div className="prep-actions">
        <button type="button" className="btn primary" disabled={!prep.groups.length || s.jobOpen} onClick={actions.prepare}>
          <Icon.download />Prepare samples
        </button>
        <p className="help">{prep.groups.length
          ? `Replaces the ${plural(s.samples.length, 'sample')} in Samples. Genomes already in Data/Raw/genomes/ are not downloaded again. It rewrites Data/Raw/RNAs/<bacterium>.fa for each bacterium it finds, even if you do not save the result.`
          : 'Add at least one pair to prepare.'}</p>
      </div>
      {rows && (
        <section className="group results">
          <div className="group-head">
            <h3>Results of the last preparation</h3>
            <span className="group-state">{plural(ready, 'sample')} ready{rows.length > ready ? `, ${plural(rows.length - ready, 'bacterium', 'bacteria')} skipped` : ''}</span>
          </div>
          {prep.text !== prep.doneText && <p className="group-why">The list changed after this preparation. Prepare again to use the new list.</p>}
          <div className="table-scroll">
            <table>
              <thead><tr><th>Sample</th><th>Genome</th><th>miRNAs</th></tr></thead>
              <tbody>{rows.map(r => <ResultRow key={r.key} r={r} />)}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

// Memoised: typing in the pairs list does not re-draw the results
const ResultRow = memo(function ResultRow({ r }) {
  const missing = r.mirnas.filter(m => m.status === 'not_found');
  const via = r.mirnas.filter(m => m.status === 'resolved_via_fallback');
  const warn = !r.sample || RNA_SAID[r.rna_status] || missing.length;
  return (
    <tr className={r.sample ? '' : 'is-skipped'}>
      <td>
        <span className="res-key"><span className={`dot ${warn ? 'warn' : 'ok'}`} />{r.key}</span>
        {!r.sample && <span className="res-sub">Skipped: {r.genome_path ? 'no miRNA found' : 'genome not found'}</span>}
      </td>
      <td>
        {r.genome_path
          ? <><span>{r.accession} {r.assembly}</span>{RNA_SAID[r.rna_status] && <span className="res-sub">{RNA_SAID[r.rna_status]}</span>}</>
          : <span>{GENOME_SAID[r.gstatus] ?? r.gstatus}</span>}
      </td>
      <td>
        <span>{r.mirnas.length - missing.length} of {r.mirnas.length} found</span>
        {missing.map(m => <span key={'m' + m.raw} className="res-sub">{m.raw} not found</span>)}
        {via.map(m => <span key={'v' + m.raw} className="res-sub">{m.raw} read as {m.resolved}</span>)}
      </td>
    </tr>
  );
});

//----- Samples: one row per key, the two files picked from the input folders or browsed -----//
const SampleRow = memo(function SampleRow({ row, i, opts, bad, canDelete, actions }) {
  const pick = (kind, label) => {
    const v = row[kind];
    return (
      <div className="filepick">
        <div className="box select">
          <select id={`s-${kind}-${i}`} aria-label={`${label} file for ${row.key || 'new sample'}`} aria-invalid={!v} value={v} title={v}
            onChange={e => actions.updateSample(row.id, { [kind]: e.target.value })}>
            <option value="">Choose a file</option>
            {opts[kind].list}
            {v && !opts[kind].has.has(v) && <option value={v}>{base(v)} (not in the folder)</option>}
          </select>
        </div>
        <button type="button" className="btn icon ghost" aria-label={`Browse for the ${label} file for ${row.key || 'new sample'}`} title="Browse for a file elsewhere"
          onClick={() => actions.browseSample(row.id, kind, v)}><Icon.folder /></button>
      </div>
    );
  };
  return (
    <div className="sample-row" data-path={`sample-${i}`}>
      <div className="box">
        <DraftInput id={`s-key-${i}`} aria-label={`Sample key, row ${i + 1}`} aria-invalid={bad} placeholder="sample_key" value={row.key}
          onText={t => actions.updateSample(row.id, { key: t.trim() })} />
      </div>
      {pick('query', 'miRNA')}
      {pick('target', 'Genome')}
      <button type="button" className="btn icon ghost" aria-label={`Remove sample ${row.key || i + 1}`} disabled={!canDelete}
        onClick={() => actions.removeSample(row.id)}><Icon.trash /></button>
    </div>
  );
});

function SamplesPage({ s, actions }) {
  // Built once per folder listing, so typing a key re-draws one row only
  const opts = useMemo(() => Object.fromEntries(['query', 'target'].map(kind => [kind, {
    has: new Set(s.files[kind]),
    list: s.files[kind].map(p => <option key={p} value={p}>{base(p).replace(CDS, '')}</option>),
  }])), [s.files]);
  const dups = dupKeys(s.samples);
  return (
    <div>
      <div className="toolbar">
        <button type="button" className="btn small" onClick={actions.addSample}><Icon.plus />Add sample</button>
        <button type="button" className="btn small ghost" onClick={actions.refreshFiles}><Icon.refresh />Refresh file lists</button>
        <span className="count">{plural(s.samples.length, 'sample')}</span>
      </div>
      <div className="sample-table">
        <div className="sample-row sample-head" aria-hidden="true">
          <span>Sample key</span><span>miRNA file</span><span>Genome CDS file</span><span />
        </div>
        <div className="sample-rows" id="sample-rows">
          {s.samples.map((row, i) => (
            <SampleRow key={row.id} row={row} i={i} opts={opts} bad={!row.key || dups.has(row.key)}
              canDelete={s.samples.length > 1} actions={actions} />
          ))}
        </div>
      </div>
      <p className="help foot">The pipeline joins each miRNA file to its genome by the sample key. Lists show Data/Raw/RNAs/ and Data/Raw/genomes/; the folder button picks a file anywhere else.</p>
    </div>
  );
}

//----- Output: the results folder, and the tree each sample writes -----//
function OutputPage({ s, marks, actions }) {
  const c = s.cfg, pick = consensusPick(c);
  const mark = marks.get('results_dir');
  const first = s.samples.find(r => r.key)?.key || 'sample', more = s.samples.length - 1;
  const leaves = [
    ...variantFolders(c.rnacalibrate.calibration_variant, 'calibration').map(d => [d, 'rnahybrid_enhanced.txt', 'RNAhybrid']),
    ...variantFolders(c.intarna.accessibility_variant, 'accessibility').map(d => [d, 'intarna_enhanced.txt', 'IntaRNA']),
    ['consensus/', 'consensus_enhanced.txt', `Compares ${pick.rnahybrid} with ${pick.intarna}`],
  ];
  if (c.plots.type != null) leaves.push(['', `plots_${String(c.plots.type).replace(/,/g, '-')}.pdf`, 'Figures']);
  return (
    <div>
      <div className={cls('field wide', mark && 'is-' + mark)} data-path="results_dir">
        <div>
          <label className="label" htmlFor="f-results_dir">Results folder</label>
          <p className="help">One folder per run. Running a second set of samples into the same folder mixes their results.</p>
        </div>
        <div className="field-ctl dir">
          <div className="box">
            <DraftInput id="f-results_dir" aria-invalid={mark === 'error'} value={c.results_dir} onText={t => actions.change('results_dir', t)} />
          </div>
          <button type="button" className="btn" onClick={actions.browseResults}><Icon.folder />Browse…</button>
        </div>
      </div>
      <section className="group">
        <div className="group-head"><h3>What each sample writes</h3></div>
        <div className="tree mono">
          <div className="tree-root">{c.results_dir || '(no folder chosen)'}</div>
          <div className="tree-sample">
            <span>{first}/</span>
            {more > 0 && <span className="tree-more">and {plural(more, 'more sample')} laid out the same way</span>}
          </div>
          <ul>
            {leaves.map(([d, file, what]) => (
              <li key={d + file} className={d === 'consensus/' ? 'is-consensus' : ''}>
                <span>{d && <span className="tree-dir">{d}</span>}{file}</span><span className="tree-what">{what}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

//----- Review: verdict, a plain summary, and every setting that differs from the pipeline default -----//
function ReviewPage({ s, all, actions }) {
  const c = s.cfg, pick = consensusPick(c);
  const errors = all.filter(x => x.level === 'error'), warns = all.filter(x => x.level === 'warn');
  const listed = [...errors, ...warns].sort((a, b) => stepIndex(a.step) - stepIndex(b.step));   // stable: errors stay first within a step

  const calWord = { on: 'calibrated', off: 'uncalibrated', both: 'calibrated and uncalibrated' }[c.rnacalibrate.calibration_variant];
  const accWord = { on: 'with accessibility', off: 'without accessibility', both: 'with and without accessibility' }[c.intarna.accessibility_variant];
  const cut = v => (v == null ? 'no energy cutoff' : `a ${v} kcal/mol cutoff`);
  const plotsWord = c.plots.type == null ? 'No figures are drawn.' : c.plots.type === 'all' ? 'Every figure is drawn.'
    : `${plural(String(c.plots.type).split(',').length, 'figure')} ${String(c.plots.type).includes(',') ? 'are' : 'is'} drawn.`;

  const rows = [];
  STEPS.forEach(st => (st.groups || []).forEach(g => g.fields.forEach(f => changedPaths(f, c).forEach(p => {
    const v = saved(get(c, p)), d = get(DEFAULTS, p);
    const label = f.items ? (f.items.find(it => it.p === p)?.label || f.label) : f.label;
    rows.push(
      <tr key={p}>
        <td><span>{st.label}</span> <span>{label}</span></td>
        <td className="mono">{Array.isArray(v) ? v.join('; ') || '[]' : String(v)}</td>
        <td className="mono muted">{Array.isArray(d) ? '[]' : String(d)}</td>
      </tr>,
    );
  }))));
  const optional = STEPS.flatMap(st => (st.groups || []).flatMap(g => g.fields.filter(f =>
    ['nul', 'pair', 'nultext'].includes(f.t) && !g.off?.(c) && !f.off?.(c))));
  const setCount = optional.filter(f => get(c, f.p) != null).length;

  return (
    <div className="review">
      <section className={`verdict ${errors.length ? 'error' : 'ok'}`}>
        <h3>{errors.length ? `Fix ${plural(errors.length, 'problem')} before running` : 'Ready to run'}</h3>
        <p>{errors.length ? 'The pipeline would stop on these, so Run stays off.'
          : `Run saves config.yaml, then starts Snakemake on all cores.${warns.length ? ` ${plural(warns.length, 'warning')} below will not stop it.` : ''}`}</p>
        {listed.length > 0 && (
          <ul className="issues">
            {listed.map((x, k) => {
              const first = !k || listed[k - 1].step !== x.step, at = stepIndex(x.step);
              const path = listed.find(y => y.step === x.step && y.path)?.path;
              return (
                <li key={k} className={cls('issue', x.level, !first && 'same-step')}>
                  <span>{x.msg}</span>
                  {first && x.step !== 'run' && <button type="button" className="link" onClick={() => actions.go(at, path)}>Go to {STEPS[at].label}</button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="summary">
        <h3>What this run does</h3>
        <ol>
          <li>Scores {plural(s.samples.length, 'sample')}, each a miRNA file against one genome.</li>
          <li>RNAhybrid runs {calWord}, with {cut(c.rnahybrid.max_hybrid_energy)}.</li>
          <li>IntaRNA runs {accWord}, model {c.intarna.model}, with {cut(c.intarna.max_hybrid_energy)}.</li>
          <li>Consensus compares {pick.rnahybrid} with {pick.intarna}. {plotsWord}</li>
          <li>Results go to <span className="mono">{c.results_dir || '(no folder)'}</span>.</li>
        </ol>
      </section>
      <section className="diff">
        <div className="diff-head">
          <h3>Changed from pipeline defaults</h3>
          <span className="meter">{setCount} of {optional.length} optional settings in use</span>
        </div>
        {rows.length
          ? <table><thead><tr><th>Setting</th><th>This run</th><th>Pipeline default</th></tr></thead><tbody>{rows}</tbody></table>
          : <p className="help">Nothing. This run uses the pipeline defaults throughout.</p>}
      </section>
    </div>
  );
}

const BODIES = { prepare: PreparePage, samples: SamplesPage, output: OutputPage, review: ReviewPage };

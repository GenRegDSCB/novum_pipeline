//----- Checks: errors block Run, warnings mirror the pipeline's own messages in plain words -----//
import { ANCHORS, RANGES, ENERGY_OFFSET } from './schema.js';
import { dupKeys, plural, rowName } from './util.js';

// FIT_CEILING_NT and MIN_FITTED_ANCHORS in Workflow/Scripts/_rnacalibrate_config.py
const FIT_CEILING_NT = 1500, MIN_FITTED_ANCHORS = 3;

//----- s: { load, cfg, samples, prep: { bad, results }, dropped, legacy, py: { errors } } -----//
export function checks(s) {
  // Blank settings say nothing about a file that did not load
  if (s.load === 'failed') return [{ level: 'error', step: 'run', msg: 'Config/config.yaml did not load. Reload it before you save or run.' }];
  const c = s.cfg, out = [];
  const add = (level, step, msg, path) => out.push({ level, step, msg, path });

  const bad = s.prep.bad;
  if (bad.length) add('warn', 'prepare', `${bad.length === 1 ? 'Line' : 'Lines'} ${bad.join(', ')} not read: each line needs a bacterium and a miRNA.`, 'prep-list');
  const rows = s.prep.results;
  if (rows) {
    const lostTaxa = rows.filter(r => !r.genome_path).length;
    const lost = rows.flatMap(r => r.mirnas.filter(m => m.status === 'not_found')).length;
    if (lostTaxa) add('warn', 'prepare', `${plural(lostTaxa, 'bacterium', 'bacteria')} not found.`);
    if (lost) add('warn', 'prepare', `${plural(lost, 'miRNA')} not found.`);
  }

  if (s.legacy) add('warn', 'samples', 'config.yaml used the old single query: key. Each sample now lists that file, and Save writes them as queries:.');
  if (!s.samples.length) add('error', 'samples', 'Add at least one sample.');
  s.samples.forEach((r, i) => {
    const name = r.key || `Row ${i + 1}`;
    if (!r.key) add('error', 'samples', `Row ${i + 1} needs a sample key.`, `sample-${i}`);
    if (!r.query) add('error', 'samples', `${name} needs a miRNA file.`, `sample-${i}`);
    if (!r.target) add('error', 'samples', `${name} needs a genome file.`, `sample-${i}`);
  });
  dupKeys(s.samples).forEach(k => add('error', 'samples', `The key ${k} is used by more than one sample. Each key must be unique.`));

  const seed = c.seed == null ? null : String(c.seed).split(',').map(Number);
  const width = seed ? seed[1] - seed[0] + 1 : 0;
  if (seed && seed[0] > seed[1]) add('error', 'shared', 'The seed must start before it ends.', 'seed');
  else if (seed && (width < 2 || width > 20)) add('error', 'shared', `The seed ${c.seed} spans ${plural(width, 'base')}. IntaRNA needs 2 to 20.`, 'seed');

  const cal = c.rnacalibrate, laPath = 'rnacalibrate.length_anchors';
  const anchors = cal.length_anchors != null && ANCHORS.test(cal.length_anchors) ? cal.length_anchors.split(',').map(Number) : null;
  if (cal.length_anchors != null && !anchors) add('error', 'calibration', 'Length classes must be whole numbers separated by commas.', laPath);
  else if (anchors && anchors.some((a, k) => a <= 0 || (k && a <= anchors[k - 1])))
    add('error', 'calibration', 'Length classes must rise from left to right, with no repeats and no 0.', laPath);
  else if (anchors) {
    if (cal.calibration_variant !== 'off' && !cal.randomize_targets)
      add('error', 'calibration', 'Length classes need Draw random targets on. Without random targets, every class gets the same fit.', laPath);
    if (anchors.filter(a => a <= FIT_CEILING_NT).length < MIN_FITTED_ANCHORS)
      add('error', 'calibration', `At least ${MIN_FITTED_ANCHORS} length classes must be ${FIT_CEILING_NT} nt or shorter. Longer classes are never fitted.`, laPath);
    if (cal.calibration_variant !== 'off' && cal.rng_seed == null)
      add('warn', 'calibration', 'With no random seed, two runs of this config can calibrate the length classes differently. Set Random seed to make runs repeatable.', 'rnacalibrate.rng_seed');
  }

  const r = c.rnahybrid.max_hybrid_energy, ia = c.intarna, iE = ia.max_hybrid_energy, gap = Math.abs(iE - (r + ENERGY_OFFSET));
  if (r == null && c.rnahybrid.pvalue_threshold == null && c.max_suboptimal_hits == null)
    add('warn', 'rnahybrid', 'With no energy cutoff, no p-value cutoff and no hit limit, RNAhybrid keeps only its best hit for each pair.', 'rnahybrid.max_hybrid_energy');
  if ((r == null) !== (iE == null))
    add('warn', 'intarna', `Only ${r == null ? 'IntaRNA' : 'RNAhybrid'} has an energy cutoff. Consensus then compares a filtered tool with an unfiltered one.`, 'intarna.max_hybrid_energy');
  else if (r != null && gap > 1)
    add('warn', 'intarna', `The two energy cutoffs are ${gap.toFixed(2)} kcal/mol apart after the measured +5.10 offset. Consensus leans toward the looser tool.`, 'intarna.max_hybrid_energy');

  const accOn = ia.accessibility_variant !== 'off';
  if (accOn && c.max_suboptimal_hits == null)
    add('warn', 'shared', 'With accessibility on and no hit limit, IntaRNA can write up to 1000 hits per pair. Set Hits per pair in Shared settings.', 'max_suboptimal_hits');
  const floors = ['min_target_unpaired_probability', 'min_query_unpaired_probability'].filter(k => ia[k] != null);
  if (floors.length && ia.output.min_unpaired_probability != null)
    add('warn', 'intarna', 'The every-position openness floor and the per-side floors both apply. A site must clear both.', 'intarna.output.min_unpaired_probability');
  if (floors.length && !accOn)
    add('warn', 'intarna', 'Openness floors do nothing while accessibility is off.', 'intarna.' + floors[0]);

  const helixSet = Object.entries(ia.helix).filter(([, v]) => v !== null && v !== false).map(([k]) => k);
  if (ia.model !== 'B' && helixSet.length)
    add('warn', 'intarna', `Helix settings are set, but the model is ${ia.model}. IntaRNA ignores them unless the model is B.`, 'intarna.helix.' + helixSet[0]);
  const maxBp = ia.helix.max_bp ?? 10;
  if (ia.model === 'B' && seed && width > maxBp)
    add('error', 'intarna', `The seed needs ${width} base pairs, but the longest helix is ${maxBp}. Raise Longest helix or shorten the seed.`, 'intarna.helix.max_bp');

  const acc = ia.accessibility;
  [['window', 'query_window'], ['window', 'target_window'], ['max_bp_span', 'query_max_bp_span'], ['max_bp_span', 'target_max_bp_span']]
    .forEach(([shared, side]) => {
      if (acc[shared] != null && acc[side] != null && acc[shared] !== acc[side])
        add('error', 'intarna', `The shared ${shared === 'window' ? 'window' : 'pair span'} (${acc[shared]}) differs from the ${side.startsWith('query') ? 'miRNA' : 'gene'} side (${acc[side]}). IntaRNA stops on this. Set only one.`, 'intarna.accessibility.' + side);
    });
  if (ia.seed.target_range != null && !RANGES.test(ia.seed.target_range))
    add('error', 'intarna', 'Gene range must be from-to ranges, such as 1-200,350-400.', 'intarna.seed.target_range');

  ['locus', 'gene', 'protein'].forEach(k => {
    if (c.plots[k].some(v => !rowName(v) && v.includes(',')))
      add('warn', 'plots', `A ${k} row has a miRNA but no ${k}. Save drops that row.`, 'plots.' + k);
  });
  if (c.plots.type === 'calibration_delta' && c.rnacalibrate.calibration_variant !== 'both')
    add('error', 'plots', 'Calibration shift needs both calibration choices. Alone, it stops the plot step.', 'plots.type');
  if (!String(c.results_dir ?? '').trim()) add('error', 'output', 'Choose a results folder.', 'results_dir');

  // The pipeline's own validators have the last word; their message shows only where ours missed it
  for (const e of s.py.errors)
    if (!out.some(x => x.level === 'error' && x.step === e.step)) add('error', e.step, `Snakemake would stop with: ${e.msg}`);
  if (s.dropped.length)
    add('warn', 'run', `config.yaml has ${plural(s.dropped.length, 'key')} this editor does not know: ${s.dropped.join(', ')}. Save removes ${s.dropped.length === 1 ? 'it' : 'them'}.`);
  return out;
}

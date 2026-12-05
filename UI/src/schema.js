//----- The steps and their fields. Every key in defaults.json has a field here (tests/js/schema.test.js) -----//
import DEFAULTS from './defaults.json' with { type: 'json' };
import { get, same, saved } from './util.js';

export { DEFAULTS };
export const ENERGY_OFFSET = 5.10;
export const CDS = '_cds_rna_from_genomic.fna';
export const ANCHORS = /^\s*\d+(\s*,\s*\d+)*\s*$/, RANGES = /^\s*\d+-\d+(\s*,\s*\d+-\d+)*\s*$/;

const PLOT_TYPES = [
  ['pvalue_distribution', 'p-value distribution'], ['position_pvalue', 'Position against p-value'],
  ['position_energy', 'Position against energy'], ['volcano', 'Volcano'], ['pvalue_ecdf', 'p-value ECDF'],
  ['calibration_delta', 'Calibration shift'], ['per_mirna', 'Per miRNA'], ['position_density', 'Position density'],
  ['seed_class', 'Seed class'],
];

export const PAIR_EXAMPLE = [
  'Veillonella_parvula\thsa-miR-200b-3p   # a tab between bacterium and miRNA',
  'Fusobacterium nucleatum:hsa-let-7a-5p     # or a colon',
  'Fusobacterium nucleatum hsa-miR-21-5p     # or spaces',
  'GCF_000153625.3 hsa-mir-515-5p            # an assembly number gets that exact genome',
].join('\n');
export const GENOME_SAID = {
  no_assembly: 'Not found on NCBI', bad_accession: 'Assembly number not found on NCBI',
  download_failed: 'Found, but the download failed', lookup_error: 'NCBI did not answer',
};
export const RNA_SAID = { missing: 'Genes only: NCBI has no RNA file for it', error: 'Genes only: the RNA download failed' };

//----- Which folder each arm writes, and which one consensus compares (the w_* one when it runs) -----//
export function variantFolders(v, stem) {
  return v === 'on' ? [`w_${stem}/`] : v === 'off' ? [`wo_${stem}/`] : [`w_${stem}/`, `wo_${stem}/`];
}
export function consensusPick(cfg) {
  return {
    rnahybrid: variantFolders(cfg.rnacalibrate.calibration_variant, 'calibration')[0],
    intarna: variantFolders(cfg.intarna.accessibility_variant, 'accessibility')[0],
  };
}

//----- Predicates the schema reads; each returns a reason string when a field is greyed -----//
const calOff = c => c.rnacalibrate.calibration_variant === 'off' && 'Calibration is off, so RNAcalibrate does not run.';
const noRandom = c => !c.rnacalibrate.randomize_targets && 'Only used when random targets are drawn.';
const accOff = c => c.intarna.accessibility_variant === 'off' && 'Only used with accessibility.';
const wholeSide = side => c => {
  const a = c.intarna.accessibility;
  return a[side + '_window'] === 0 && a[side + '_max_bp_span'] === 0 && `The whole ${side === 'query' ? 'miRNA' : 'gene'} is folded.`;
};
const wholeItem = side => ({
  label: side === 'query' ? 'Fold the whole miRNA' : 'Fold the whole gene',
  get: c => wholeSide(side)(c) !== false,
  set: on => ({ [`intarna.accessibility.${side}_window`]: on ? 0 : null, [`intarna.accessibility.${side}_max_bp_span`]: on ? 0 : null }),
});
const prob = { min: 0, max: 1, step: 'any' };
const energy = { step: 'any', unit: 'kcal/mol' };

//----- Field types: num, nul, pair, text, nultext, select, switch, variant, pills, chips, rows. get/set: a control over other keys -----//
export const STEPS = [
  {
    id: 'prepare', label: 'Prepare samples', title: 'Prepare samples', render: 'prepare',
    lede: 'Optional. Downloads each bacterium’s genome and its miRNA sequences, then fills Samples. Skip this step to choose the files yourself.',
  },
  {
    id: 'samples', label: 'Samples', title: 'Samples', render: 'samples',
    lede: 'Pair each miRNA file with the bacterial genome it is scored against.',
  },
  {
    id: 'shared', label: 'Shared', title: 'Shared settings',
    lede: 'Both prediction tools read these values.',
    groups: [{ fields: [
      { p: 'threads', t: 'num', label: 'Threads per job', min: 1, help: 'Each tool job uses this many threads. The run as a whole uses every core.' },
      { p: 'max_suboptimal_hits', t: 'nul', label: 'Hits per pair', min: 1, suggest: 1, nullText: 'Every hit under each cutoff',
        help: 'The most hits kept for each miRNA and gene, in both tools.' },
      { p: 'seed', t: 'pair', label: 'Seed', parts: ['start', 'end'], min: 1, suggest: '2,7', unit: 'nt', nullText: 'No seed',
        help: 'miRNA positions that must pair without a gap, in both tools.' },
    ] }],
  },
  {
    id: 'calibration', label: 'RNAcalibrate', title: 'RNAcalibrate',
    lede: 'Fits the background that turns RNAhybrid energies into p-values.',
    groups: [
      { fields: [
        { p: 'rnacalibrate.calibration_variant', t: 'variant', label: 'Calibration',
          help: 'RNAhybrid runs once for each choice, into its own folder.',
          options: { on: { title: 'Calibrated', folder: 'w_calibration/' }, off: { title: 'Uncalibrated', folder: 'wo_calibration/' }, both: { title: 'Both', folder: 'both folders' } },
          note: c => `Consensus reads ${consensusPick(c).rnahybrid}.` },
      ] },
      { title: 'Background fit', off: calOff, fields: [
        { p: 'rnacalibrate.randomize_targets', t: 'switch', label: 'Draw random targets',
          help: 'Builds the background from random sequences. Off makes your real genes their own background.' },
        { p: 'rnacalibrate.k', t: 'num', label: 'Sample size', min: 1, off: noRandom, help: 'Random targets drawn for each miRNA.' },
        { p: 'rnacalibrate.rng_seed', t: 'nul', label: 'Random seed', min: 0, suggest: 1, nullText: 'Not pinned, reruns differ', off: noRandom,
          help: 'Pins the draw, so a rerun gives the same p-values.' },
        { p: 'rnacalibrate.length_anchors', t: 'text', label: 'Length classes', unit: 'nt', pattern: ANCHORS,
          placeholder: '76,150,300,600,900,1500,3000',
          help: 'Each gene joins the nearest length, and each class gets its own fit. Blank fits one background per file.' },
      ] },
    ],
  },
  {
    id: 'rnahybrid', label: 'RNAhybrid', title: 'RNAhybrid',
    lede: 'Finds the lowest-energy duplex between each miRNA and each gene.',
    groups: [{ fields: [
      { p: 'rnahybrid.species', t: 'select', label: 'Species model',
        options: [['3utr_human', 'Human 3′ UTR'], ['3utr_fly', 'Fly 3′ UTR'], ['3utr_worm', 'Worm 3′ UTR']],
        help: 'The built-in background, used where calibration does not supply one.',
        lock: c => (c.rnacalibrate.calibration_variant === 'on' && 'Replaced by calibration')
          || (c.rnahybrid.distribution != null && 'Replaced by Background parameters'),
        note: c => c.rnacalibrate.calibration_variant === 'both' && 'Used by the uncalibrated run only.' },
      { p: 'rnahybrid.max_hybrid_energy', t: 'nul', label: 'Energy cutoff', max: 0, suggest: -18, nullText: 'No cutoff', ...energy,
        help: 'Keeps duplexes at or below this energy.' },
      { p: 'rnahybrid.pvalue_threshold', t: 'nul', label: 'p-value cutoff', min: 0, step: 'any', suggest: 0.01, nullText: 'No cutoff',
        help: 'Keeps duplexes at or below this p-value.' },
      { p: 'rnahybrid.max_internal_loop', t: 'nul', label: 'Longest internal loop', min: 0, unit: 'nt', nullText: 'Tool default' },
      { p: 'rnahybrid.max_bulge_loop', t: 'nul', label: 'Longest bulge', min: 0, unit: 'nt', nullText: 'Tool default' },
      { p: 'rnacalibrate.max_target_length', t: 'num', label: 'Longest gene', min: 1, unit: 'nt',
        help: 'RNAhybrid cannot score a longer gene, and the run stops on one. Calibration uses the same limit.' },
      { p: 'rnahybrid.distribution', t: 'pair', label: 'Background parameters', parts: ['xi', 'theta'], min: 0, step: 'any', nullText: 'From the species model',
        help: 'Sets the extreme-value fit by hand instead.',
        lock: c => c.rnacalibrate.calibration_variant === 'on' && 'Fitted per miRNA by calibration',
        note: c => c.rnacalibrate.calibration_variant === 'both' && 'Used by the uncalibrated run only.' },
    ] }],
  },
  {
    id: 'intarna', label: 'IntaRNA', title: 'IntaRNA',
    lede: 'Scores the same pairs again, this time weighing how open each site is.',
    groups: [
      { fields: [
        { p: 'intarna.accessibility_variant', t: 'variant', label: 'Accessibility',
          help: 'IntaRNA runs once for each choice, into its own folder.',
          options: { on: { title: 'With accessibility', folder: 'w_accessibility/' }, off: { title: 'Without', folder: 'wo_accessibility/' }, both: { title: 'Both', folder: 'both folders' } },
          note: c => `Consensus reads ${consensusPick(c).intarna}.` },
        { p: 'intarna.model', t: 'select', label: 'Interaction model',
          options: [['X', 'Seed extension (X)'], ['S', 'Single site (S)'], ['B', 'Helix blocks (B)'], ['P', 'Ensemble (P)']],
          note: c => c.seed == null && c.intarna.model === 'X' && 'With no seed, IntaRNA runs this as Single site (S).' },
        { p: 'intarna.prediction_mode', t: 'select', label: 'Prediction mode',
          options: [['H', 'Heuristic (H)'], ['M', 'Exact (M)'], ['S', 'Seed only (S)']] },
        { p: 'intarna.energy_set', t: 'select', label: 'Energy parameters',
          options: [['Turner99', 'Turner 1999'], ['Turner04', 'Turner 2004'], ['Andronescu07', 'Andronescu 2007']] },
        { p: 'intarna.max_hybrid_energy', t: 'nul', label: 'Energy cutoff', max: 0, suggest: -12.9, nullText: 'No cutoff', ...energy,
          help: 'Gates the duplex energy alone, before any accessibility cost.',
          note: c => {
            const r = c.rnahybrid.max_hybrid_energy;
            return r != null && `RNAhybrid’s ${r} reads as ${(r + ENERGY_OFFSET).toFixed(1)} on this scale.`;
          } },
        { p: 'intarna.min_target_unpaired_probability', t: 'nul', label: 'Openness floor, gene side', ...prob, nullText: 'No floor',
          help: 'Drops sites whose gene side is mostly paired. This changes which site stands for a pair.' },
        { p: 'intarna.min_query_unpaired_probability', t: 'nul', label: 'Openness floor, miRNA side', ...prob, nullText: 'No floor' },
        { p: 'intarna.accessibility_search_depth', t: 'nul', label: 'Candidates ranked', min: 1, nullText: 'Auto (20)',
          off: c => accOff(c) || (c.max_suboptimal_hits == null && 'No hit limit is set, so every hit is reported anyway.'),
          help: 'Hits ranked per pair before the energy cutoff.' },
        { p: 'intarna.max_interaction_length', t: 'nul', label: 'Longest interaction', min: 0, unit: 'nt', nullText: 'Auto (0)',
          help: '0 lets IntaRNA choose from the sequence length.' },
        { p: 'intarna.max_loop_size', t: 'nul', label: 'Longest loop', min: 0, max: 30, unit: 'nt', nullText: 'Auto (10)',
          help: 'Unpaired bases allowed between two pairs, on each side.' },
      ] },
      { title: 'Accessibility windows', fold: true, off: c => accOff(c) && 'Accessibility is off, so these settings are not used.',
        desc: 'How much sequence IntaRNA folds to judge whether a site is open.', fields: [
        { p: 'intarna.accessibility.window', t: 'nul', label: 'Window, both sides', min: 0, unit: 'nt', nullText: 'Auto (150)', help: '0 folds the whole sequence.' },
        { p: 'intarna.accessibility.max_bp_span', t: 'nul', label: 'Pair span, both sides', min: 0, unit: 'nt', nullText: 'Auto (100)', help: '0 uses the window.' },
        { id: 'acc-query', t: 'pills', label: 'miRNA side', items: [wholeItem('query')] },
        { p: 'intarna.accessibility.query_window', t: 'nul', label: 'miRNA window', min: 0, unit: 'nt', nullText: 'Shared window', off: wholeSide('query') },
        { p: 'intarna.accessibility.query_max_bp_span', t: 'nul', label: 'miRNA pair span', min: 0, unit: 'nt', nullText: 'Shared span', off: wholeSide('query') },
        { id: 'acc-target', t: 'pills', label: 'Gene side', items: [wholeItem('target')] },
        { p: 'intarna.accessibility.target_window', t: 'nul', label: 'Gene window', min: 0, unit: 'nt', nullText: 'Shared window', off: wholeSide('target') },
        { p: 'intarna.accessibility.target_max_bp_span', t: 'nul', label: 'Gene pair span', min: 0, unit: 'nt', nullText: 'Shared span', off: wholeSide('target') },
        { id: 'acc-rules', t: 'pills', label: 'Folding rules', items: [
          { p: 'intarna.accessibility.forbid_lonely_pairs', label: 'No lonely pairs' },
          { p: 'intarna.accessibility.forbid_gu_at_ends', label: 'No G:U at helix ends' }] },
      ] },
      { title: 'Seed rules', fold: true, off: c => c.seed == null && 'No seed is set. Set one in Shared settings to use these.',
        desc: 'Extra rules for the seed set in Shared settings.', fields: [
        { p: 'intarna.seed.max_unpaired_bases', t: 'nul', label: 'Unpaired bases in the seed', min: 0, max: 20, nullText: 'Auto (0)' },
        { p: 'intarna.seed.target_range', t: 'nultext', label: 'Gene range', nullText: 'Anywhere on the gene', suggest: '1-200',
          pattern: RANGES, help: 'Where the seed may sit on the gene, as from-to ranges: 1-200,350-400.' },
        { p: 'intarna.seed.max_energy', t: 'nul', label: 'Seed energy limit', min: -999, max: 999, nullText: 'Tool default', ...energy },
        { p: 'intarna.seed.max_hybrid_energy', t: 'nul', label: 'Seed duplex energy limit', min: -999, max: 999, nullText: 'Tool default', ...energy },
        { p: 'intarna.seed.min_unpaired_probability', t: 'nul', label: 'Seed openness floor', ...prob, nullText: 'No floor' },
        { id: 'seed-rules', t: 'pills', label: 'Pairing rules', items: [
          { p: 'intarna.seed.forbid_gu', label: 'No G:U pairs' },
          { p: 'intarna.seed.forbid_gu_at_ends', label: 'No G:U at seed ends' },
          { p: 'intarna.seed.report_best_only', label: 'Report the best seed only' }] },
      ] },
      { title: 'Helix blocks', fold: true,
        off: c => c.intarna.model !== 'B' && `The model is ${c.intarna.model}. Choose Helix blocks (B) to use these. Values you set here are kept.`,
        desc: 'Model B builds each interaction from short stacked helices.', fields: [
        { p: 'intarna.helix.min_bp', t: 'nul', label: 'Shortest helix', min: 2, max: 4, unit: 'bp', nullText: 'Tool default (2)' },
        { p: 'intarna.helix.max_bp', t: 'nul', label: 'Longest helix', min: 2, max: 20, unit: 'bp', nullText: 'Tool default (10)',
          help: 'Must be at least as wide as the seed.' },
        { p: 'intarna.helix.max_internal_loop', t: 'nul', label: 'Internal loop in a helix', min: 0, max: 2, unit: 'nt', nullText: 'Tool default (0)' },
        { p: 'intarna.helix.max_energy', t: 'nul', label: 'Helix energy limit', min: -999, max: 999, nullText: 'Tool default (0)', ...energy },
        { p: 'intarna.helix.min_unpaired_probability', t: 'nul', label: 'Helix openness floor', ...prob, nullText: 'No floor', off: accOff },
        { id: 'helix-rules', t: 'pills', label: 'Energy rule', items: [{ p: 'intarna.helix.full_energy', label: 'Count the full energy' }] },
      ] },
      { title: 'Output filters', fold: true, desc: 'Filters IntaRNA applies before it writes hits.', fields: [
        { p: 'intarna.output.max_delta_energy', t: 'nul', label: 'Energy window above the best hit', min: 0, max: 100, nullText: 'No limit', ...energy },
        { p: 'intarna.output.overlap', t: 'select', label: 'Overlap between hits',
          options: [['N', 'Not allowed'], ['T', 'On the gene only'], ['Q', 'On the miRNA only'], ['B', 'On both']] },
        { p: 'intarna.output.min_unpaired_probability', t: 'nul', label: 'Openness floor, every position', ...prob, nullText: 'No floor',
          help: 'Every paired position must reach it, on both sides. Stricter than the per-side floors.' },
        { id: 'out-rules', t: 'pills', label: 'Pairing rules', items: [
          { p: 'intarna.output.forbid_lonely_pairs', label: 'No lonely pairs' },
          { p: 'intarna.output.forbid_gu_at_ends', label: 'No G:U at helix ends' }] },
      ] },
    ],
  },
  {
    id: 'plots', label: 'Plots', title: 'Plots',
    lede: 'Optional PDF figures for each sample, drawn from the RNAhybrid results.',
    groups: [
      { fields: [{ id: 'plots-on', t: 'switch', label: 'Draw plots', help: 'Turning this on selects every figure.',
        get: c => c.plots.type != null, set: on => ({ 'plots.type': on ? 'all' : null }) }] },
      { title: 'Figures', off: c => c.plots.type == null && 'Plots are off. Values you set here are kept.', fields: [
        { p: 'plots.type', t: 'chips', label: 'Figures to draw', options: PLOT_TYPES },
        { p: 'plots.pvalue_threshold', t: 'nul', label: 'p-value cutoff', ...prob, suggest: 0.01, nullText: 'No cutoff',
          help: 'Three figures show only hits at or below it. The position density figure splits hits by it.' },
        { p: 'plots.per_mirna_top_n', t: 'num', label: 'miRNAs in the per-miRNA figure', min: 1 },
        { p: 'plots.basesize', t: 'num', label: 'Base font size', min: 1, unit: 'pt' },
      ] },
      { title: 'Known targets to highlight', off: c => c.plots.type == null && 'Plots are off.',
        desc: 'Each entry is highlighted for every miRNA. Add a miRNA to highlight that pair only.', fields: [
        { p: 'plots.locus', t: 'rows', label: 'Locus tags', noun: 'locus tag', placeholder: 'Locus tag' },
        { p: 'plots.gene', t: 'rows', label: 'Genes', noun: 'gene', placeholder: 'Gene name' },
        { p: 'plots.protein', t: 'rows', label: 'Proteins', noun: 'protein', placeholder: 'Protein name' },
      ] },
    ],
  },
  {
    id: 'output', label: 'Output', title: 'Output', render: 'output',
    lede: 'Where each sample writes its results.',
  },
  {
    id: 'run', label: 'Run', title: 'Review and run', render: 'review',
    lede: 'Check what this run will do, then start it.',
  },
];
export const stepIndex = id => STEPS.findIndex(s => s.id === id);

//----- Config paths a field writes, and those that differ from the pipeline default -----//
export const pathsOf = f => (f.p ? [f.p] : f.items ? f.items.filter(it => it.p).map(it => it.p) : []);
export const changedPaths = (f, cfg) => pathsOf(f).filter(p => !same(saved(get(cfg, p)), get(DEFAULTS, p)));


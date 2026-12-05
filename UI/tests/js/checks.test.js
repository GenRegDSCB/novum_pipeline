import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checks } from '../../src/checks.js';
import { DEFAULTS } from '../../src/schema.js';
import { put } from '../../src/util.js';

const SAMPLES = [{ key: 'a', query: 'q.fa', target: 't.fna' }];
const run = (edits = {}, extra = {}) => {
  const cfg = Object.entries(edits).reduce((c, [p, v]) => put(c, p, v), structuredClone(DEFAULTS));
  return checks({ cfg, samples: SAMPLES, prep: { bad: [], results: null }, dropped: [], legacy: false, py: { errors: [] }, ...extra });
};
const msgs = (out, level) => out.filter(x => x.level === level).map(x => x.msg);

test('put copies only the objects on the path', () => {
  const a = { x: { y: 1 }, z: { w: 2 } }, b = put(a, 'x.y', 3);
  assert.equal(b.x.y, 3); assert.equal(a.x.y, 1); assert.equal(b.z, a.z);
});

test('the shipped settings pass', () => {
  const out = run({
    threads: 8, max_suboptimal_hits: 1, 'rnacalibrate.randomize_targets': true, 'rnacalibrate.rng_seed': 1,
    'rnacalibrate.length_anchors': '76,150,300,600,900,1500,3000', 'rnahybrid.max_hybrid_energy': -18,
    'intarna.max_hybrid_energy': -12.9, 'intarna.accessibility_variant': 'on', 'intarna.model': 'S',
    results_dir: 'Data/Results/x/',
  });
  assert.deepEqual(msgs(out, 'error'), []);
});

test('length classes follow validate_rnacalibrate_config', () => {
  const on = { 'rnacalibrate.randomize_targets': true };
  assert.equal(msgs(run({ ...on, 'rnacalibrate.length_anchors': '300,150,600' }), 'error').length, 1);
  assert.equal(msgs(run({ ...on, 'rnacalibrate.length_anchors': '1500,3000' }), 'error').length, 1);
  assert.equal(msgs(run({ 'rnacalibrate.length_anchors': '76,150,300' }), 'error').length, 1);   // random targets off
  assert.equal(msgs(run({ 'rnacalibrate.length_anchors': '76,150,300', 'rnacalibrate.calibration_variant': 'off' }), 'error').length, 0);
  assert.equal(msgs(run({ ...on, 'rnacalibrate.length_anchors': '76,150,300' }), 'error').length, 0);
});

test('a reversed seed says so, and a one-base seed is singular', () => {
  assert.deepEqual(msgs(run({ seed: '7,2' }), 'error'), ['The seed must start before it ends.']);
  assert.match(msgs(run({ seed: '7,7' }), 'error')[0], /spans 1 base\./);
});

test('the best-hit warning ignores a set p-value cutoff', () => {
  const warn = 'With no energy cutoff, no p-value cutoff and no hit limit, RNAhybrid keeps only its best hit for each pair.';
  assert.ok(msgs(run(), 'warn').includes(warn));
  assert.ok(!msgs(run({ 'rnahybrid.pvalue_threshold': 0.01 }), 'warn').includes(warn));
});

test('a pipeline error shows only where our own checks found none', () => {
  const py = { errors: [{ step: 'calibration', msg: 'x' }, { step: 'intarna', msg: 'y' }] };
  const out = run({ 'rnacalibrate.length_anchors': '300,150' }, { py });
  assert.equal(out.filter(x => x.step === 'calibration' && x.level === 'error').length, 1);
  assert.ok(msgs(out, 'error').includes('Snakemake would stop with: y'));
  // An edit does not hide the last reply's errors; only the next reply replaces them
  assert.ok(msgs(run({}, { py, rev: 7 }), 'error').includes('Snakemake would stop with: y'));
});

test('duplicate and missing keys block Run', () => {
  const out = run({}, { samples: [SAMPLES[0], SAMPLES[0], { key: '', query: '', target: '' }] });
  const errs = msgs(out, 'error');
  assert.ok(errs.some(m => m.includes('used by more than one sample')));
  assert.ok(errs.includes('Row 3 needs a sample key.'));
});

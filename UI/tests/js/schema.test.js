import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, STEPS, consensusPick, pathsOf } from '../../src/schema.js';

const leaves = (o, pre = '') => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, pre + k + '.') : [pre + k]);
const CUSTOM_PAGE = ['results_dir'];   // the Output page draws its own control
const NO_CONTROL = ['intarna.output.columns'];   // carried through load and save as it is
const fieldPaths = STEPS.flatMap(st => (st.groups || []).flatMap(g => g.fields.flatMap(f =>
  f.items?.some(it => it.set) ? [] : pathsOf(f))));

// A key with no field would be invisible; Save still writes it, but nobody could change it
test('every config key has a field, except the ones carried as loaded', () => {
  const missing = leaves(DEFAULTS).filter(p => !fieldPaths.includes(p) && !NO_CONTROL.includes(p) && !CUSTOM_PAGE.includes(p));
  assert.deepEqual(missing, []);
});

test('every field writes a key the defaults know', () => {
  const known = new Set(leaves(DEFAULTS));
  assert.deepEqual(fieldPaths.filter(p => !known.has(p)), []);
});

// Mirrors the Snakefile's _preferred_variant
test('consensus reads the w_ folder whenever that variant runs', () => {
  for (const cal of ['on', 'off', 'both']) for (const acc of ['on', 'off', 'both']) {
    const cfg = { rnacalibrate: { calibration_variant: cal }, intarna: { accessibility_variant: acc } };
    assert.deepEqual(consensusPick(cfg), {
      rnahybrid: cal === 'off' ? 'wo_calibration/' : 'w_calibration/',
      intarna: acc === 'off' ? 'wo_accessibility/' : 'w_accessibility/',
    });
  }
});

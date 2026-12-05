//----- Small helpers shared by the checks and the components -----//
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const get = (o, p) => p.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
export const base = p => p.split('/').pop();
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

//----- A copy of `o` with `p` set to `val`; only the objects on the path are new -----//
export function put(o, p, val) {
  const [k, ...rest] = p.split('.');
  return { ...o, [k]: rest.length ? put(o[k] ?? {}, rest.join('.'), val) : val };
}

//----- Save refuses samples that share a key, so the table, the checks and Save all ask this -----//
export function dupKeys(samples) {
  const keys = samples.map(r => r.key);
  return new Set(keys.filter((k, i) => k && keys.indexOf(k) !== i));
}

// A plot row is "name" or "name,miRNA". The lists keep rows with no name while they are edited; Save drops them
export const rowName = v => v.split(',')[0].trim();
export const saved = v => (Array.isArray(v) ? v.filter(rowName) : v);

export const worst = levels => (levels.includes('error') ? 'error' : levels.includes('warn') ? 'warn' : '');

export const THEME_KEY = 'novum-theme';

//----- Builds src/ into dist/: one script, one stylesheet, the font, and the page. --check exits 1 if dist/ is stale -----//
import * as esbuild from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';

const options = {
  entryPoints: { app: 'src/main.jsx' },
  outdir: 'dist',
  bundle: true,
  format: 'iife',                 // a classic script: the Qt test driver opens dist/ from file://, where modules do not load
  target: 'chrome140',            // Qt WebEngine 6.140
  jsx: 'automatic',
  minify: true,
  legalComments: 'linked',
  loader: { '.woff2': 'file' },
  assetNames: '[name]',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
};
const COPIES = [['src/index.html', 'dist/index.html'],
  ['node_modules/@fontsource-variable/recursive/LICENSE', 'dist/recursive-LICENSE.txt']];   // the OFL travels with the font
if (process.argv.includes('--check')) {
  const { outputFiles } = await esbuild.build({ ...options, write: false, logLevel: 'silent' });
  const differs = (data, path) => !existsSync(path) || !readFileSync(path).equals(data);
  if (outputFiles.some(f => differs(f.contents, f.path)) || COPIES.some(([from, to]) => differs(readFileSync(from), to))) {
    console.error('dist/ does not match src/. Run: npm run build');
    process.exit(1);
  }
} else {
  mkdirSync('dist', { recursive: true });
  COPIES.forEach(([from, to]) => copyFileSync(from, to));
  if (process.argv.includes('--watch')) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);
}

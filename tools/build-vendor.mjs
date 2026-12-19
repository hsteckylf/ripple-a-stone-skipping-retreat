// Builds vendor/three.js: a minified, tree-shaken Three.js containing only the
// classes the game uses (found by scanning js/ for "THREE.<Name>").
// Run after using a new Three.js class:  npm run vendor
import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const names = new Set();
for (const f of readdirSync('js')) {
  if (!f.endsWith('.js')) continue;
  for (const m of readFileSync(`js/${f}`, 'utf8').matchAll(/THREE\.([A-Za-z0-9_]+)/g)) names.add(m[1]);
}
const list = [...names].sort();
mkdirSync('vendor', { recursive: true });
writeFileSync('tools/.three-entry.js', `export { ${list.join(', ')} } from 'three';\n`);
await build({
  entryPoints: ['tools/.three-entry.js'], bundle: true, minify: true, format: 'esm',
  outfile: 'vendor/three.js', target: ['es2020', 'safari15'], legalComments: 'none',
  banner: { js: '/* three.js r187 (subset) | MIT License | https://threejs.org */' },
});
copyFileSync('node_modules/three/LICENSE', 'vendor/THREE-LICENSE.txt');
console.log(`vendor/three.js built with ${list.length} exports: ${list.join(', ')}`);

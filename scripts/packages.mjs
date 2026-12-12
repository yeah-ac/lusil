import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const dir = 'dist/packages';
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const json = path => JSON.parse(readFileSync(path));
const { version } = json('starter/admin/package.json');
const { dependencies, engines } = json('starter/package.json');
function make(id, description, fields, sources = {}) {
  const out = join(dir, id);
  mkdirSync(out);
  const pkg = {
    name: id === 'create-lusil' ? id : '@lusil/' + id, version, type: 'module', engines, license: 'MIT',
    repository: 'github:yeah-ac/lusil', homepage: 'https://lusil.yeah.ac/docs/',
    publishConfig: { access: 'public' }, description, ...fields,
  };
  writeFileSync(join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  cpSync('LICENSE', join(out, 'LICENSE'));
  writeFileSync(join(out, 'README.md'), '# ' + pkg.name + '\n\n' + description + '\n\n[Documentation](https://lusil.yeah.ac/docs/)\n');
  for (const [name, source] of Object.entries(sources)) cpSync(source, join(out, name), { recursive: true });
  return out;
}
const deps = Object.fromEntries(['sharp','exifr','piexifjs','get-rgba-palette'].map(key => [key, dependencies[key]]));
make('core', 'Image processing, palettes and metadata for Lusil.', { exports: './images.mjs', dependencies: deps },
  { 'images.mjs': 'starter/admin/lib/images.mjs', 'privacy.mjs': 'starter/admin/lib/privacy.mjs', 'files.mjs': 'starter/admin/lib/files.mjs' });
make('themes', 'Lusil gallery themes and fonts.', { exports: { '.': './themes.mjs', './*.css': './*.css', './fonts/*': './fonts/*' } },
  { 'themes.mjs': 'starter/src/utils/site-themes.mjs', 'themes.css': 'starter/src/styles/themes.css', 'fonts.css': 'starter/src/styles/fonts.css', fonts: 'starter/public/fonts' });
const astro = make('astro', 'Run Lusil Studio alongside Astro during development.', {
  exports: './index.mjs', dependencies: { '@lusil/studio': version }, peerDependencies: { astro: '^7.0.0' },
});
writeFileSync(join(astro, 'index.mjs'), "export { default } from '@lusil/studio/astro';\n");
const cli = make('create-lusil', 'Create a photography site with npm create lusil@latest.', {
  bin: { 'create-lusil': 'index.mjs' },
}, { 'index.mjs': 'scripts/create-lusil.mjs' });
// Package only tracked template blobs. Keep dotfiles and both lockfiles intact.
const names = execFileSync('git', ['ls-files', '-z', '--', 'starter'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const template = {};
for (const name of names) {
  const rel = name.slice('starter/'.length);
  if (/^(src\/data\/|public\/(original|photography|small)\/|\.lusil\/|\.env|dist\/)|(^|\/)node_modules\//.test(rel)) throw new Error('Unexpected starter file ' + rel);
  template[rel] = execFileSync('git', ['show', ':' + name], { maxBuffer: 8e6 }).toString('base64');
}
if (!template['package-lock.json'] || !template['admin/package-lock.json']) throw new Error('Incomplete starter');
writeFileSync(join(cli, 'template.json'), JSON.stringify(template));
for (const path of ['starter/admin', dir+'/core', dir+'/themes', dir+'/astro', cli]) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', './' + path, '--ignore-scripts', '--pack-destination', dir, '--cache', 'dist/pack-cache', '--loglevel=error'], { stdio: 'inherit' });
}

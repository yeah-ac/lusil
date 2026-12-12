import { template } from './template.mjs';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const dir = 'dist/packages';
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const json = path => JSON.parse(readFileSync(path));
const { version } = json('packages/studio/package.json');
const { engines } = json('starter/package.json');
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
const cli = make('create-lusil', 'Create a photography site with npm create lusil@latest.', {
  bin: { 'create-lusil': 'index.mjs' },
}, { 'index.mjs': 'scripts/create-lusil.mjs' });
const files = Object.fromEntries(Object.entries(template()).map(([path, data]) => [path, data.toString('base64')]));
writeFileSync(join(cli, 'template.json'), JSON.stringify(files));
for (const path of ['packages/studio', cli]) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', './' + path, '--ignore-scripts', '--pack-destination', dir, '--cache', 'dist/pack-cache', '--loglevel=error'], { stdio: 'inherit' });
}

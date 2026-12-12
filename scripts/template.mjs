import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(path));
export function template() {
  const pkg = read('starter/package.json');
  pkg.dependencies['@lusil/studio'] = read('packages/studio/package.json').version;
  delete pkg.devDependencies;
  for (const key of ['test', 'check', 'demo']) delete pkg.scripts[key];
  const files = { 'package.json': Buffer.from(JSON.stringify(pkg, null, 2) + '\n') };
  const paths = ['.gitignore', '.node-version', 'LICENSE', 'README.md', 'astro.config.mjs',
    'lusil.config.mjs', 'site.config.mjs', 'tsconfig.json', 'tools/setup.mjs',
    'public/favicon.svg', 'public/fonts', 'public/_headers', 'src/env.d.ts', 'src/layouts', 'src/components',
    'src/pages', 'src/styles', 'src/utils', 'src/scripts'];
  const names = execFileSync('git', ['ls-files', '-z', '--', ...paths.map(p => 'starter/' + p)], { encoding: 'utf8' });
  for (const name of names.split('\0').filter(Boolean)) files[name.slice(8)] = readFileSync(name);
  return files;
}

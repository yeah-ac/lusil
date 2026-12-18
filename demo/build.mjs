import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const demo = fileURLToPath(new URL('.', import.meta.url));
const studio = join(demo, '../packages/studio');

export function addPlayground(root, photos) {
  // A clean Worker build installs only the starter. Resolve UI packages
  // in the disposable project without installing Studio's server dependencies.
  let deps = join(studio, 'node_modules');
  const required = JSON.parse(readFileSync(join(demo, 'package.json'))).dependencies;
  if (!Object.entries(required).every(([name, version]) => {
    const file = join(deps, name, 'package.json');
    return existsSync(file) && JSON.parse(readFileSync(file)).version === version;
  })) {
    const cwd = join(root, 'ui');
    for (const file of ['package.json', 'package-lock.json']) cpSync(join(demo, file), join(cwd, file));
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd });
    deps = join(cwd, 'node_modules');
  }
  for (const name of Object.keys(required)) {
    cpSync(join(deps, name), join(root, 'node_modules', name), { recursive: true });
  }
  const ui = join(root, 'src/play');
  mkdirSync(ui);
  for (const file of ['app.css', 'js/lib.js', 'js/inspector.js', 'js/tag-input.js']) {
    cpSync(join(studio, 'public', file), join(ui, file.replace('js/', '')));
  }
  for (const file of ['destinations.mjs', 'editor.js', 'people.js', 'atlas.js', 'search.js', 'scores.json', 'editor.css', 'location.js', 'downloads.js']) {
    cpSync(join(demo, 'play', file), join(ui, file));
  }
  for (const page of ['play', 'preview']) {
    cpSync(join(demo, 'play', page + '.astro'), join(root, 'src/pages', page + '.astro'));
  }
  writeFileSync(join(ui, 'samples.json'), JSON.stringify(photos));
}

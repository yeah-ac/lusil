import { verifyStudio } from './verify-studio.mjs';
import { template } from './template.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'lusil-verify-'));
const files = readdirSync('dist/packages').filter(name => name.endsWith('.tgz'));
assert.equal(files.length, 2);
try {
  for (const file of files) {
    const target = join(work, file.replace(/-\d+\.\d+\.\d+.*\.tgz$/, ''));
    mkdirSync(target);
    execFileSync('tar', ['-xzf', resolve('dist/packages', file), '-C', target]);
    const pkg = JSON.parse(readFileSync(join(target,'package/package.json')));
    assert.equal(pkg.license, 'MIT');
    assert.ok(existsSync(join(target, 'package/LICENSE')));
    for (const bin of Object.values(pkg.bin || {})) assert.ok(existsSync(join(target, 'package', bin)));
  }
  const cli = join(work, 'create-lusil/package/index.mjs');
  const output = join(work, 'my pictures');
  execFileSync(process.execPath, [cli, output]);
  assert.throws(() => execFileSync(process.execPath, [cli, output], { stdio: 'pipe' }), /empty directory/);
  await verifyStudio(join(work, 'lusil-studio/package/astro.mjs'), output);
  assert.doesNotMatch(readFileSync('starter/dist-demo/index.html', 'utf8'), /Open Studio|open-studio/);
  const names = Object.entries(template());
  for (const [rel, data] of names) assert.deepEqual(readFileSync(join(output, rel)), data, rel);
  const pkg = JSON.parse(readFileSync(join(output, 'package.json')));
  assert.equal(pkg.dependencies['@lusil/studio'], JSON.parse(readFileSync(join(work,'lusil-studio/package/package.json'))).version);
  for (const rel of ['admin','docs','.github','.git','src/data','public/original','public/small','public/photography','node_modules','.lusil','.env']) assert.ok(!existsSync(join(output, rel)),rel);
  const index = JSON.parse(readFileSync('starter/dist-demo/search-index.json'));
  assert.equal(index.length, 6);
  assert.ok(index.every(photo => photo.thumb.startsWith('https://images.unsplash.com/')));
  for (const file of ['index.html','docs/index.html','docs/guide.js', 'screenshots.js','style.css','favicon.svg','sitemap.xml','404.html','robots.txt','_headers']) assert.ok(existsSync('dist/site/' + file));
  const homepage = readFileSync('dist/site/index.html', 'utf8');
  assert.match(homepage, /src="\/studio\/library\.webp"/);
  const guide = readFileSync('dist/site/docs/index.html', 'utf8');
  for (const [, id] of guide.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(guide.includes(`id="${id}"`), id);
  }
  for (const [, path] of (homepage + guide).matchAll(/<img [^>]*src="([^"]+)"/g)) {
    assert.ok(statSync(join('dist/site', path)).size > 0, path);
  }
  console.log('Verified two package archives, the product site, demo and ' + names.length + ' clean starter files.');
} finally {
  rmSync(work, { recursive: true, force: true });
}

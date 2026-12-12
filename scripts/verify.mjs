import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'lusil-verify-'));
const files = readdirSync('dist/packages').filter(name => name.endsWith('.tgz'));
assert.equal(files.length, 5);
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
  const names = execFileSync('git', ['ls-files', '-z', '--', 'starter'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const name of names) {
    const rel = name.slice(8);
    assert.deepEqual(readFileSync(join(output, rel)), readFileSync(name), rel);
    if (process.platform !== 'win32') assert.equal(statSync(join(output, rel)).mode & 0o111, statSync(name).mode & 0o111, rel);
  }
  for (const rel of ['.git','src/data','public/original','public/small','public/photography','node_modules','.lusil','.env']) assert.ok(!existsSync(join(output, rel)),rel);
  const index = JSON.parse(readFileSync('starter/dist-demo/search-index.json'));
  assert.equal(index.length, 6);
  assert.ok(index.every(photo => photo.thumb.startsWith('https://images.unsplash.com/')));
  for (const file of ['index.html','docs/index.html','style.css','favicon.svg','sitemap.xml','404.html','robots.txt','_headers']) assert.ok(existsSync('dist/site/' + file));
  console.log('Verified five package archives, the product site, demo and ' + names.length + ' clean starter files.');
} finally {
  rmSync(work, { recursive: true, force: true });
}

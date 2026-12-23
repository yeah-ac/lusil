import { destinations, chapters, resolveBookmark } from '../demo/play/destinations.mjs';
import { verifyStudio } from './verify-studio.mjs';
import { template } from './template.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
/** Browser tests and their tools stay in this repository. */
function noTests(paths, pkg) {
  for (const path of paths) assert.doesNotMatch(path, /playwright|(?:^|[/\\])tests?(?:[/\\]|$)|\.(?:spec|test)\.[cm]?js$/i);
  assert.doesNotMatch(JSON.stringify([pkg.scripts, pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies]), /playwright|test:browser/i);
}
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
    noTests(readdirSync(target, { recursive: true }), pkg);
  }
  const cli = join(work, 'create-lusil/package/index.mjs');
  const output = join(work, 'my pictures');
  execFileSync(process.execPath, [cli, output]);
  assert.throws(() => execFileSync(process.execPath, [cli, output], { stdio: 'pipe' }), /empty directory/);
  await verifyStudio(join(work, 'lusil-studio/package/astro.mjs'), output);
  assert.doesNotMatch(readFileSync('starter/dist-demo/index.html', 'utf8'), /Open Studio|open-studio/);
  const names = Object.entries(template());
  noTests(names.map(([rel]) => rel), JSON.parse(template()['package.json']));
  for (const name of ['starter', 'packages/studio']) assert.doesNotMatch(readFileSync(join(name, 'package-lock.json'), 'utf8'), /playwright/i, name);
  for (const [rel, data] of names) assert.deepEqual(readFileSync(join(output, rel)), data, rel);
  const pkg = JSON.parse(readFileSync(join(output, 'package.json')));
  assert.equal(pkg.dependencies['@lusil/studio'], JSON.parse(readFileSync(join(work,'lusil-studio/package/package.json'))).version);
  for (const rel of ['admin','docs','.github','.git','src/data','public/original','public/small','public/photography','node_modules','.lusil','.env']) assert.ok(!existsSync(join(output, rel)),rel);
  const index = JSON.parse(readFileSync('starter/dist-demo/search-index.json'));
  assert.equal(index.length, 8);
  assert.equal(index.filter(photo => photo.thumb.startsWith('https://images.unsplash.com/')).length, 6);
  const paris = index.filter(photo => photo.tags.includes('June'));
  assert.deepEqual(paris.map(photo => photo.slug), ['seine', 'coffee']);
  for (const photo of paris) {
    assert.ok(photo.thumb.startsWith('/paris/') && existsSync(join('starter/dist-demo', photo.thumb)));
    assert.ok(photo.tags.includes('France') && !photo.tags.includes('coffee'));
  }
  assert.match(paris[1].title, /friends drinking coffee/i);
  const demoPage = path => readFileSync(join('starter/dist-demo', path, 'index.html'), 'utf8');
  for (const [path, count] of [['albums/field-notes', 6], ['albums/paris', 2], ['tags/June', 2], ['tags/water', 4]]) {
    assert.equal((demoPage(path).match(/class="gallery-link"/g) || []).length, count, path);
  }
  for (const theme of ['original','ambient','gallery','logbook']) {
    assert.ok(demoPage('themes/' + theme).includes(`data-theme="${theme}"`));
  }
  assert.match(demoPage('map'), /2 photos with location data/);
  assert.match(demoPage(''), /href="\/play\/"/);
  assert.equal((demoPage('preview').match(/class="gallery-link"/g) || []).length, 8);
  const entry = demoPage('play').match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  assert.ok(entry, 'Playground script');
  const editor = readFileSync(join('starter/dist-demo', entry), 'utf8');
  assert.match(editor, /lusil:preview:1/);
  assert.doesNotMatch(editor, /\/api\/|\.onnx|\.wasm|XMLHttpRequest|EventSource|fetch\(/);
  const {keys,scores} = JSON.parse(readFileSync('demo/play/scores.json','utf8'));
  assert.deepEqual(keys, index.map(photo => photo.slug));
  for (const row of Object.values(scores)) {
    assert.equal(row.length, keys.length);
    assert.ok(row.every(Number.isFinite));
  }
  for (const [phrase,key] of [['friends drinking coffee','coffee'],['snowy mountains','2HFe1VFPlyQ']]) {
    const row = scores[phrase];
    assert.equal(keys[row.indexOf(Math.max(...row))],key);
  }
  for (const label of ['Similar shots','Rename album','Move album up','Describe','Unnamed faces','Search places or coordinates','Fit all']) assert.ok(editor.includes(label), label);
  assert.match(demoPage('preview'), />Before<.*>After</s);
  for (const asset of ['public/js/workspace.js','public/js/kernel.js','public/js/develop.js','public/js/raster.js','public/js/renderer.js','public/js/stage.js','public/js/finish.js','public/workspace.css','lib/develop.mjs','lib/workroom.mjs','lib/painting.mjs','lib/paint-worker.mjs','lib/raw.mjs','lib/objects.mjs','lib/object-worker.mjs','lib/object-clicks.mjs','lib/object-edges.mjs','lib/maps.mjs']) {
    assert.ok(existsSync(join(work,'lusil-studio/package',asset)), asset);
  }
  // Models are downloaded by the person who wants them, never shipped.
  for (const file of readdirSync(work, { recursive: true })) assert.doesNotMatch(file, /\.onnx(?:_data)?$/i);
  for (const file of readdirSync('starter/dist-demo', { recursive: true })) {
    assert.doesNotMatch(file, /(?:^|[/\\])(?:workspace\.(?:css|js)|collections\.json|versions\.json|.*\.(?:onnx|safetensors|tflite))$/i);
  }
  assert.ok(!existsSync('starter/dist-demo/studio'));
  assert.ok(!readFileSync('starter/dist-demo/sitemap.xml','utf8').includes('/studio/'));
  const redirects = readFileSync('starter/dist-demo/_redirects','utf8').trim().split(/\r?\n/);
  for (const path of ['/studio', '/studio/', '/studio/index.html']) {
    assert.ok(redirects.includes(`${path} /play/ 301`),path);
  }
  for (const rule of redirects) {
    const [, target, status] = rule.split(' ');
    assert.equal(status, '301');
    const url = new URL(target,'https://demo.lusil.yeah.ac');
    assert.equal(url.pathname,'/play/');
    if (url.search) assert.ok(Object.hasOwn(destinations,url.searchParams.get('view')),target);
  }
  assert.deepEqual(chapters, {
    import: 'album', review: 'review', people: 'june', suggestions: 'suggestions',
    describe: 'describe', themes: 'themes', publish: 'publish',
  });
  for (const [chapter,view] of Object.entries(chapters)) {
    const url = new URL(`https://demo.lusil.yeah.ac/play/#${chapter}`);
    assert.ok(resolveBookmark(url));
    assert.ok(Object.hasOwn(destinations,view));
    assert.equal(url.href,`https://demo.lusil.yeah.ac/play/?view=${view}`);
  }
  for (const file of ['index.html','docs/index.html','docs/guide.js', 'screenshots.js', 'viewer.css','style.css','favicon.svg','sitemap.xml','404.html','robots.txt','_headers']) assert.ok(existsSync('dist/site/' + file));
  const homepage = readFileSync('dist/site/index.html', 'utf8');
  assert.match(homepage, /src="\/studio\/library\.webp"/);
  const guide = readFileSync('dist/site/docs/index.html', 'utf8');
  const linkedViews = new Set();
  for (const [, href] of (homepage + guide).matchAll(/href="(https:\/\/demo\.lusil\.yeah\.ac\/[^"]*)"/g)) {
    const { pathname, hash, searchParams } = new URL(href);
    assert.notEqual(pathname,'/studio/',href);
    if (pathname === '/play/' && searchParams.has('view')) {
      const view = searchParams.get('view');
      assert.ok(Object.hasOwn(destinations,view),href);
      linkedViews.add(view);
    }
    demoPage(pathname);
    if (pathname === '/play/') assert.equal(hash, '', href);
  }
  assert.deepEqual(linkedViews,new Set(Object.keys(destinations)));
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

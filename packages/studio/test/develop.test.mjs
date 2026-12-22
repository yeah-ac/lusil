import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { recipe, renderPhoto } from '../lib/develop.mjs';
import { Workroom, currentRender } from '../lib/workroom.mjs';
import { createDefaultAdapter } from '../lib/default-adapter.mjs';
import { PIPELINE_DEFAULTS } from '../lib/images.mjs';
import { writeSidecar } from '../lib/xmp.mjs';

test('render controls are bounded and non-destructive', async () => {
  const original = await sharp({ create: { width: 160, height: 80, channels: 3, background: '#839455' } })
    .jpeg()
    .toBuffer();
  assert.equal(recipe({ mask: 'bad', exposure: Infinity }).exposure, 100);
  for (const mask of ['linear', 'radial', 'off']) {
    const edited = await renderPhoto(
      original,
      { mask, local: 25, turn: 90, width: 75, noise: 35, lens: 10, grain: 18, mono: true },
      0
    );
    const { data, info } = await edited.raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.height, 120);
    assert.equal(info.width, 80);
    assert.equal(data[0], data[1]);
  }
  assert.equal((await sharp(original).metadata()).width, 160);
});
test('existing and externally edited sidecars survive', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lusil-xmp-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'a.jpg');
  writeFileSync(file, '');
  writeFileSync(file + '.xmp', 'foreign');
  assert.ok(writeSidecar(file, '<xml/>'));
  assert.equal(writeSidecar(file, '<xml/>'), false);
  assert.equal(readFileSync(file + '.xmp', 'utf8'), 'foreign');
  writeFileSync(file + '.lusil.xmp', 'other');
  assert.equal(writeSidecar(file, '<xml/>'), false);
  assert.equal(readFileSync(file + '.lusil.xmp', 'utf8'), 'other');
});
test('versions survive reprocessing and restore at the same URL', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lusil-develop-'));
  t.after(() => rmSync(root, { recursive: true }));
  const config = {
    root,
    publicDir: join(root, 'public'),
    localDir: join(root, '.lusil'),
    originalsDir: join(root, 'originals'),
    defaultPipeline: PIPELINE_DEFAULTS,
  };
  const adapter = createDefaultAdapter(config);
  mkdirSync(config.originalsDir);
  const rel = 'frame.jpg',
    key = adapter.key(rel);
  const path = join(config.originalsDir, rel);
  await sharp({ create: { width: 320, height: 240, channels: 3, background: '#723521' } })
    .withExif({
      IFD0: { Make: 'Test' },
      IFD2: { DateTimeOriginal: '2022:03:04 12:45:00', FNumber: '28/10', ISOSpeedRatings: '400' },
    })
    .jpeg()
    .toFile(path);
  const original = readFileSync(path);
  await adapter.processOriginal(rel);
  const entry = await adapter.describe(rel);
  const store = {
    config,
    adapter,
    byKey: new Map([[key, entry]]),
    embedded: new Map([[key, entry]]),
    faceIndex: { photos: {} },
    relFor: () => rel,
    ensureEmbedded() {},
    refreshGit() {},
    emit() {},
    upsert(raw) {
      this.byKey.set(key, raw);
    },
  };
  const work = new Workroom(store, { items: new Map() });
  const call = (action, args = {}) => work.request({ key, action, ...args });
  await call('copy', { recipe: { mono: true } });
  assert.equal(currentRender(config, rel), undefined);
  await call('apply', { recipe: { width: 50, exposure: 25 } });
  assert.ok(existsSync(currentRender(config, rel)));
  await adapter.processOriginal(rel, { force: true });
  const changed = await adapter.describe(rel);
  assert.equal(changed.fileWidth, 160);
  assert.equal(changed.Make, 'Test');
  assert.equal(changed.CreateDate, entry.CreateDate);
  assert.equal(changed.FNumber, entry.FNumber);
  assert.equal(changed.ISO, entry.ISO);
  assert.equal(changed.smallFile, key);
  assert.equal((await call('info')).versions.length, 2);
  await call('apply', { reset: true });
  assert.equal(currentRender(config, rel), undefined);
  assert.equal((await adapter.describe(rel)).fileWidth, 320);
  assert.deepEqual(readFileSync(path), original);
  await assert.rejects(call('preview', { source: 'missing' }));
  const saved = adapter.outputs(rel).map((path) => readFileSync(path));
  const process = adapter.processOriginal;
  adapter.processOriginal = async (...args) => {
    await process(...args);
    throw Error('Simulated processing failure');
  };
  await assert.rejects(call('apply', { recipe: { mono: true } }), /Simulated/);
  assert.deepEqual(
    adapter.outputs(rel).map((path) => readFileSync(path)),
    saved
  );
  assert.equal(currentRender(config, rel), undefined);
  adapter.processOriginal = process;
  const alternate = await sharp(original).resize(180).jpeg().toBuffer();
  const url = new URL('http://localhost/?name=alternate.jpg');
  url.searchParams.set('key', key);
  const added = await work.upload([alternate], url);
  await call('apply', { source: added.id });
  assert.equal((await adapter.describe(rel)).fileWidth, 180);
  assert.deepEqual(readFileSync(path), original);
  const exp = await call('export', { source: added.id, profile: 'web' });
  assert.equal((await sharp(exp).metadata()).exif, undefined);
});

test('the portrait download remains opt-in and tampered model files fail verification', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lusil-model-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const { installPortrait, portraitPath } = await import('../lib/develop.mjs');
  t.mock.method(globalThis, 'fetch', async () => new Response('invalid'));
  await assert.rejects(
    installPortrait(dir, () => {}),
    /integrity/
  );
  assert.equal(existsSync(portraitPath(dir)), false);
});

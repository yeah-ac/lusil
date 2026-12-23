import { readdirSync, rmSync } from 'node:fs';
import { colourOf } from './gallery.mjs';
import { expect, test } from './studio.mjs';

test.skip(process.platform === 'win32', 'The stand-in for darktable is a script');

test('a RAW file whose 16-bit copy was cleared shows its JPEG at once, then the RAW', async ({ page, editor, studio }) => {
  const light = async () => (await colourOf(await editor.picture()))[1];
  await studio.raw.expose(900, 600, () => [0.35, 0.35, 0.35]);
  await studio.importRaw('frame');
  const folder = studio.file('.lusil/cache/raw');
  const copies = () => readdirSync(folder).filter((name) => /^[\w-]+\.tif$/.test(name));
  expect(copies()).toHaveLength(1);
  rmSync(studio.file('.lusil/cache/raw', copies()[0]));

  // The next development comes out brighter, only so the test can tell the two apart.
  await studio.raw.expose(900, 600, () => [0.6, 0.6, 0.6]);
  studio.raw.hold();
  await editor.open('frame');
  await expect(editor.status).toHaveText('Developing the RAW file…');
  const jpeg = await light();
  expect(copies()).toHaveLength(0);
  // It can be edited while it waits.
  await editor.set('Contrast', 5);
  await editor.set('Contrast', 0);

  studio.raw.release();
  await expect.poll(light).toBeGreaterThan(jpeg + 25);
  await expect(editor.status).not.toContainText('Developing');
  expect(copies()).toHaveLength(1);
  await editor.set('Exposure', -1);
  await editor.expectSaved('frame').toEqual({ exposure: -1 });
  const { draft, base } = await studio.develop('info', { key: studio.key('frame') });
  expect(draft.source).toBe(base);
});

test('a RAW file that can no longer be developed keeps showing its JPEG', async ({ editor, studio }) => {
  await studio.raw.expose(900, 600, () => [0.35, 0.35, 0.35]);
  await studio.importRaw('frame');
  const folder = studio.file('.lusil/cache/raw');
  for (const name of readdirSync(folder)) rmSync(studio.file('.lusil/cache/raw', name));
  rmSync(studio.raw.cli);
  await editor.open('frame');
  await expect(editor.status).toHaveText('');
  const before = (await colourOf(await editor.picture()))[1];
  await editor.set('Exposure', 1);
  await expect.poll(async () => (await colourOf(await editor.picture()))[1]).toBeGreaterThan(before + 15);
});

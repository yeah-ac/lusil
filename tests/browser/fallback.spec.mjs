import { readFile } from 'node:fs/promises';
import { colourOf, sharp } from './gallery.mjs';
import { expect, test } from './studio.mjs';

const light = async (file) => (await colourOf(file))[1];

test('without WebGL 2 edits still show, and Apply and Export still work', async ({ page, editor, studio }) => {
  await page.addInitScript(() => {
    for (const Canvas of [HTMLCanvasElement, OffscreenCanvas]) {
      const get = Canvas.prototype.getContext;
      Canvas.prototype.getContext = function (kind, ...rest) {
        return kind === 'webgl2' ? null : get.call(this, kind, ...rest);
      };
    }
  });
  const asked = [];
  page.on('request', (request) => request.url().includes('/api/develop') && asked.push(request.postDataJSON()?.action));
  await editor.open('grey', 'Adjust', { drawn: false });
  const image = editor.dialog.locator('.stage-wait');
  const shown = async () => light(await editor.imageOf(image));
  await expect(image).toBeVisible();
  await expect(editor.canvas).toBeHidden();
  await expect.poll(shown).toBeCloseTo(118, -0.5);
  await editor.set('Exposure', 1);
  await expect.poll(shown).toBeGreaterThan(150);
  // Before shows the original, and the edit comes back.
  await editor.button('Before').click();
  await expect.poll(shown).toBeCloseTo(118, -0.5);
  await editor.button('Before').click();
  await expect.poll(shown).toBeGreaterThan(150);

  await editor.button('Apply to gallery').click();
  await expect(editor.status).toHaveText('Your gallery now shows this version');
  expect(await light(studio.file('public/photography/demo/grey.jpg'))).toBeGreaterThan(150);

  await editor.tool('Export').click();
  const [download] = await Promise.all([page.waitForEvent('download'), editor.button('Download JPEG').click()]);
  const file = await readFile(await download.path());
  expect((await sharp(file).metadata()).width).toBe(900);
  expect(await light(file)).toBeGreaterThan(150);
  expect(asked).not.toContain('frame'); // Nothing was prepared for a graphics chip that isn't there.
});

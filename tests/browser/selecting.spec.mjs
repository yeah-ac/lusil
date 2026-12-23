import { mkdirSync, writeFileSync } from 'node:fs';
import { colourOf } from './gallery.mjs';
import { expect, test } from './studio.mjs';

const near = (value, digits = 0) => expect.closeTo(value, digits);

/**
 * Studio believes the model is there, and this answers for it: a click takes a square around itself. The rough
 * outline that comes first is a little larger. `ready` holds up the real answer, which fails if
 * that comes to false.
 */
async function pretendModel(page, studio, ready = Promise.resolve()) {
  const folder = studio.file('.lusil/models/objects/sam2.1-tiny');
  mkdirSync(folder, { recursive: true });
  for (const part of ['vision_encoder', 'prompt_encoder_mask_decoder']) for (const end of ['.onnx', '.onnx_data']) writeFileSync(`${folder}/${part}_fp16${end}`, '');
  await page.route('**/api/develop', async (route) => {
    const { action, points, quick } = route.request().postDataJSON();
    if (action === 'look') return route.fulfill({ json: { ready: true } });
    if (action !== 'object') return route.fallback();
    if (!quick && (await ready) === false) return route.fulfill({ status: 500, json: { error: 'Could not select that. Try again.' } });
    const [width, height] = [1024, 683];
    const map = Buffer.alloc(width * height);
    const settled = points.map(([x, y, keep, reach = 0]) => [x, y, keep, reach]);
    for (const [x, y, keep, reach] of settled) {
      const half = (reach ? 4 : 10) + (quick ? 5 : 0);
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) if (Math.abs((100 * i) / width - x) < half && Math.abs((100 * j) / height - y) < half) map[j * width + i] = keep ? 255 : 0;
    }
    const json = JSON.stringify({ points: settled, parts: [['map', 'Uint8Array', map.length]] });
    const head = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(head.length);
    return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.concat([size, head, map]) });
  });
}

test('clicking the photo selects, adds and takes away, and every click can be undone', async ({ page, studio, editor }) => {
  await pretendModel(page, studio);
  await editor.open('grey', 'Mask');
  const click = async (x, y, key) => {
    if (key) await page.keyboard.down(key);
    await page.mouse.click(...(await editor.spot(x, y)));
    if (key) await page.keyboard.up(key);
  };
  const points = async () => (await editor.saved('grey'))?.masks?.[0]?.points;
  /** How light the photo is at a few places. */
  const seen = async () => {
    const picture = await editor.picture();
    return Promise.all([0.3, 0.7, 0.5].map(async (x) => Math.round((await colourOf(picture, [x - 0.01, 0.49, 0.02, 0.02]))[0])));
  };
  const [grey, bright] = [near(118, -0.5), near(163, -1.2)];

  // No mask chosen first: the click itself makes one.
  await click(0.3, 0.5);
  await expect.poll(points).toEqual([[near(30), near(50), 1, 0]]);
  await editor.set('Exposure', 1);
  await expect.poll(seen).toEqual([bright, grey, grey]);
  await click(0.7, 0.5);
  await expect.poll(seen).toEqual([bright, bright, grey]);
  await click(0.36, 0.5, 'Alt'); // Beside the dot: on it would choose that click.
  await expect.poll(seen).toEqual([grey, bright, grey]);
  await expect.poll(points).toEqual([[near(30), near(50), 1, 0], [near(70), near(50), 1, 0], [near(36), near(50), 0, 0]]);

  // One undo for each click, and dragging is not a click.
  await editor.undo.click();
  await expect.poll(seen).toEqual([bright, bright, grey]);
  await editor.undo.click();
  await expect.poll(seen).toEqual([bright, grey, grey]);
  await editor.drag([0.5, 0.4], [0.5, 0.6]);
  await editor.button('Part').click();
  await expect.poll(points).toEqual([[near(30), near(50), 1, 2]]);

  // Clicking its dot changes nothing by itself. Then it can be removed.
  await click(0.3, 0.5);
  await editor.button('Remove this click').click();
  await expect.poll(points).toEqual([]);
  await expect.poll(seen).toEqual([grey, grey, grey]);
});

test('each click has its own settings, and changing one leaves the others alone', async ({ page, studio, editor }) => {
  await pretendModel(page, studio);
  await editor.open('grey', 'Mask');
  const click = async (x, y = 0.5) => page.mouse.click(...(await editor.spot(x, y)));
  const saved = async () => (await editor.saved('grey'))?.masks?.[0]?.points?.map(([x, , keep, reach]) => [Math.round(x), keep, reach]);
  const pressed = (name) => expect(editor.button(name)).toHaveAttribute('aria-pressed', 'true');

  // A size chosen for something added is kept for the next thing added, but not for something taken away.
  await click(0.3);
  await editor.button('Part').click();
  await click(0.7);
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 2]]);
  await editor.button('Take away').click();
  await click(0.75);
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 2], [75, 0, 0]]);
  await editor.button('Detail').click();
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 2], [75, 0, 1]]);
  await editor.button('Add').click();
  await click(0.5, 0.2);
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 2], [75, 0, 1], [50, 1, 2]]);

  // An earlier click is changed by choosing its dot.
  await click(0.7);
  await expect(page.getByText('Click 2 of 4')).toBeVisible();
  await pressed('Part');
  await editor.button('Whole').click();
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 0], [75, 0, 1], [50, 1, 2]]);
  await editor.button('Takes away').click();
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 0, 0], [75, 0, 1], [50, 1, 2]]);
  await editor.button('Adds').click();
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 0], [75, 0, 1], [50, 1, 2]]);

  // Delete removes the chosen click, not the mask.
  await page.keyboard.press('Delete');
  await expect.poll(saved).toEqual([[30, 1, 2], [75, 0, 1], [50, 1, 2]]);
  await editor.undo.click();
  await expect.poll(saved).toEqual([[30, 1, 2], [70, 1, 0], [75, 0, 1], [50, 1, 2]]);
  for (const x of [0.7, 0.3]) {
    await click(x);
    await editor.button('Remove this click').click();
  }
  await expect.poll(saved).toEqual([[75, 0, 1], [50, 1, 2]]);
  await click(0.5, 0.2);
  await expect(editor.button('Takes away')).toBeDisabled(); // It is the only one that adds anything.

  // Without a chosen click it is the newest, which is the one shown. The mask itself goes only once it is empty.
  await click(0.2, 0.2);
  await expect(page.getByText('Click 3 of 3')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(saved).toEqual([[75, 0, 1], [50, 1, 2]]);
  await page.keyboard.press('Delete');
  await expect.poll(saved).toEqual([]);
  await page.keyboard.press('Delete');
  await expect.poll(saved).toBeUndefined();
});

test('a selection can be painted over by hand, and its clicks still changed after', async ({ page, studio, editor }) => {
  await pretendModel(page, studio);
  await editor.open('grey', 'Mask');
  const mask = async () => (await editor.saved('grey'))?.masks?.[0];
  /** How light the photo is on the selection, at a spot to paint in, and at a spot on the selection to paint out. */
  const seen = async () => {
    const picture = await editor.picture();
    return Promise.all([[0.28, 0.5], [0.6, 0.5], [0.33, 0.5]].map(async ([x, y]) => Math.round((await colourOf(picture, [x - 0.005, y - 0.01, 0.01, 0.02]))[0])));
  };
  const [grey, bright] = [near(118, -0.5), near(163, -1.2)];
  await page.mouse.click(...(await editor.spot(0.3, 0.5)));
  await editor.set('Exposure', 1);
  await expect.poll(seen).toEqual([bright, grey, bright]);

  // The brush takes the place of the clicks, dots and all.
  await editor.button('Brush').click();
  await expect(editor.dialog.getByRole('group', { name: 'This click', exact: true })).toBeHidden();
  await expect(page.locator('.clicks circle')).toHaveCount(0);
  await editor.set('Size', 6);
  await editor.drag([0.6, 0.45], [0.6, 0.55]);
  await expect.poll(seen).toEqual([bright, bright, bright]);
  await page.keyboard.down('Alt');
  await editor.drag([0.33, 0.45], [0.33, 0.55]);
  await page.keyboard.up('Alt');
  await expect.poll(seen).toEqual([bright, bright, grey]);
  await expect.poll(async () => (await mask())?.strokes?.map((s) => [s.size, Boolean(s.erase)])).toEqual([[6, false], [6, true]]);
  expect((await mask()).points).toEqual([[near(30), near(50), 1, 0]]);
  await editor.undo.click();
  await expect.poll(seen).toEqual([bright, bright, bright]);
  await editor.button('Redo').click();
  await expect.poll(seen).toEqual([bright, bright, grey]);

  // B goes back to clicking, and erasing is no reason to take away with the next click. A smaller selection keeps
  // what was painted.
  await editor.button('Erase').click();
  await page.keyboard.press('b');
  await expect(editor.button('Add')).toHaveAttribute('aria-pressed', 'true');
  await editor.button('Detail').click();
  await expect.poll(async () => (await mask()).points).toEqual([[near(30), near(50), 1, 1]]);
  await expect.poll(seen).toEqual([bright, bright, grey]);
  await expect.poll(async () => Math.round((await colourOf(await editor.picture(), [0.22, 0.49, 0.01, 0.02]))[0])).toEqual(grey);

  // It is all still there after a reload, with its own Clear. The one beside the clicks clears both.
  await editor.open('grey', 'Mask');
  await editor.button('Object').first().click();
  await expect.poll(seen).toEqual([bright, bright, grey]);
  await editor.button('Brush').click();
  await editor.button('Clear').click();
  await expect.poll(seen).toEqual([bright, grey, bright]);
  await editor.undo.click();
  await page.keyboard.press('Escape');
  await expect(editor.button('Click')).toHaveAttribute('aria-pressed', 'true');
  await editor.button('Clear').click();
  await expect.poll(seen).toEqual([grey, grey, grey]);
  await expect.poll(mask).toEqual({ id: expect.any(String), name: 'Object', type: 'object', points: [], adjust: { exposure: 1 } });
});

test('without the download, the Mask tool offers it and a click changes nothing', async ({ page, editor }) => {
  await editor.open('grey', 'Mask');
  await expect(editor.button('Object')).toBeDisabled();
  await expect(editor.button('Download 78 MB')).toBeVisible();
  await page.mouse.click(...(await editor.spot(0.5, 0.5)));
  await editor.button('Linear gradient').click(); // Something that does save, so there is something to wait for.
  await expect.poll(async () => (await editor.saved('grey'))?.masks.map((m) => m.type)).toEqual(['linear']);
});

test('a click lands where it looks, even zoomed in and moved', async ({ page, studio, editor }) => {
  await pretendModel(page, studio);
  await editor.open('grey', 'Mask');
  const points = async () => (await editor.saved('grey'))?.masks?.[0]?.points;
  for (const x of [0.3, 0.7]) await page.mouse.click(...(await editor.spot(x, 0.5)));
  await expect.poll(points).toEqual([[near(30), near(50), 1, 0], [near(70), near(50), 1, 0]]);
  /** Where the two dots are on the page. */
  const dots = () => page.locator('.clicks circle').evaluateAll((all) => all.map((dot) => {
    const { left, top, width, height } = dot.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  }));
  const before = await dots();
  await page.mouse.move(...before[0]);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  const wide = ([a, b]) => b[0] - a[0];
  await expect.poll(async () => wide(await dots()) / wide(before)).toBeGreaterThan(2);
  const zoomed = await dots();
  await page.mouse.wheel(90, 70);
  await expect.poll(async () => (await dots())[0].map((v, i) => Math.round(v - zoomed[0][i]))).toEqual([-90, -70]);

  // The photo is 900 × 600, so 40% of its width between the dots is 60% of its height.
  const moved = await dots();
  const percent = wide(moved) / 40;
  await page.mouse.click(moved[0][0] + 6 * percent, moved[0][1] + 60);
  await expect.poll(async () => (await points()).length).toBe(3);
  const [first, , third] = await points();
  expect(third[0]).toBeCloseTo(first[0] + 6, 0);
  expect(third[1]).toBeCloseTo(first[1] + (60 / percent) * 1.5, 0);
});

test('a selection that is missing says so, and is never quietly left out of a finished photo', async ({ page, studio, editor }) => {
  const key = studio.key('grey');
  const linear = { type: 'linear', x1: 50, y1: 99, x2: 50, y2: 100, adjust: { exposure: 1 } };
  await studio.develop('draft', { key, recipe: { masks: [{ type: 'object', points: [[30, 50, 1, 0]], adjust: { exposure: -1 } }, linear] } });
  await editor.open('grey', 'Mask');
  await expect(editor.dialog).toContainText('Download Object masks in Settings');
  await expect(editor.button('Download 78 MB')).toBeVisible();
  await expect.poll(async () => (await colourOf(await editor.picture()))[0]).toBeGreaterThan(155); // The other mask still shows.
  await editor.button('Apply to gallery').click();
  await expect(editor.status).toContainText('Download Object masks');
  expect((await studio.develop('info', { key })).active).toBeFalsy();
});

test('a click shows a rough outline at once, then a sharp one, and only that can be applied', async ({ page, studio, editor }) => {
  let finish;
  await pretendModel(page, studio, new Promise((done) => (finish = done)));
  await editor.open('grey', 'Mask');
  await page.mouse.click(...(await editor.spot(0.3, 0.5)));
  await editor.set('Exposure', 1);
  /** How light it is inside the real selection, and between its edge and the rough one. */
  const seen = async () => {
    const picture = await editor.picture();
    return Promise.all([0.3, 0.42].map(async (x) => Math.round((await colourOf(picture, [x, 0.49, 0.01, 0.02]))[0])));
  };
  const [grey, bright] = [near(118, -0.5), near(163, -1.2)];
  await expect.poll(seen).toEqual([bright, bright]);
  await expect(editor.button('Apply to gallery')).toBeDisabled();
  finish();
  await expect.poll(seen).toEqual([bright, grey]);
  await expect(editor.button('Apply to gallery')).toBeEnabled();
});

test('a rough outline goes again if the selection fails', async ({ page, studio, editor }) => {
  let finish;
  await pretendModel(page, studio, new Promise((done) => (finish = done)));
  await editor.open('grey', 'Mask');
  await page.mouse.click(...(await editor.spot(0.3, 0.5)));
  await editor.set('Exposure', 1);
  const seen = async () => Math.round((await colourOf(await editor.picture(), [0.3, 0.49, 0.01, 0.02]))[0]);
  await expect.poll(seen).toEqual(near(163, -1.2));
  finish(false);
  await expect(editor.dialog).toContainText('Could not select that');
  await expect.poll(seen).toEqual(near(118, -0.5));
});

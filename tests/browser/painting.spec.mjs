import { readFile } from 'node:fs/promises';
import { colourOf, compare, pixels } from './gallery.mjs';
import { expect, test } from './studio.mjs';

const brush = { id: 'b', type: 'brush', strokes: [{ size: 14, soft: 50, points: [[15, 20], [45, 60], [80, 30]] }, { size: 6, soft: 20, erase: true, points: [[40, 40], [60, 60]] }], adjust: { exposure: 1, saturation: -60 } };
const EDITS = {
  tone: { exposure: 0.6, contrast: 25, highlights: -60, shadows: 45, whites: 15, blacks: -20, temperature: 20, vibrance: 30, curves: { rgb: [[0, 4], [40, 34], [100, 98]] }, mixer: { orange: [10, 30, -15] }, grade: { shadows: [220, 30, 0], highlights: [45, 20, 5] } },
  detail: { texture: 40, clarity: 45, dehaze: 25, sharpen: 70, noise: 35, grain: 30, vignette: -40 },
  // Clarity, the vignette and the mask all depend on where each pixel came from.
  straighten: { straighten: 4.5, tiltV: 15, lens: 20, width: 90, height: 80, x: 30, y: 60, flop: true, clarity: 60, vignette: -50, masks: [brush] },
  masks: {
    contrast: 10,
    masks: [
      brush,
      { id: 'l', type: 'linear', x1: 50, y1: 0, x2: 50, y2: 60, adjust: { exposure: -1, clarity: 40 } },
      { id: 'r', type: 'radial', x: 60, y: 55, rx: 20, ry: 14, angle: 25, feather: 50, invert: true, amount: 60, adjust: { shadows: 60, sharpen: 50 } },
      { id: 't', type: 'light', from: 60, to: 100, feather: 20, adjust: { temperature: 40 } },
      { id: 'c', type: 'colour', r: 0.1, b: -0.1, reach: 25, adjust: { saturation: 50 } },
      { id: 'o', type: 'object', points: [], strokes: [{ size: 10, soft: 40, points: [[70, 70], [90, 85]] }], adjust: { exposure: 0.8 } },
    ],
  },
  // A new colour also reaches past the edge of the brush, wherever the old one goes on.
  recolour: {
    contrast: 10,
    masks: [
      { ...brush, dye: [261, 75, 34], adjust: {} },
      { id: 'h', type: 'radial', x: 70, y: 35, rx: 25, ry: 20, angle: 0, feather: 70, invert: true, amount: 160, adjust: { hue: 120 } },
      { id: 'd', type: 'linear', x1: 0, y1: 50, x2: 60, y2: 50, amount: 60, dye: [93, 96, -40], adjust: { saturation: -20 } },
    ],
  },
};

/** What the page says when the chip's work isn't used. Painting on the processor instead would hide it. */
const refusals = (page) => page.warnings.filter((text) => /Studio will paint/.test(text));

/** Paints on the graphics chip, then exports twice: from what the chip painted, and by Studio alone. */
async function paintBoth(page, studio, job) {
  const answer = page.waitForResponse((res) => res.url().includes('/api/develop/painted'), { timeout: 30000 }).then((res) => res.json());
  answer.catch(() => {}); // Reported below, with the reason.
  const painted = await page.evaluate(async (args) => (await import('/app/js/finish.js')).paintAhead(args), { ...job, use: 'full' });
  expect(refusals(page)).toEqual([]);
  expect(painted).toBe(true);
  const { match, difference } = await answer;
  expect(match).toBe(true);
  expect(difference).toBeLessThan(0.15); // Studio allows more, for unusual chips. This much would mean the two had drifted apart.
  test.info().annotations.push({ type: 'difference', description: String(difference) });
  const chip = await studio.develop('export', { ...job, profile: 'full' });
  const alone = await studio.develop('export', { ...job, profile: 'full' }); // What the chip painted is used only once.
  return { chip, alone, difference };
}

for (const [name, recipe] of Object.entries(EDITS))
  test(`the graphics chip paints ${name} as Studio does`, async ({ page, studio }) => {
    await page.goto(studio.url);
    const { chip, alone } = await paintBoth(page, studio, { key: studio.key('seine'), recipe });
    const { average, far } = await compare(chip, alone);
    test.info().annotations.push({ type: 'export', description: `${average.toFixed(3)} levels, ${(far * 100).toFixed(3)}% clearly off` });
    expect(average).toBeLessThan(0.6);
    expect(far).toBeLessThan(0.005);
    // The edit did something, so these aren't two untouched copies.
    const framing = Object.fromEntries(Object.entries(recipe).filter(([name]) => ['straighten', 'tiltV', 'lens', 'width', 'height', 'x', 'y', 'flop'].includes(name)));
    const untouched = await studio.develop('export', { key: studio.key('seine'), recipe: framing, profile: 'full' });
    expect((await compare(alone, untouched)).average).toBeGreaterThan(2);
  });

test('the graphics chip paints a 16-bit photo as Studio does', async ({ page, studio }) => {
  test.skip(process.platform === 'win32', 'The stand-in for darktable is a script');
  await studio.raw.expose(1400, 900, (x, y) => [x * x, x * y, 0.02 + 0.3 * y]);
  const { id, key } = await studio.importRaw('ramp');
  await page.goto(studio.url);
  const recipe = { ...EDITS.tone, ...EDITS.detail, masks: [brush] };
  const { chip, alone } = await paintBoth(page, studio, { key, source: id, recipe });
  const { average, far } = await compare(chip, alone);
  test.info().annotations.push({ type: 'export', description: `${average.toFixed(3)} levels, ${(far * 100).toFixed(3)}% clearly off` });
  expect(average).toBeLessThan(0.6);
  expect(far).toBeLessThan(0.005);
});

test('Apply and Export in the editor save what the graphics chip painted', async ({ page, editor, studio }) => {
  const answers = [];
  page.on('response', async (res) => res.url().includes('/api/develop/painted') && answers.push((await res.json()).match));
  await editor.open('seine');
  await editor.set('Exposure', 0.8);
  await editor.set('Highlights', -40);
  await editor.expectSaved('seine').toEqual({ exposure: 0.8, highlights: -40 });
  const recipe = await editor.saved('seine');
  await editor.button('Apply to gallery').click();
  await expect(editor.status).toHaveText('Your gallery now shows this version');
  expect(answers).toEqual([true]);
  const alone = await studio.develop('export', { key: studio.key('seine'), recipe, profile: 'full' });
  expect((await compare(studio.file('public/photography/demo/seine.jpg'), alone)).average).toBeLessThan(1.5);
  // The canvas shows the same picture.
  const shown = await editor.picture();
  const [seen, made] = [await colourOf(shown), await colourOf(alone)];
  seen.forEach((v, i) => expect(Math.abs(v - made[i])).toBeLessThan(2));

  await editor.tool('Export').click();
  await editor.dialog.getByRole('button', { name: /^Full size/ }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), editor.button('Download JPEG').click()]);
  expect(download.suggestedFilename()).toBe('seine-full.jpg');
  expect(answers).toEqual([true, true]);
  const file = await readFile(await download.path());
  expect((await pixels(file)).width).toBe(1536);
  expect((await compare(file, alone)).average).toBeLessThan(0.6);
  expect(refusals(page)).toEqual([]);
});

import { CORNERS, LEAN, colourOf } from './gallery.mjs';
import { expect, slowSaves, test } from './studio.mjs';

const near = (value, digits = 0) => expect.closeTo(value, digits);
const light = async (file, box) => (await colourOf(file, box))[1];

test('shortcuts carry on after Apply disables the button that was in use', async ({ page, editor }) => {
  await editor.open('grey');
  await editor.set('Exposure', 1);
  const apply = editor.button('Apply to gallery');
  await apply.focus();
  await page.keyboard.press('Enter');
  await expect(editor.status).toHaveText('Your gallery now shows this version');
  await expect(editor.button('In your gallery')).toBeDisabled();
  await page.keyboard.press('v');
  await editor.expectSaved('grey').toEqual({ exposure: 1, mono: true });
  await page.keyboard.press('ControlOrMeta+z');
  await editor.expectSaved('grey').toBeUndefined();
  await page.keyboard.press('r');
  await expect(editor.tool('Crop')).toHaveAttribute('aria-pressed', 'true');
});

test('a slider drag is one undo step, however slow, and two quick drags are two', async ({ page, editor }) => {
  await editor.open('grey');
  const { x, y, width, height } = await editor.slider('Exposure').boundingBox();
  const slide = async (from, to, pause = 0) => {
    await page.mouse.move(x + width * from, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width * (from + to) / 2, y + height / 2, { steps: 3 });
    await page.waitForTimeout(pause);
    await page.mouse.move(x + width * to, y + height / 2, { steps: 3 });
    await page.mouse.up();
  };
  await slide(0.5, 0.65, 800); // Longer than the pause that separates two key presses.
  const first = await editor.value('Exposure').inputValue();
  expect(Number(first)).toBeGreaterThan(0.8);
  await slide(0.65, 0.8);
  expect(Number(await editor.value('Exposure').inputValue())).toBeGreaterThan(Number(first));
  await editor.undo.click();
  await expect(editor.value('Exposure')).toHaveValue(first);
  await editor.undo.click();
  await expect(editor.value('Exposure')).toHaveValue('0.00');
  await expect(editor.undo).toBeDisabled();
});

test('a typed value is kept on Enter, on Tab and when switching photo', async ({ page, editor }) => {
  await editor.open('grey');
  const type = async (name, text) => {
    await editor.value(name).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(text);
  };
  await type('Exposure', '1.25');
  await page.keyboard.press('Enter');
  await expect(editor.value('Exposure')).toHaveValue('+1.25');
  await type('Contrast', '20');
  await page.keyboard.press('Tab');
  await expect(editor.value('Contrast')).toHaveValue('+20');
  await type('Shadows', '-30');
  await editor.photo('corners').click();
  await editor.expectSaved('grey').toEqual({ exposure: 1.25, contrast: 20, shadows: -30 });
  await expect(editor.value('Shadows')).toHaveValue('0');
  expect(await editor.saved('corners')).toBeUndefined();
  await editor.photo('grey').click();
  await expect(editor.value('Shadows')).toHaveValue('-30');
});

test('holding Q and dragging changes exposure until you let go', async ({ page, editor }) => {
  await editor.open('grey');
  const before = await light(await editor.picture());
  await page.keyboard.down('q');
  await editor.drag([0.3, 0.5], [0.5, 0.5]);
  const value = await editor.value('Exposure').inputValue();
  expect(Number(value)).toBeGreaterThan(0.5);
  await expect.poll(async () => light(await editor.picture())).toBeGreaterThan(before + 15);

  // Let go of the key while the mouse is still down: moving on does nothing more.
  await page.mouse.move(...(await editor.spot(0.3, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...(await editor.spot(0.35, 0.5)), { steps: 4 });
  const held = await editor.value('Exposure').inputValue();
  expect(Number(held)).toBeGreaterThan(Number(value));
  await page.keyboard.up('q');
  await page.mouse.move(...(await editor.spot(0.6, 0.5)), { steps: 4 });
  await expect(editor.value('Exposure')).toHaveValue(held);
  await page.mouse.up();
  await editor.drag([0.6, 0.5], [0.3, 0.5]);
  await expect(editor.value('Exposure')).toHaveValue(held);
  await editor.expectSaved('grey').toEqual({ exposure: Number(held) });
  // Each drag was one step.
  await editor.undo.click();
  await expect(editor.value('Exposure')).toHaveValue(value);
  await editor.undo.click();
  await expect(editor.undo).toBeDisabled();
});

test('a crop with a locked shape keeps it while a corner is dragged', async ({ page, editor }) => {
  await editor.open('grey', 'Crop');
  await editor.button('1:1').click();
  await editor.expectSaved('grey').toEqual({ width: near(66.667, 2) });
  const corner = await page.locator('.crop-box .se').boundingBox();
  const [x, y] = [corner.x + corner.width / 2, corner.y + corner.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 150, { steps: 6 });
  await page.mouse.move(x - 160, y - 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await editor.saved('grey')).height).toBeLessThan(97);
  const { width, height } = await editor.saved('grey');
  expect((width * 900) / (height * 600)).toBeCloseTo(1, 2);
  await editor.tool('Export').click();
  const side = Math.round((width / 100) * 900);
  await expect(page.locator('.tool-panel')).toContainText(new RegExp(`JPEG, (${side - 1}|${side}|${side + 1}) × (${side - 1}|${side}|${side + 1}) pixels`));
  // The whole drag was one step.
  await editor.undo.click();
  await editor.expectSaved('grey').toEqual({ width: near(66.667, 2) });
});

test('turning and flipping show, save and export the same way up', async ({ editor, studio }) => {
  await editor.open('corners', 'Crop');
  const places = { topLeft: [0.1, 0.1], topRight: [0.8, 0.1], bottomLeft: [0.1, 0.8], bottomRight: [0.8, 0.8] };
  const layout = async (file) => {
    const out = {};
    for (const [place, [x, y]] of Object.entries(places)) {
      const seen = await colourOf(file, [x, y, 0.1, 0.1]);
      const away = Object.entries(CORNERS).map(([name, colour]) => [Math.hypot(...colour.map((v, i) => v - seen[i])), name]).sort((a, b) => a[0] - b[0]);
      expect(away[0][0]).toBeLessThan(12);
      out[place] = away[0][1];
    }
    return out;
  };
  const shows = (topLeft, topRight, bottomLeft, bottomRight) =>
    expect.poll(async () => layout(await editor.picture())).toEqual({ topLeft, topRight, bottomLeft, bottomRight });
  await shows('topLeft', 'topRight', 'bottomLeft', 'bottomRight');
  await editor.button('Flip top to bottom').click();
  await shows('bottomLeft', 'bottomRight', 'topLeft', 'topRight');
  await editor.button('Turn').click(); // Clockwise, as shown, whatever was flipped before.
  await shows('topLeft', 'bottomLeft', 'topRight', 'bottomRight');
  await editor.button('Flip left to right').click();
  await shows('bottomLeft', 'topLeft', 'bottomRight', 'topRight');
  await editor.button('Flip top to bottom').click();
  await shows('bottomRight', 'topRight', 'bottomLeft', 'topLeft');
  await editor.expectSaved('corners').toEqual({ turn: 90, flip: true });
  const file = await studio.develop('export', { key: studio.key('corners'), recipe: await editor.saved('corners'), profile: 'full' });
  expect(await layout(file)).toEqual({ topLeft: 'bottomRight', topRight: 'topRight', bottomLeft: 'bottomLeft', bottomRight: 'topLeft' });
});

test('Level straightens a leaning horizon, and says when there is none', async ({ page, editor }) => {
  await editor.open('horizon', 'Crop');
  /** How much lower the horizon is on the right than on the left, in degrees. */
  const lean = async () => {
    const picture = await editor.picture();
    const rows = 60;
    const depth = async (x) => {
      for (let i = 0; i < rows; i++) if ((await light(picture, [x, i / rows, 0.02, 1 / rows])) < 137) return i / rows;
    };
    return (Math.atan(((await depth(0.93)) - (await depth(0.05))) / 0.88 / 1.5) * 180) / Math.PI;
  };
  expect(await lean()).toBeCloseTo(LEAN, -0.5);
  await editor.button('Level').click();
  await expect.poll(async () => Math.abs(await lean())).toBeLessThan(1);
  await expect(editor.value('Straighten')).toHaveValue(/^[−-]2\.\d$/);
  await editor.photo('grey').click();
  await expect(editor.value('Straighten')).toHaveValue('0.0');
  await editor.button('Level').click();
  await expect(editor.status).toContainText('No clear horizon');
});

test('masks can be added, painted, inverted and deleted', async ({ page, editor }) => {
  await editor.open('grey', 'Mask');
  const [painted, elsewhere] = [[0.28, 0.48, 0.04, 0.04], [0.8, 0.1, 0.1, 0.1]];
  const seen = async () => {
    const picture = await editor.picture();
    return { painted: Math.round(await light(picture, painted)), elsewhere: Math.round(await light(picture, elsewhere)) };
  };
  const [grey, bright] = [near(118, -0.5), near(163, -1.2)];
  await editor.button('Brush').click();
  await editor.drag([0.2, 0.5], [0.4, 0.5], [0.4, 0.6]);
  await expect.poll(async () => (await editor.saved('grey'))?.masks[0].strokes[0]?.points.length).toBeGreaterThan(5);
  await editor.set('Exposure', 1);
  await expect.poll(seen).toEqual({ painted: bright, elsewhere: grey });
  await editor.button('Invert').click();
  await expect.poll(seen).toEqual({ painted: grey, elsewhere: bright });
  await editor.expectSaved('grey').toMatchObject({ masks: [{ type: 'brush', invert: true, adjust: { exposure: 1 } }] });

  // A second mask, drawn on the photo in one step and removed with the keyboard.
  await editor.button('Done with this mask').click();
  await editor.button('Linear gradient').click();
  await editor.drag([0.5, 0.2], [0.5, 0.8]);
  await editor.expectSaved('grey').toMatchObject({ masks: [{}, { type: 'linear', x1: near(50), y1: near(20), x2: near(50), y2: near(80) }] });
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await editor.saved('grey')).masks.length).toBe(1);
  await editor.button('Delete Brush').click();
  await editor.expectSaved('grey').toBeUndefined();
  await expect.poll(seen).toEqual({ painted: grey, elsewhere: grey });
});

test('a mask can be given a new colour, at any strength, and its own back', async ({ page, editor, studio }) => {
  const mask = { id: 'm', type: 'radial', name: 'Corner', x: 25, y: 25, rx: 12, ry: 12, angle: 0, feather: 0, adjust: {} };
  await studio.develop('draft', { key: studio.key('corners'), recipe: { masks: [mask] } });
  await editor.open('corners', 'Mask');
  await editor.button('Corner').click();
  const spot = async (x, y) => (await colourOf(await editor.picture(), [x, y, 0.02, 0.02])).map(Math.round);
  const about = (rgb, by) => rgb.map((v) => expect.closeTo(v, by));
  const [inside, outside] = [() => spot(0.24, 0.24), () => spot(0.75, 0.25)];
  await editor.button('Blue').click();
  await expect.poll(inside).toEqual(about([42, 98, 196], -1.1));
  await expect.poll(outside).toEqual(about(CORNERS.topRight, -0.8));
  // Yellow is far lighter than this red, and still comes out yellow.
  await editor.button('Yellow').click();
  await expect.poll(inside).toEqual(about([232, 192, 32], -1.3));
  await editor.expectSaved('corners').toMatchObject({ masks: [{ dye: [expect.closeTo(93, 0), expect.any(Number), expect.any(Number)] }] });
  await editor.set('Mask strength', 0);
  await expect.poll(inside).toEqual(about(CORNERS.topLeft, -0.8));
  await editor.set('Mask strength', 100);
  await editor.set('Colour', 145);
  await expect.poll(async () => { const [r, g, b] = await inside(); return g > r + 40 && g > b + 40; }).toBe(true);
  await editor.button('Original colour').click();
  await expect.poll(inside).toEqual(about(CORNERS.topLeft, -0.8));
  await editor.set('Hue', 180);
  await expect.poll(async () => { const [r, g, b] = await inside(); return b > r && g > r; }).toBe(true);
  // A new colour replaces a change of hue, which has no slider while there is one.
  await editor.button('Blue').click();
  await expect.poll(inside).toEqual(about([42, 98, 196], -1.1));
  await editor.expectSaved('corners').toMatchObject({ masks: [{ dye: expect.any(Array), adjust: {} }] });
  await editor.undo.click();
  await editor.undo.click();
  await expect.poll(inside).toEqual(about(CORNERS.topLeft, -0.8));
});

test('a colour chosen before anything is painted is matched once there is', async ({ page, editor }) => {
  await editor.open('grey', 'Mask');
  await editor.button('Brush').click();
  await editor.button('Black').click();
  const box = await page.locator('.stage canvas').boundingBox();
  const at = (x) => [box.x + box.width * x, box.y + box.height * 0.5];
  await page.mouse.move(...at(0.3));
  await page.mouse.down();
  await page.mouse.move(...at(0.6), { steps: 6 });
  await page.mouse.up();
  const middle = async () => (await colourOf(await editor.picture(), [0.44, 0.49, 0.02, 0.02]))[0];
  await expect.poll(middle).toBeLessThan(55);
  // The stroke and the darkening are one step.
  await editor.undo.click();
  await expect.poll(middle).toBeGreaterThan(110);
  await editor.button('Redo').click();
  await expect.poll(middle).toBeLessThan(55);
});

test('the editor opens even if it is asked for while the library is still loading', async ({ page, editor }) => {
  await page.route('**/api/develop', async (route) => {
    if (route.request().postDataJSON()?.action === 'library') await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await editor.open('grey');
  await editor.set('Exposure', 1);
  await editor.expectSaved('grey').toEqual({ exposure: 1 });
});

test('edits survive a reload, even one straight after a change', async ({ page, editor }) => {
  await editor.open('grey');
  const before = await light(await editor.picture());
  await editor.set('Exposure', 1);
  await expect(editor.status).toHaveText('Saved here · not in your gallery yet');
  await editor.open('grey');
  await expect(editor.value('Exposure')).toHaveValue('+1.00');
  await expect.poll(async () => light(await editor.picture())).toBeGreaterThan(before + 30);
  // Edits save after a short pause. Leave before it is over.
  await editor.set('Contrast', 25);
  await page.reload();
  await editor.expectSaved('grey').toEqual({ exposure: 1, contrast: 25 });
});

test('an edit still on its way to Studio survives a reload', async ({ page, editor }) => {
  await slowSaves(page, 20000);
  await editor.open('grey');
  await editor.set('Exposure', 1);
  await expect(editor.status).toHaveText('Saving…');
  await page.waitForTimeout(700); // Longer than the pause before saving, so the request has begun.
  await expect(editor.status).toHaveText('Saving…');
  await page.reload();
  await editor.expectSaved('grey').toEqual({ exposure: 1 });
});

test('edits go on saving after a slow save and after Apply', async ({ page, editor }) => {
  await slowSaves(page, 900);
  await editor.open('grey');
  await editor.set('Exposure', 1);
  await page.waitForTimeout(700);
  await editor.set('Contrast', 10); // While the first save is still on its way.
  await editor.expectSaved('grey').toEqual({ exposure: 1, contrast: 10 });
  await page.waitForTimeout(500);
  await editor.set('Contrast', 20);
  await editor.expectSaved('grey').toEqual({ exposure: 1, contrast: 20 });
  await expect(editor.status).toHaveText('Saved here · not in your gallery yet');
  await editor.button('Apply to gallery').click();
  await expect(editor.status).toHaveText('Your gallery now shows this version');
  await editor.set('Contrast', 30);
  await editor.expectSaved('grey').toEqual({ exposure: 1, contrast: 30 });
});

test('Compare shows edits before they are applied, or even saved, and afterwards', async ({ page, editor, studio }) => {
  await slowSaves(page, 6000);
  await editor.open('grey');
  const frame = (name) => editor.dialog.locator('.wr-frame').getByRole('img', { name: name + '.jpg', exact: true });
  const shown = async (name) => light(await editor.imageOf(frame(name)));
  await editor.button('Compare').click();
  await expect(editor.dialog.locator('.wr-frame')).toHaveCount(2);
  await expect.poll(() => shown('grey')).toBeCloseTo(118, -0.5);
  await editor.button('Edit').first().click();
  await editor.set('Exposure', 1);
  await editor.button('Compare').click();
  await expect.poll(() => shown('grey')).toBeCloseTo(163, -1.2);
  expect(await editor.saved('grey')).toBeUndefined();
  // The gallery itself hasn't changed.
  expect(await light(studio.file('public/photography/demo/grey.jpg'))).toBeCloseTo(118, -0.5);
  await editor.button('Edit').first().click();
  await editor.button('Apply to gallery').click();
  await expect(editor.status).toHaveText('Your gallery now shows this version');
  await editor.button('Compare').click();
  await expect(frame('grey')).toHaveAttribute('src', /media/);
  await expect.poll(() => shown('grey')).toBeCloseTo(163, -1.2);
});

test('Match all checked photos gives them the look and keeps their own crop and masks', async ({ page, editor, studio }) => {
  const mask = { id: 'sky', type: 'linear', name: 'Sky', x1: 50, y1: 0, x2: 50, y2: 40, adjust: { exposure: -1 } };
  await studio.develop('draft', { key: studio.key('coffee'), recipe: { exposure: -2, clarity: 40, width: 50, height: 60, x: 20, y: 80, masks: [mask] } });
  await studio.develop('draft', { key: studio.key('corners'), recipe: { turn: 90 } });
  await editor.open('grey', 'Crop');
  await editor.button('1:1').click();
  await editor.tool('Edit').click();
  await editor.set('Exposure', 0.5);
  await editor.set('Contrast', 30);
  for (const name of ['grey', 'coffee', 'corners']) await page.getByRole('checkbox', { name: 'Select ' + name }).check();
  await editor.tool('Presets').click();
  await editor.button('Match all 3 checked photos').click();
  await expect(editor.status).toContainText('Pasted on 3 photos');
  const values = { exposure: 0.5, contrast: 30 };
  await editor.expectSaved('grey').toEqual({ ...values, width: near(66.667, 2) });
  await editor.expectSaved('coffee').toEqual({ ...values, width: 50, height: 60, x: 20, y: 80, masks: [mask] });
  await editor.expectSaved('corners').toEqual({ ...values, turn: 90 });
  expect(await editor.saved('seine')).toBeUndefined();
  await editor.photo('coffee').click();
  await editor.tool('Edit').click();
  await expect(editor.value('Contrast')).toHaveValue('+30');
});

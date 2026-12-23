import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import exifr from 'exifr/dist/full.esm.mjs';
import { recipe, renderPhoto, setUp } from '../lib/develop.mjs';
import { share, shared, toolFor } from '../lib/painting.mjs';
import { developRaw, developedPath, lookTable } from '../lib/raw.mjs';
import { GLOBAL, LOCAL, SHAPE, glsl, locate } from '../public/js/kernel.js';
import { autoTone, curveAt, dyeFor, fade, hueOf, look, mirror, neutralise, quarterTurn, reveal, shapeOf, wear } from '../public/js/develop.js';
import { Brush, rasterSize } from '../public/js/raster.js';
import { LOOKS } from '../public/js/looks.js';
import { Workroom, currentRender } from '../lib/workroom.mjs';
import { Store } from '../lib/store.mjs';
import { createDefaultAdapter } from '../lib/default-adapter.mjs';
import { PIPELINE_DEFAULTS } from '../lib/images.mjs';
import { writeSidecar } from '../lib/xmp.mjs';

const solid = (width, height, background) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const pixels = async (image) => (await image).raw().toBuffer({ resolveWithObject: true });

test('edits are bounded, keep only what changed, and never touch the original', async () => {
  const original = await solid(160, 80, '#839455');
  assert.deepEqual(recipe({ exposure: 0, contrast: '', shadows: null, flip: false, masks: [] }), {});
  assert.equal(recipe({ exposure: 99 }).exposure, 4);
  assert.equal(recipe({ exposure: Infinity }).exposure, undefined);
  assert.throws(() => recipe({ masks: [{ type: 'bad' }] }), /Unknown mask/);
  assert.throws(() => recipe({ masks: Array(9).fill({ type: 'linear' }) }), /up to 8/);
  const { data, info } = await pixels(renderPhoto(original, { turn: 90, width: 75, noise: 35, lens: 10, grain: 18, mono: true }, 0));
  assert.ok(info.height > info.width);
  assert.ok(Math.abs(data[0] - data[1]) <= 1);
  assert.equal((await sharp(original).metadata()).width, 160);
  const untouched = await pixels(renderPhoto(original, {}, 0));
  assert.deepEqual([...untouched.data.subarray(0, 3)], [0x83, 0x94, 0x55]);
});

test('exposure is measured in real stops and rolls off instead of clipping', async () => {
  const linear = (v) => ((v / 255 + 0.055) / 1.055) ** 2.4;
  const level = async (grey, exposure) => (await pixels(renderPhoto(await solid(32, 32, { r: grey, g: grey, b: grey }), { exposure }, 0))).data[0];
  assert.ok(Math.abs(Math.log2(linear(await level(60, 1)) / linear(60)) - 1) < 0.08);
  assert.ok(Math.abs(Math.log2(linear(await level(118, -1)) / linear(118)) + 1) < 0.15);
  const [cloud, bright] = [await level(200, 1), await level(230, 1)];
  assert.ok(cloud < bright && bright < 255, 'bright tones stay separate');
});

test('an edit looks the same at every size', async () => {
  // Stripes and blobs at several scales, so blurs, sharpening and masks all have something to act on.
  const [w, h] = [1500, 1000];
  const data = Buffer.alloc(w * h * 3);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 3) {
      const wave = Math.sin(x / 40) * Math.cos(y / 30) * 50 + Math.sin(x / 9) * 20;
      data[i] = 128 + wave;
      data[i + 1] = 120 + wave * 0.7;
      data[i + 2] = 110 - wave * 0.5;
    }
  const file = await sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  for (const edit of [
    { clarity: 70, texture: 40 }, { sharpen: 80 }, { noise: 70 }, { dehaze: 50, highlights: -60, shadows: 60 }, { straighten: 5, lens: 30, tiltV: 20 },
    { masks: [{ type: 'radial', rx: 20, ry: 15, adjust: { exposure: 1 } }, { type: 'brush', strokes: [{ size: 12, soft: 50, points: [[10, 10], [80, 30]] }], adjust: { exposure: -1 } }] },
  ]) {
    const small = await pixels(renderPhoto(file, edit, 600));
    const large = await sharp(await (await renderPhoto(file, edit, 0)).png().toBuffer()).resize(small.info.width, small.info.height, { fit: 'fill' }).raw().toBuffer();
    let off = 0;
    for (let i = 0; i < large.length; i++) off += Math.abs(large[i] - small.data[i]);
    assert.ok(off / large.length < 1.2, `${JSON.stringify(edit).slice(0, 60)} differs by ${(off / large.length).toFixed(2)} levels`);
  }
});

/** A smooth 16-bit ramp from black to white, as PNG. */
const ramp = (w, h) => {
  const data = Uint16Array.from({ length: w * h * 3 }, (_, i) => Math.round((((i / 3) | 0) % w) / (w - 1) * 65535));
  return sharp(data, { raw: { width: w, height: h, channels: 3 } }).toColourspace('rgb16').png().toBuffer();
};
const edit = { exposure: 0.6, highlights: -50, clarity: 40, sharpen: 60, grain: 30, vibrance: 30, masks: [{ type: 'linear', x1: 50, y1: 0, x2: 50, y2: 70, adjust: { exposure: -1 } }, { type: 'brush', strokes: [{ size: 20, soft: 50, points: [[20, 20], [70, 60]] }], adjust: { shadows: 50 } }] };

test('every core together paints exactly what one core paints, in 8 and 16 bits', async () => {
  const [w, h] = [900, 600];
  const photo = await sharp(Buffer.from({ length: w * h * 3 }, (_, i) => (i * 7919) % 251), { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  for (const [file, Kind] of [[photo, Uint8Array], [await ramp(w, h), Uint16Array]]) {
    const task = await setUp(file, edit, 0);
    const [alone, crew] = [0, 1].map(() => shared(w * h * 3, Kind));
    toolFor({ ...task, out: alone })(0, h);
    // Twice, because the workers stay on between photos.
    for (let i = 0; i < 2; i++) await share({ ...task, out: crew });
    assert.ok(Buffer.from(alone.buffer).equals(Buffer.from(crew.buffer)));
    assert.equal(task.pixels.constructor, Kind);
  }
});

test('16-bit photos keep smooth tones through strong edits', async () => {
  const file = await ramp(1200, 4);
  const tones = async (source) => {
    const { data } = await (await renderPhoto(source, { exposure: 4 }, 0)).raw().toBuffer({ resolveWithObject: true });
    return new Set(Array.from({ length: 60 }, (_, x) => data[x * 3])).size;
  };
  assert.ok((await tones(file)) > 3 * (await tones(await sharp(file).toColourspace('srgb').png().toBuffer())));
  const { data } = await (await renderPhoto(file, { exposure: 0.5 }, 0, '', {}, true)).raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
  assert.ok(new Set(new Uint16Array(data.buffer, data.byteOffset, 1200)).size > 256, 'and 16-bit exports keep them');
});

test('RAW files are developed in 16 bits with their camera details, or fall back', { skip: process.platform === 'win32' }, async (t) => {
  const table = lookTable();
  assert.ok(table.every((v, i) => !i || v >= table[i - 1]) && table[65535] < 65535, 'nothing the sensor saw is clipped');
  const root = mkdtempSync(join(tmpdir(), 'lusil-raw-'));
  t.after(() => {
    delete process.env.LUSIL_DARKTABLE;
    rmSync(root, { recursive: true });
  });
  // Stands in for darktable: copies a prepared picture to wherever it is asked to write.
  const picture = join(root, 'picture.png');
  process.env.LUSIL_DARKTABLE = join(root, 'darktable-cli');
  writeFileSync(process.env.LUSIL_DARKTABLE, `#!${process.execPath}\nrequire('node:fs').copyFileSync(${JSON.stringify(picture)}, process.argv[3]);\n`);
  chmodSync(process.env.LUSIL_DARKTABLE, 0o755);
  const file = join(root, 'frame.dng');
  writeFileSync(file, 'II*\0 not really a photograph');
  const steps = (...names) => `<x:xmpmeta xmlns:x="adobe:ns:meta/">${names.map((name) => `<li darktable:operation="${name}" darktable:enabled="1"/>`).join('')}</x:xmpmeta>`;
  const draw = async (...names) => sharp(await ramp(320, 40)).withExif({ IFD0: { Make: 'Test', Orientation: '6' } }).withXmp(steps(...names)).toColourspace('rgb16').png().toFile(picture);
  await draw('demosaic', 'colorin', 'exposure', 'filmicrgb');
  await assert.rejects(developRaw(file, 'one', root), /plain 16 bits/, 'a picture with its own tone curve is refused');
  await draw('demosaic', 'colorin');
  const jpeg = await developRaw(file, 'one', root, { jpeg: true });
  assert.equal((await sharp(developedPath(root, 'one')).metadata()).depth, 'ushort');
  assert.equal((await exifr.parse(jpeg)).Make, 'Test');
  assert.equal((await sharp(jpeg).metadata()).orientation, 1);
  const [flat, deep] = [await pixels(sharp(jpeg)), await pixels(renderPhoto(developedPath(root, 'one'), {}, 0))];
  assert.ok(flat.data.every((v, i) => Math.abs(v - deep.data[i]) <= 3), 'the JPEG looks like the 16-bit picture');
  await sharp(picture).toColourspace('srgb').png().toFile(join(root, 'flat.png'));
  writeFileSync(picture, readFileSync(join(root, 'flat.png')));
  await assert.rejects(developRaw(file, 'two', root), /16 bits/);
  assert.ok(!existsSync(developedPath(root, 'two')));
  writeFileSync(file, 'not a RAW file');
  await assert.rejects(developRaw(file, 'three', root), /Unrecognised/);
});

test('the preview shader and the export loop are built from the same source', () => {
  const shader = glsl();
  assert.ok(!/\b(let|const|=>)\b/.test(shader), 'no JavaScript in the shader');
  // Every setting the shader declares must be one the shared maths or the shader itself reads.
  for (const name of [...SHAPE, ...GLOBAL, ...LOCAL]) assert.ok(shader.split(new RegExp(`\\b${name}\\b`)).length > 2, name + ' is used');
  // Whole numbers would compile in JavaScript and fail in GLSL.
  const maths = shader.slice(shader.indexOf('float y0'), shader.indexOf('vec3 done'));
  assert.deepEqual(maths.match(/(?<![\w.])\d+(?![\w.])/g), null);
  // Finished files use the same maths, on exact pixels instead of a zoomed picture.
  const exact = glsl(true);
  assert.equal(exact.slice(exact.indexOf('float y0'), exact.indexOf('vec3 done')), maths);
  assert.ok(exact.includes('texelFetch(framed') && !shader.includes('texelFetch'));
});

test('framing maps back and forth, and flips and turns keep the crop on its subject', async () => {
  for (const r of [{}, { turn: 90, flop: true, width: 60, x: 10 }, { straighten: 7, tiltV: 40, lens: -50, height: 70, y: 90 }]) {
    const shape = shapeOf(r, 300, 200);
    for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.9, 0.7]]) {
      const [x, y] = locate(shape, u, v);
      assert.ok(x >= -1e-6 && x <= 1 + 1e-6 && y >= -1e-6 && y <= 1 + 1e-6, 'no empty corners');
      const back = reveal(shape, x * 100, y * 100);
      assert.ok(Math.hypot(back[0] - u, back[1] - v) < 1e-4);
    }
  }
  const crop = { width: 30, height: 40, x: 20, y: 80 };
  const centre = (r) => locate(shapeOf(r, 300, 200), 0.5, 0.5);
  for (const next of [quarterTurn(crop), mirror(crop, 'flop'), mirror(crop, 'flip'), quarterTurn({ ...crop, ...mirror(crop, 'flop') })]) {
    const moved = centre({ ...crop, ...next });
    assert.ok(Math.hypot(moved[0] - centre(crop)[0], moved[1] - centre(crop)[1]) < 1e-6);
  }
});

test('each mask changes only its own part of the photo', async () => {
  const grey = await solid(200, 100, '#808080');
  const at = async (mask, points) => {
    const { data } = await pixels(renderPhoto(grey, { masks: [{ adjust: { exposure: 1 }, ...mask }] }, 0));
    return points.map(([x, y]) => data[(y * 200 + x) * 3]);
  };
  const [top, bottom] = await at({ type: 'linear', x1: 50, y1: 20, x2: 50, y2: 60 }, [[100, 5], [100, 95]]);
  assert.ok(top > 165 && Math.abs(bottom - 128) <= 1);
  const [inside, outside] = await at({ type: 'radial', x: 50, y: 50, rx: 10, ry: 10, feather: 20 }, [[100, 50], [150, 50]]);
  assert.ok(inside > 165 && Math.abs(outside - 128) <= 1);
  const [flipped] = await at({ type: 'radial', x: 50, y: 50, rx: 10, ry: 10, feather: 20, invert: true }, [[100, 50]]);
  assert.ok(Math.abs(flipped - 128) <= 1);
  const [light] = await at({ type: 'light', from: 0, to: 20, feather: 5 }, [[10, 10]]);
  assert.ok(Math.abs(light - 128) <= 1, 'mid grey is outside a shadow range');
  const [off] = await at({ type: 'linear', off: true }, [[100, 5]]);
  assert.equal(off, 128);
});

test('a mask can change a colour, and keeps its light and shade', async () => {
  // Folded red cloth: the same red, twice as bright at the top as at the bottom, beside skin and grey.
  const colours = { lit: [180, 50, 40], shade: [90, 25, 20], skin: [170, 100, 45], grey: [90, 90, 90] };
  const [width, height] = [400, 200];
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 3) raw.set(x < 200 ? (y < 100 ? colours.lit : colours.shade) : y < 100 ? colours.skin : colours.grey, i);
  const cloth = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const paint = async (mask) => {
    const { data } = await pixels(renderPhoto(cloth, { masks: [{ type: 'brush', strokes: [{ size: 200, soft: 0, points: [[25, 50]] }], ...mask }] }, 0));
    return (x, y) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  };
  const blue = [42, 98, 196];
  const dye = dyeFor(blue.map((v) => v / 255), hueOf(colours.lit.map((v) => v / 255)).light);
  const at = await paint({ dye });
  at(50, 50).forEach((v, i) => assert.ok(Math.abs(v - blue[i]) <= 6, 'the colour chosen, where it is lit: ' + at(50, 50)));
  const [lit, shade] = [at(50, 50), at(50, 150)].map((rgb) => hueOf(rgb.map((v) => v / 255)));
  assert.ok(Math.abs(lit.hue - shade.hue) < 4 && shade.light < lit.light * 0.75, 'the folds are still there');

  // Strength mixes the two colours, and past 100% changes nothing more.
  const half = (await paint({ dye, amount: 50 }))(50, 50);
  assert.ok(half[0] > 60 && half[0] < 160 && half[2] > 60 && half[2] < 160);
  assert.deepEqual((await paint({ dye, amount: 200 }))(50, 50), at(50, 50));
  const turned = hueOf((await paint({ adjust: { hue: 90 } }))(50, 50).map((v) => v / 255));
  const before = hueOf(colours.lit.map((v) => v / 255));
  assert.ok(Math.abs(turned.hue - before.hue - 90) < 4 && Math.abs(turned.light - before.light) < 0.02);

  // Masks that overlap add up, but never to a stronger colour than was there.
  const brush = { type: 'brush', strokes: [{ size: 200, soft: 0, points: [[25, 50]] }], adjust: { hue: 90 } };
  const twice = await pixels(renderPhoto(cloth, { masks: [brush, brush] }, 0));
  assert.ok(hueOf([...twice.data.subarray(0, 3)].map((v) => v / 255)).chroma < before.chroma * 1.03);
  const same = { type: 'brush', strokes: [{ size: 200, soft: 0, points: [[25, 50]] }], dye };
  const both = await pixels(renderPhoto(cloth, { masks: [same, same] }, 0));
  both.data.subarray(0, 3).forEach((v, i) => assert.ok(Math.abs(v - at(0, 0)[i]) <= 1, 'the same colour twice is that colour'));
});

test('a new colour covers the old one just past the edge, but nothing else there', async () => {
  const [width, height] = [600, 300];
  /** Something `inside` that ends at x = 300, though its selection ends at `to`, with something else on the upper and lower half beyond it. */
  const paint = async (inside, upper, lower, to, dye = [261, 75, 0]) => {
    const raw = Buffer.alloc(width * height * 3);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 3) raw.set(x < 300 ? inside : y < 150 ? upper : lower, i);
    const photo = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const map = Buffer.from(Uint8Array.from({ length: 1024 * 512 }, (_, i) => (((i % 1024) + 0.5) / 1024 < to / 600 ? 255 : 0)));
    const { data } = await pixels(renderPhoto(photo, { masks: [{ type: 'object', points: [[25, 50, 1, 0]], dye }] }, 0, undefined, { object: async () => ({ data: map, width: 1024, height: 512 }) }));
    return (x, row) => [...data.subarray((row * width + x) * 3, (row * width + x) * 3 + 3)];
  };
  const same = (a, b, why) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= 1, why + ': ' + a + ' for ' + b));
  const [red, skin, jacket] = [[180, 50, 40], [170, 100, 45], [30, 28, 30]];
  const cloth = await paint(red, skin, jacket, 297);
  for (const row of [75, 225]) {
    for (const x of [297, 298]) assert.ok(cloth(x, row)[2] > cloth(x, row)[0] + 60, 'no rim of red: ' + cloth(x, row));
    for (const x of [301, 303, 400]) same(cloth(x, row), row < 150 ? skin : jacket, 'skin and jacket stay');
  }
  // A grey cable car has a little of the sky's blue in it, and of the blue in the shadows below.
  const [car, sky, shadow] = [[120, 132, 155], [20, 90, 180], [38, 44, 60]];
  for (const to of [297, 300]) {
    const cabin = await paint(car, sky, shadow, to, [145, 73, 30]);
    const [r, g, b] = cabin(200, 75);
    assert.ok(g > r + 40 && g > b + 40, 'the cabin is green');
    for (const x of [301, 302, 304, 400]) same(cabin(x, 75), sky, 'the sky stays'), same(cabin(x, 225), shadow, 'the shadows stay');
  }
});

test('live painting draws exactly what a finished stroke draws', () => {
  const live = new Brush(300, 200);
  const done = [{ size: 12, soft: 40, points: [[10, 10], [50, 60]] }];
  let stroke = { size: 9, soft: 70, erase: true, points: [[20, 20]] };
  live.update([...done, stroke]);
  for (let i = 1; i < 20; i++) {
    stroke = { ...stroke, points: [...stroke.points, [20 + i * 2, 20 + i]] };
    live.update([...done, stroke]);
  }
  assert.deepEqual(live.update([...done, stroke]), new Brush(300, 200).update([...done, stroke]));
  assert.deepEqual(live.update(done), new Brush(300, 200).update(done), 'undo repaints');
});

test('strokes go over what was selected, and stay when that changes', () => {
  const [w, h] = rasterSize(300, 200);
  const half = (left) => Uint8Array.from({ length: w * h }, (_, i) => (i % w < w / 2 === left ? 255 : 0));
  const at = (map, x, y) => map[Math.floor((y / 100) * h) * w + Math.floor((x / 100) * w)];
  const strokes = [{ size: 8, soft: 0, points: [[75, 30]] }, { size: 8, soft: 0, erase: true, points: [[25, 30]] }];
  const live = new Brush(300, 200);
  const seen = (map) => [at(map, 75, 30), at(map, 25, 30), at(map, 25, 80), at(map, 75, 80)];
  assert.deepEqual(live.update([], half(true)), half(true), 'exactly the selection until something is painted');
  assert.deepEqual(seen(live.update(strokes, half(true))), [255, 0, 255, 0]);
  assert.deepEqual(seen(live.update(strokes, half(false))), [255, 0, 0, 255], 'another selection under the same strokes');
  assert.deepEqual(seen(live.update(strokes.slice(0, 1), half(true))), [255, 255, 255, 0], 'undo gives back what was erased');
  assert.deepEqual(seen(live.update(strokes)), [255, 0, 0, 0], 'and without a selection only the strokes are left');
});

test('Auto lifts dark photos, calms bright ones and neutral picks go grey', async () => {
  assert.ok(autoTone({ levels: [0.01, 0.04, 0.12, 0.25, 0.32], chroma: 0.1 }).exposure > 1);
  assert.ok(autoTone({ levels: [0.3, 0.6, 0.85, 0.97, 1], chroma: 0.1 }).exposure < 0);
  const cast = [0.55, 0.5, 0.4];
  const file = await solid(16, 16, { r: 140, g: 128, b: 102 });
  const { data } = await pixels(renderPhoto(file, neutralise(cast), 0));
  assert.ok(Math.max(...data.subarray(0, 3)) - Math.min(...data.subarray(0, 3)) <= 3);
});

test('a look leaves framing and masks alone, and can be faded', () => {
  const own = recipe({ width: 50, exposure: 1, masks: [{ id: 'a', type: 'linear' }] });
  const worn = recipe(wear(own, look(recipe({ contrast: 20, width: 80 }))));
  assert.equal(worn.width, 50);
  assert.equal(worn.exposure, undefined);
  assert.equal(worn.contrast, 20);
  assert.equal(worn.masks.length, 1);
  assert.equal(fade({ contrast: 20, mono: true }, 0.5).contrast, 10);
  for (const { name, recipe: values } of LOOKS) assert.deepEqual(look(recipe(values)), look(recipe(recipe(values))), name);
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
    // One confirmed name on the left of the frame, and a rejected match on the right.
    faceLabels: { [key]: [{ box: { x: 0.1, y: 0.4, w: 0.1, h: 0.2 }, person: 'Ada' }, { box: { x: 0.8, y: 0.4, w: 0.1, h: 0.2 }, not: ['Ada'] }] },
    studio: { people: { ada: { cover: { key, box: { x: 0.1, y: 0.4, w: 0.1, h: 0.2 } } } } },
    moveFaces: Store.prototype.moveFaces,
    saveFaceLabels() {},
    saveStudio() {},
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
  // Edits save themselves without touching the gallery, and applying clears them.
  const before = adapter.outputs(rel).map((path) => readFileSync(path));
  await call('draft', { recipe: { exposure: 1 } });
  assert.deepEqual((await call('info')).draft.recipe, { exposure: 1, v: 1 });
  assert.deepEqual(work.edits([key, 'gone']), { [key]: 'draft' });
  assert.equal(currentRender(config, rel), undefined);
  assert.deepEqual(adapter.outputs(rel).map((path) => readFileSync(path)), before);
  await call('draft', { recipe: null });
  assert.equal((await call('info')).draft, undefined);
  await call('draft', { recipe: { exposure: 1 } });
  await call('apply', { recipe: { width: 50, exposure: 1 } });
  assert.equal((await call('info')).draft, undefined);
  assert.deepEqual(work.edits([key]), { [key]: 'edited' });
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
  // Names stay on their faces through a crop and a flip, and come back when the photo is restored.
  const placed = () => store.faceLabels[key].map((label) => label.box);
  const faces = [{ x: 0.1, y: 0.4, w: 0.1, h: 0.2 }, { x: 0.8, y: 0.4, w: 0.1, h: 0.2 }];
  assert.deepEqual(placed()[0], { x: -0.3, y: 0.4, w: 0.2, h: 0.2 });
  await call('apply', { recipe: { flop: true } });
  assert.deepEqual(placed(), [faces[1], faces[0]]);
  assert.deepEqual(store.studio.people.ada.cover.box, faces[1]);
  assert.equal(store.faceLabels[key][0].person, 'Ada');
  await call('apply', { reset: true });
  assert.equal(currentRender(config, rel), undefined);
  assert.equal((await adapter.describe(rel)).fileWidth, 320);
  assert.deepEqual(placed(), faces);
  assert.deepEqual(store.studio.people.ada.cover.box, faces[0]);
  assert.deepEqual(readFileSync(path), original);
  await assert.rejects(call('preview', { source: 'missing' }));
  const saved = adapter.outputs(rel).map((path) => readFileSync(path));
  const process = adapter.processOriginal;
  adapter.processOriginal = async (...args) => {
    await process(...args);
    throw Error('Simulated processing failure');
  };
  await assert.rejects(call('apply', { recipe: { mono: true, turn: 90 } }), /Simulated/);
  assert.deepEqual(placed(), faces);
  assert.deepEqual(
    adapter.outputs(rel).map((path) => readFileSync(path)),
    saved
  );
  assert.equal(currentRender(config, rel), undefined);
  adapter.processOriginal = process;
  store.refreshGit = () => {
    throw Error('Simulated late failure');
  };
  await assert.rejects(call('apply', { recipe: { turn: 90 } }), /late/);
  assert.deepEqual(placed(), faces);
  store.refreshGit = () => {};
  const alternate = await sharp(original).resize(180).jpeg().toBuffer();
  const url = new URL('http://localhost/?name=alternate.jpg');
  url.searchParams.set('key', key);
  const added = await work.upload([alternate], url);
  await call('apply', { source: added.id });
  assert.equal((await adapter.describe(rel)).fileWidth, 180);
  assert.deepEqual(readFileSync(path), original);
  // The editor may paint the finished file. Studio uses it only for the same photo, edit and size, and only if it is right.
  const strong = { exposure: 1, clarity: 30 };
  const plain = await call('export', { recipe: strong, profile: 'full' });
  const frame = async () => {
    const { parts } = await call('frame', { recipe: strong, use: 'full' });
    return { ...JSON.parse(parts[1]), pixels: new Uint8Array(parts[2]), softened: new Uint8Array(parts[4]) };
  };
  const send = (ticket, bytes) => work.painted(Readable.from([bytes]), ticket);
  let asked = await frame();
  assert.deepEqual([asked.width, asked.height], [320, 240]);
  assert.equal((await send(asked.ticket, Buffer.alloc(320 * 240 * 4))).match, false);
  assert.deepEqual(await call('export', { recipe: strong, profile: 'full' }), plain);
  asked = await frame();
  await assert.rejects(send(asked.ticket, Buffer.alloc(8)), /size/);
  await assert.rejects(send(asked.ticket, Buffer.alloc(320 * 240 * 4 + 1)), /size/);
  const right = await sharp(await (await renderPhoto(path, strong, 0)).png().toBuffer()).ensureAlpha().raw().toBuffer();
  assert.deepEqual(await send(asked.ticket, right), { match: true, difference: 0 });
  assert.deepEqual(await call('export', { recipe: strong, profile: 'full' }), plain);
  await assert.rejects(send(asked.ticket, right), /no longer/);
  assert.deepEqual(await call('frame', { recipe: {}, use: 'full' }), { ready: true });
  assert.equal((await sharp(await call('export', { recipe: strong, profile: 'tiff' })).metadata()).depth, 'ushort');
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

test('library modes use the selected frames, retain grid order and follow the active photo', async () => {
  const { frames, matches, stacksByPhoto } = await import('../public/js/library-tools.js');
  const photos = Array.from({ length: 8 }, (_, i) => ({ key: String(i), rating: i % 6, iso: 400 }));
  assert.deepEqual(frames(photos, ['4', '1'], photos[4], 'Compare'), [photos[1], photos[4]]);
  assert.deepEqual(frames(photos, [], photos[7], 'Survey'), [...photos.slice(0, 5), photos[7]]);
  assert.deepEqual(frames(photos, ['2', '3'], photos[3], 'Edit'), [photos[3]]);
  assert.ok(matches(photos[4], { iso: '400', rating: '3', label: 'Red' }, 'Red'));
  assert.ok(!matches(photos[1], { rating: '3' }, 'Red'));
  const stacks = stacksByPhoto([{ kind: 'Stack', keys: ['removed', '4', '1'] }], photos);
  assert.deepEqual(stacks.get('4').keys, ['4', '1']);
});

test('crop handles use source percentages and stay on the image',async()=>{
 const {box,resize}=await import('../public/js/geometry.js');
 const crop=resize(box({}),'nw',25,20);
 assert.deepEqual(box(crop),[25,20,75,80]);
 assert.deepEqual(box(resize(box(crop),'move',-200,200)),[0,20,75,80]);
 const file=await sharp({create:{width:200,height:100,channels:3,background:'#777'}}).jpeg().toBuffer();
 const meta=await (await renderPhoto(file,crop,0)).metadata();
 assert.equal(meta.width,150);assert.equal(meta.height,80);
});

test('a locked crop keeps its proportions and stays in the frame', async () => {
  const { box, resize } = await import('../public/js/geometry.js');
  for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'])
    for (const [dx, dy] of [[-30, -30], [25, 10], [90, -90]]) {
      const [x, y, w, h] = box(resize([20, 30, 40, 20], handle, dx, dy, 2));
      assert.ok(Math.abs(w / h - 2) < 1e-6, handle);
      assert.ok(x >= -1e-6 && y >= -1e-6 && x + w <= 100 + 1e-6 && y + h <= 100 + 1e-6, handle);
    }
});

test('brush, erase and curves change the saved pixels', async () => {
  const file = await solid(200, 100, '#808080');
  const strokes = [{ size: 12, soft: 0, points: [[20, 50], [80, 50]] }, { size: 5, soft: 0, erase: true, points: [[50, 20], [50, 80]] }];
  const { data } = await pixels(renderPhoto(file, { masks: [{ type: 'brush', strokes, adjust: { exposure: 1 } }] }, 0));
  const pixel = (x, y) => data[(y * 200 + x) * 3];
  assert.ok(pixel(70, 50) > 165);
  assert.equal(pixel(100, 50), pixel(0, 0));
  const out = await pixels(renderPhoto(file, { curves: { rgb: [[0, 0], [50, 70], [100, 100]] } }, 0));
  assert.ok(out.data[0] >= 177 && out.data[0] <= 181);
  assert.throws(() => recipe({ curves: { rgb: [[0, 0], [0, 2], [100, 100]] } }), /Invalid curve/);
  const smooth = curveAt([[0, 0], [30, 60], [60, 62], [100, 100]]);
  for (let x = 1; x <= 100; x++) assert.ok(smooth(x) >= smooth(x - 1), 'never dips');
});

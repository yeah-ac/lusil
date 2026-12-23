/** Click to select. A stand-in answers for the model, so these need no download. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { LOW, closeUp, enlarge, match, place, select, within } from '../lib/object-clicks.mjs';
import { settle } from '../lib/object-doubts.mjs';
import { followEdges, steady, studyEdges, toEdges } from '../lib/object-edges.mjs';
import { installObjects, objectsInstalled, objectsPath } from '../lib/objects.mjs';
import { recipe } from '../lib/develop.mjs';
import { Workroom, workingDir } from '../lib/workroom.mjs';
import { createDefaultAdapter } from '../lib/default-adapter.mjs';
import { PIPELINE_DEFAULTS } from '../lib/images.mjs';
import { unpack } from '../public/js/renderer.js';

/** A map that is sure (±8) about a box of percentages, or as unsure as `strength` says. */
const box = (x1, y1, x2, y2, strength = 8) => Float32Array.from({ length: LOW * LOW }, (_, i) => {
  const [x, y] = [((i % LOW) * 100) / LOW, (Math.floor(i / LOW) * 100) / LOW];
  return x >= x1 && x < x2 && y >= y1 && y < y2 ? strength : -strength;
});
const draw = async (map) => enlarge(map, LOW, LOW);
const at = (map, x, y) => map[Math.floor((y / 100) * LOW) * LOW + Math.floor((x / 100) * LOW)] > 127;
const person = (x) => ({ whole: box(x, 20, x + 20, 90), hat: box(x, 20, x + 20, 30), shirt: box(x, 30, x + 20, 60) });
const [ada, leo] = [person(10), person(60)];
/** Two people, each with a hat (y 20–30) and a shirt (30–60), under a sky nothing else is in. */
const scene = async ([x, y]) => {
  const who = x < 50 ? ada : leo;
  if (y < 20) return { maps: [box(0, 0, 100, 100, 0.4), box(0, 0, 5, 5), box(0, 0, 100, 20)], scores: [0.02, 0.1, 0.9] };
  // The model gives whole people low scores.
  return { maps: [who.whole, who.hat, y < 30 ? who.hat : who.shirt], scores: [0.05, 0.6, 0.9] };
};

test('one click takes the whole person, but never a vague guess', async () => {
  const one = await select([[20, 45, 1]], scene, draw, LOW);
  assert.deepEqual(one.clicks, [[20, 45, 1, 0]]);
  assert.ok(at(one.map, 20, 25) && at(one.map, 20, 80) && !at(one.map, 70, 45));
  const sky = await select([[50, 10, 1]], scene, draw, LOW);
  assert.deepEqual(sky.clicks, [[50, 10, 1, 2]]);
  assert.ok(at(sky.map, 90, 10) && !at(sky.map, 90, 45));
});

test('adding keeps everything already selected, and taking away removes only what was clicked', async () => {
  const { clicks, map } = await select([[20, 45, 1], [70, 45, 1], [20, 25, 0]], scene, draw, LOW);
  assert.ok(at(map, 70, 25) && at(map, 70, 80), 'the second person');
  assert.ok(at(map, 20, 45) && at(map, 20, 80), 'the first person, without the hat');
  assert.ok(!at(map, 20, 25), 'the hat');
  // The answers are written down, so the same clicks give the same selection whatever the model scores next.
  const later = async (click) => ({ ...(await scene(click)), scores: [0.9, 0.1, 0.2] });
  const again = await select(clicks, later, draw, LOW);
  assert.deepEqual(again.clicks, clicks);
  assert.deepEqual(again.map, map);
  // In order: something taken away can be added back.
  assert.ok(at((await select([...clicks, [20, 25, 1, 1]], scene, draw, LOW)).map, 20, 25));
  assert.ok((await select([[20, 25, 0]], scene, draw, LOW)).map.every((v) => v === 0), 'nothing to take away from');
});

test('taking something away leaves no thin line around it', async () => {
  const [whole, shirt] = [box(20, 20, 60, 80), box(21, 30, 59.2, 60)]; // The shirt's outline falls just short of the person's.
  const { map } = await select([[40, 40, 1, 0], [40, 40, 0, 1]], async () => ({ maps: [whole, shirt], scores: [1, 1] }), draw, LOW);
  assert.ok(!at(map, 20.5, 45) && !at(map, 59.6, 45) && !at(map, 40, 45), 'beside the shirt');
  assert.ok(at(map, 40, 28) && at(map, 40, 62) && at(map, 21, 70) && at(map, 59, 25), 'the rest');
});

test('taking away starts with the smallest thing there, and never takes all that was added', async () => {
  // A watch strap with a loop round it. Of the three answers for the loop, two are nearly all of the strap.
  const [strap, loop] = [box(40, 20, 60, 80), box(38, 50, 62, 54)];
  const almost = strap.map((v, i) => (Math.floor(i / LOW) < 0.3 * LOW ? -2.6 : v)); // It just misses the click on the strap.
  const answers = { maps: [strap, loop, almost], scores: [0.4, 0.31, 0.44] };
  const ask = async ([, y]) => (y === 25 ? { maps: [strap, strap, strap], scores: [1, 1, 1] } : answers);
  const { clicks, map } = await select([[50, 25, 1, 2], [50, 52, 0]], ask, draw, LOW);
  assert.deepEqual(clicks[1], [50, 52, 0, 1]);
  assert.ok(!at(map, 50, 52) && at(map, 50, 25) && at(map, 50, 45) && at(map, 50, 70), 'only the loop goes');

  // A small thing without a real outline is a guess, so the next size up is better.
  const vague = { maps: [strap, box(48, 50, 52, 54, 0.4), loop], scores: [0.9, 0.9, 0.1] };
  assert.deepEqual((await select([[50, 25, 1, 0], [50, 52, 0]], async ([, y]) => (y === 25 ? { maps: [strap, strap, strap], scores: [1, 1, 1] } : vague), draw, LOW)).clicks[1], [50, 52, 0, 2]);

  // Drawn closely, the smallest turns out to have the strap in it after all. Then something else has to do.
  const closely = async (found, [, , which]) => draw(which === 1 ? strap : found);
  const other = box(38, 50, 62, 60);
  const next = await select([[50, 25, 1, 0], [50, 52, 0]], async ([, y]) => (y === 25 ? { maps: [strap, strap, strap], scores: [1, 1, 1] } : { maps: [strap, loop, other], scores: [1, 1, 1] }), closely, LOW);
  assert.deepEqual(next.clicks[1], [50, 52, 0, 2]);
  assert.ok(at(next.map, 50, 25) && !at(next.map, 50, 52));

  // A person clicked on the shirt, and then the shirt taken away: it goes, though the first click was on it.
  const both = async () => ({ maps: [ada.whole, box(12, 40, 18, 50, 0.4), ada.shirt], scores: [0.1, 0.5, 0.9] });
  const undressed = await select([[20, 50, 1, 0], [20, 40, 0]], both, draw, LOW);
  assert.deepEqual(undressed.clicks[1], [20, 40, 0, 2]);
  assert.ok(!at(undressed.map, 20, 50) && !at(undressed.map, 20, 40) && at(undressed.map, 20, 25) && at(undressed.map, 20, 80));

  // The smallest is no use if the model hardly believes in it, beside something it is sure of.
  const scarf = (score) => async ([, y]) => (y > 60 ? { maps: [ada.whole, ada.whole, ada.whole], scores: [1, 1, 1] } : { maps: [ada.whole, box(10, 30, 14, 60), ada.shirt], scores: [0.1, score, 0.9] });
  for (const [score, chosen] of [[0.2, 2], [0.5, 1]]) assert.equal((await select([[20, 80, 1, 0], [12, 40, 0]], scarf(score), draw, LOW)).clicks[1][3], chosen);

  // Where nothing would be left, even if that is asked for by name, what is nearer to the first click stays.
  for (const clicks of [[[50, 25, 1, 1], [50, 65, 0, 0]], [[50, 25, 1, 1], [50, 65, 0]]]) {
    const same = async () => ({ maps: [strap, strap, strap], scores: [1, 1, 1] });
    const { clicks: written, map: rest } = await select(clicks, same, draw, LOW);
    assert.ok(at(rest, 50, 25) && at(rest, 50, 40) && !at(rest, 50, 50) && !at(rest, 50, 65), JSON.stringify(clicks));
    assert.deepEqual((await select(written, same, draw, LOW)).map, rest);
  }
});

test('a part the model does not know by itself is told apart from what was added', async () => {
  // Glasses with a frame along the top. Whatever the click on the frame gives, there is lens in it.
  const [glasses, lens] = [box(20, 40, 80, 60), box(20, 44, 80, 60)];
  const ask = async ([, y]) => ({ maps: [box(0, 0, 100, 100), box(40, 40, 80, 60), glasses], scores: y > 44 ? [0.1, 0.2, 0.9] : [0.1, 0.5, 0.9] });
  const clicks = [[60, 50, 1, 2], [70, 42, 0]];
  const asked = [];
  // The answer is about a frame of the photo: 10–90% across and 30–70% down, so its middle is the photo's.
  const frame = [0.1, 0.3, 0.9, 0.7];
  const about = (scores) => async (click, added) => {
    asked.push([click, added.map(([x, y]) => [x, y])]);
    return { frame, scores, maps: [box(0, 0, 100, 100), box(12.5, 25, 87.5, 35), box(12.5, 25, 87.5, 75)] };
  };
  const finish = async (map, click, { frame: from }) => {
    if (!from) return draw(map);
    assert.equal(from, frame);
    const [left, top, right, bottom] = from.map((v) => Math.round(v * LOW));
    return place(enlarge(map, right - left, bottom - top), 1, [left, top, right, bottom], LOW, LOW);
  };
  const { clicks: settled, map } = await select(clicks, ask, finish, LOW, about([0.1, 0.8, 0.6]));
  assert.deepEqual(asked, [[[70, 42], [[60, 50]]]], 'only asked about what is taken away, with what must stay');
  assert.deepEqual(settled[1], [70, 42, 0, 1]);
  assert.ok(!at(map, 70, 42) && !at(map, 25, 42), 'the frame goes');
  assert.ok(at(map, 60, 50) && at(map, 25, 50) && at(map, 78, 58), 'the lens stays');
  assert.deepEqual((await select(settled, ask, finish, LOW, about([0.1, 0.8, 0.6]))).map, map, 'the same clicks give the same selection');

  // An answer the model has no faith in, or a vague one, is worse than what it gives without being told.
  const known = async ([, y]) => (y > 44 ? ask([0, y]) : { maps: [glasses, box(20, 40, 80, 44), glasses], scores: [0.1, 0.9, 0.9] });
  const plain = await select(clicks, known, finish, LOW, about([0.1, 0.05, 0.05]));
  assert.ok(at(plain.map, 60, 50) && !at(plain.map, 70, 42));
  const vague = async () => ({ frame, scores: [0.1, 0.9, 0.1], maps: [box(0, 0, 100, 100), box(12.5, 25, 87.5, 35, 0.4), box(0, 0, 100, 100)] });
  assert.deepEqual((await select(clicks, known, finish, LOW, vague)).map, plain.map);

  assert.deepEqual(within([[50, 50], [10, 30], [5, 50]], frame).map((click) => click.map(Math.round)), [[50, 50], [0, 0]], 'clicks outside the frame are left out');
});

test('broad doubts are settled by what the model was sure of, and everything else stays', async () => {
  // Sky down to 40%, rock from 60%. Between them are cloud on the left and snow on the right, and the model can't tell.
  const spot = (i) => [((i % LOW) + 0.5) / LOW, (Math.floor(i / LOW) + 0.5) / LOW];
  const unsure = Float32Array.from({ length: LOW * LOW }, (_, i) => (spot(i)[1] < 0.4 ? 8 : spot(i)[1] > 0.6 ? -8 : 0.3));
  // Asked again it knows, but says so faintly and too low.
  const faint = unsure.map((v, i) => (Math.abs(v) < 1 ? (spot(i)[0] < 0.5 ? 0.5 : -1.5) : v > 0 ? 1 : -2));
  let hints;
  const settled = await settle(unsure, [0.9, 0.1], async (points) => {
    hints = points;
    return [faint, faint, faint];
  });
  const [cloud, snow, sky, rock] = [[0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].map(([x, y]) => Math.floor(y * LOW) * LOW + Math.floor(x * LOW));
  assert.ok(settled[cloud] > 1.5 && settled[snow] < -1.5, `cloud ${settled[cloud]}, snow ${settled[snow]}`);
  assert.ok(settled[sky] >= 8 && settled[rock] <= -8, 'what was sure stays sure');
  assert.deepEqual(hints[0], [0.9, 0.1, 1], 'the click itself comes first');
  assert.ok(hints.length === 7 && hints.every(([, y, keep]) => (keep ? y < 0.4 : y > 0.6)), 'then spots it was sure about');

  // Nothing to settle: the model isn't even asked.
  const never = async () => assert.fail('asked');
  const clear = box(30, 30, 60, 60);
  assert.equal(await settle(clear, [0.4, 0.4], never), clear);
  const guess = box(0, 0, 100, 100, 0.4);
  assert.equal(await settle(guess, [0.4, 0.4], never), guess);
});

test('parts join without a seam, soft edges stay soft and faint guesses go', async () => {
  const edge = (from) => Float32Array.from({ length: LOW * LOW }, (_, i) => (from ? 1 : -1) * ((i % LOW) - 127.5) / 2);
  const both = await select([[20, 50, 1, 0], [80, 50, 1, 0]], async ([x]) => ({ maps: [edge(x > 50)], scores: [1] }), async (map) => enlarge(map, 512, 256), 512);
  const row = both.map.subarray(512 * 128, 512 * 129);
  assert.ok(row.every((v) => v > 230), 'no line where two parts meet');
  const soft = enlarge(edge(true), 512, 256).subarray(0, 512);
  assert.ok(new Set(soft).size > 6 && soft[0] === 0 && soft[511] === 255);
  assert.ok(enlarge(new Float32Array(LOW * LOW).fill(-1.5), 64, 64).every((v) => v === 0));
});

test('small things are looked at again, closer', () => {
  const small = box(40, 40, 50, 60);
  small[0] = 8; // A speck in the corner.
  const { box: around, frame } = closeUp(small, 1024, 683);
  around.forEach((v, k) => assert.ok(Math.abs(v - [0.4, 0.4, 0.5, 0.6][k]) < 0.01));
  assert.ok(frame[0] > 0.35 && frame[0] < 0.4 && frame[3] > 0.6 && frame[3] < 0.66, 'with a little room');
  frame.forEach((v, k) => assert.ok(Math.abs(v * [1024, 683][k % 2] - Math.round(v * [1024, 683][k % 2])) < 1e-6, 'whole pixels'));
  assert.equal(closeUp(box(0, 0, 100, 80), 1024, 683), null, 'it already fills the photo');
  assert.equal(closeUp(box(0, 0, 0, 0), 1024, 683), null, 'nothing there');
});

test('a close-up is only believed where it shows the same thing', () => {
  const map = box(40, 40, 60, 60);
  const frame = [0.25, 0.25, 0.75, 0.75]; // Which makes that 30 to 70 in the close-up.
  const same = box(30, 30, 70, 70);
  const strapless = box(30, 30.5, 70, 70);
  const other = box(0, 0, 25, 100);
  assert.deepEqual(match([other, other, same], map, frame, 2), same);
  assert.equal(match([other, other, other], map, frame, 0), null);
  const larger = box(29, 29, 70, 70);
  assert.deepEqual(match([larger, strapless, strapless], map, frame, 0), larger, 'a close call goes to the whole object');
  assert.deepEqual(match([larger, strapless, strapless], map, frame, 2), strapless);
  // Someone else in the same close-up, and a faint guess, are left out. The soft edge isn't.
  const crowded = same.map((v, i) => (i % LOW > 0.9 * LOW && i < 0.3 * LOW * LOW ? 8 : i % LOW > 0.8 * LOW ? -1 : v));
  const edge = Math.floor(0.5 * LOW) * LOW + Math.ceil(0.7 * LOW);
  crowded[edge] = -1;
  const alone = match([crowded, crowded, crowded], map, frame, 0);
  assert.ok(alone.every((v, i) => (i === edge ? v === -1 : same[i] > 0 ? v === 8 : v <= -4)));
});

test('a close-up goes back where it came from', () => {
  const drawn = new Uint8Array(80 * 2 * 60 * 2).fill(255);
  const out = place(drawn, 2, [20, 0, 100, 60], 200, 100);
  const spot = (x, y) => out[y * 200 + x];
  assert.deepEqual([spot(60, 30), spot(60, 0), spot(19, 30), spot(100, 30), spot(60, 60)], [255, 255, 0, 0, 0]);
  assert.ok(spot(20, 30) < 20 && spot(21, 30) < 255, 'fades out at its sides');
});

test('what reaches the edge of the photo is selected right up to it', () => {
  const cell = 100 / LOW;
  const sky = box(cell, cell, 100 - cell, 40); // The model leaves the outermost row and columns out.
  const spots = [[0, 0], [LOW - 1, 0], [100, 0], [0, 50], [LOW - 1, 50]].map(([x, y]) => y * LOW + x);
  const whole = toEdges(sky);
  assert.ok(spots.every((i) => sky[i] < 0 && whole[i] > 0));
  assert.ok(whole.subarray(LOW * 110).every((v) => v < 0), 'and no further down');
  // A close-up from the middle of the photo ends where it ends.
  assert.deepEqual(toEdges(sky, [0.2, 0.2, 0.8, 0.8]), sky);
  assert.ok(toEdges(sky, [0.2, 0, 0.8, 0.5])[100] > 0 && toEdges(sky, [0.2, 0, 0.8, 0.5])[50 * LOW] < 0, 'only the side they share');
});

test('unsure areas come out even, and sure edges stay where they are', () => {
  const grid = Float32Array.from({ length: LOW * LOW }, (_, i) => 0.8 + (i % 4 < 2 ? 0.7 : -0.7) * (Math.floor(i / LOW) % 2 ? 1 : 0.4));
  const middle = steady(grid).subarray(LOW * 100 + 20, LOW * 100 + 200);
  assert.ok(Math.max(...middle) - Math.min(...middle) < 0.01);
  const sure = box(30, 30, 60, 60);
  assert.deepEqual(steady(sure), sure);
});

test('edges move onto the photo where colour shows them, and nowhere else', () => {
  const [width, height] = [200, 120];
  // Blue sky above grey rock of the same brightness, meeting at row 60. The selection fades out three rows short.
  const paint = (w, h, top, low) => Buffer.from(Array.from({ length: w * h }, (_, i) => (Math.floor(i / w) < h / 2 ? top : low)).flat());
  const map = Uint8Array.from({ length: width * height }, (_, i) => 255 * Math.min(1, Math.max(0, (60 - Math.floor(i / width)) / 6)));
  const run = (top, low) => followEdges(studyEdges(paint(width / 2, height / 2, top, low), width / 2, height / 2), map, paint(width, height, top, low), width, height);
  const found = run([60, 110, 190], [105, 105, 105]);
  const column = (out, y) => out[y * width + 100];
  assert.ok(column(map, 59) < 50 && column(found, 59) > 210, 'sky right up to the ridge');
  assert.equal(column(found, 61), 0, 'and no rock');
  assert.deepEqual(run([90, 90, 90], [90, 90, 90]), map, 'nothing to go by');
});

test('object masks are checked like the rest of an edit', () => {
  const clean = (mask) => recipe({ masks: [{ type: 'object', id: 'a', ...mask }] }).masks[0];
  assert.deepEqual(clean({ points: [[50.12345, 120, 1], [10, 20, 0, 2], [1, 2, 'x', 7]] }).points, [[50.123, 100, 1], [10, 20, 0, 2], [1, 2, 1]]);
  assert.deepEqual(clean({}).points, []);
  assert.equal(clean({ points: Array(200).fill([1, 1, 1]) }).points.length, 60);
  assert.throws(() => clean({ points: [null] }), /Invalid selection/);
  // Strokes are kept only if there are any, so edits from before there was a brush stay exactly as they were.
  assert.deepEqual(clean({ points: [[1, 2, 1, 0]], strokes: [{ size: 4, soft: 30, erase: true, points: [[10, 10.12345]] }] }).strokes, [{ size: 4, soft: 30, erase: true, points: [[10, 10.123]] }]);
  assert.ok(!('strokes' in clean({ points: [], strokes: [] })) && !('strokes' in clean({})));
  assert.throws(() => clean({ strokes: [{ points: [] }] }), /Invalid brush stroke/);
});

test('the object download is refused when a file is not the one expected', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lusil-objects-'));
  t.after(() => rmSync(dir, { recursive: true }));
  t.mock.method(globalThis, 'fetch', async () => new Response('invalid'));
  await assert.rejects(installObjects(dir, () => {}), /integrity/);
  assert.equal(objectsInstalled(dir), false);
  assert.deepEqual(readdirSync(objectsPath(dir)), []);
});

test('a selection is kept beside its edit, and looks the same without the model', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lusil-selected-'));
  t.after(() => rmSync(root, { recursive: true }));
  const config = { root, publicDir: join(root, 'public'), localDir: join(root, '.lusil'), originalsDir: join(root, 'originals'), defaultPipeline: PIPELINE_DEFAULTS };
  const adapter = createDefaultAdapter(config);
  mkdirSync(config.originalsDir);
  const rel = 'frame.jpg';
  const key = adapter.key(rel);
  await sharp({ create: { width: 600, height: 400, channels: 3, background: '#806040' } }).jpeg({ quality: 100 }).toFile(join(config.originalsDir, rel));
  await adapter.processOriginal(rel);
  const entry = await adapter.describe(rel);
  const store = {
    config, adapter, byKey: new Map([[key, entry]]), embedded: new Map([[key, entry]]), faceIndex: { photos: {} }, faceLabels: {}, studio: { people: {} },
    relFor: () => rel, ensureEmbedded() {}, refreshGit() {}, emit() {}, saveFaceLabels() {}, saveStudio() {}, moveFaces() {}, upsert() {},
  };
  const work = new Workroom(store, { items: new Map() });
  const call = (action, args = {}) => work.request({ key, action, ...args });
  const open = ({ parts }) => {
    const bytes = Buffer.concat(parts);
    return unpack(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  };
  const folder = join(workingDir(config, rel), 'selections');
  let asked = 0;
  const find = work.objects.find;
  work.objects.find = async (photo, file, points, quick) => {
    asked += quick ? 0 : 1;
    const [width, height] = [1024, 683];
    const { clicks, map } = await select(points, scene, async (found) => enlarge(found, width, height), width);
    return { points: clicks, data: Buffer.from(map), width, height };
  };
  // A rough outline is only for looking at.
  assert.equal(open(await call('object', { points: [[20, 45, 1]], quick: true })).map.length, 1024 * 683);
  assert.equal(existsSync(folder), false);
  const found = open(await call('object', { points: [[20, 45, 1]] }));
  assert.deepEqual(found.points, [[20, 45, 1, 0]]);
  assert.equal(found.map.length, 1024 * 683);
  await call('object', { points: [[70, 45, 1]] }); // Tried, then undone.
  await assert.rejects(call('object', { points: [] }), /Click something/);
  assert.equal(asked, 2);

  // From here on the model is gone.
  work.objects.find = find;
  const linear = { type: 'linear', id: 'b', x1: 0, x2: 100, y1: 50, y2: 50, adjust: { exposure: 0.3 } };
  const masks = [linear, { type: 'object', id: 'a', points: found.points, adjust: { exposure: -2 } }];
  const { data, info } = await sharp(await call('export', { recipe: { masks }, profile: 'full' })).raw().toBuffer({ resolveWithObject: true });
  const red = (x, y) => data[(Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3];
  assert.ok(red(0.2, 0.45) < 90 && red(0.7, 0.45) > 120, 'only what was clicked gets darker');

  // The graphics chip is handed each selection by name, apart from the people map.
  const packed = open(await call('frame', { recipe: { masks }, use: 'full' }));
  assert.deepEqual(packed.objects, [JSON.stringify(found.points)]);
  assert.deepEqual([packed.subject, Buffer.compare(packed.object0, found.map)], [undefined, 0]);

  // Painted over by hand: a spot of the background in, and a spot of the selection out.
  const strokes = [{ size: 6, soft: 0, points: [[70, 45]] }, { size: 6, soft: 0, erase: true, points: [[20, 45]] }];
  const touched = [{ ...masks[1], strokes }];
  const over = await sharp(await call('export', { recipe: { masks: touched }, profile: 'full' })).raw().toBuffer();
  const spot = (x, y) => over[(Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3];
  assert.ok(spot(0.7, 0.45) < 90 && spot(0.2, 0.45) > 120, 'the strokes win');
  assert.ok(spot(0.2, 0.7) < 90 && spot(0.7, 0.7) > 120, 'elsewhere the selection stays');
  // The chip paints the strokes itself, so it gets the selection without them.
  const bare = open(await call('frame', { recipe: { masks: touched }, use: 'full' }));
  assert.equal(Buffer.compare(bare.object0, found.map), 0);

  // A selection nobody has made yet needs the model, and says so. Other masks don't.
  const fresh = { type: 'object', id: 'c', points: [[70, 80, 1]], adjust: { exposure: 1 } };
  await assert.rejects(call('export', { recipe: { masks: [fresh] }, profile: 'web' }), /Download Object masks/);
  assert.ok(await call('export', { recipe: { masks: [linear, { ...fresh, off: true }, { ...fresh, points: [] }] }, profile: 'web' }));

  // Applying clears away selections that were tried and dropped.
  assert.equal(readdirSync(folder).length, 2);
  await call('apply', { recipe: { masks } });
  assert.equal(readdirSync(folder).length, 1);
  assert.ok(await call('preview', { recipe: (await call('info')).versions[0].recipe }));
});

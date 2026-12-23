/**
 * Selects objects (child process of objects.mjs). A large network studies each photo once; a small one
 * then answers every click in a fraction of a second.
 */
import { join } from 'node:path';
import sharp from 'sharp';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { LOW, WHOLE, closeUp, enlarge, match, place, select, within } from './object-clicks.mjs';
import { settle } from './object-doubts.mjs';
import { followEdges, steady, studyEdges, toEdges } from './object-edges.mjs';
import { rasterSize } from '../public/js/raster.js';

const [folder, graphics] = process.argv.slice(2);
const SIDE = 1024; // what the model sees
const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

const open = (name, providers) => InferenceSession.create(join(folder, name), { executionProviders: providers, logSeverityLevel: 3 });
let encoder;
let decoder;
const small = () => (decoder ||= open('prompt_encoder_mask_decoder_fp16.onnx', ['cpu']));
/** Prefers the graphics chip, which is many times quicker here. */
const study = () =>
  (encoder ||= graphics === 'cpu'
    ? open('vision_encoder_fp16.onnx', ['cpu'])
    : open('vision_encoder_fp16.onnx', [graphics, 'cpu']).catch(() => open('vision_encoder_fp16.onnx', ['cpu'])));

/** Shows the model a picture. One at a time, in the order asked. */
let turn = Promise.resolve();
function encode(image) {
  const found = turn.then(() => run(image));
  turn = found.catch(() => {});
  return found;
}
async function run(image) {
  const data = await image.resize(SIDE, SIDE, { fit: 'fill' }).raw({ depth: 'uchar' }).toBuffer();
  const n = SIDE * SIDE;
  const input = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (data[i * 3 + c] / 255 - MEAN[c]) / SPREAD[c];
  const feeds = { pixel_values: new Tensor('float32', input, [1, 3, SIDE, SIDE]) };
  const fine = (found) => Object.values(found).every(({ data: d }) => [0, 0.31, 0.5, 0.77].every((at) => Number.isFinite(d[Math.floor(at * d.length)])));
  let found = await (await study()).run(feeds);
  if (!fine(found)) {
    encoder = open('vision_encoder_fp16.onnx', ['cpu']);
    found = await (await encoder).run(feeds);
    if (!fine(found)) throw Error('The object model could not read this photo.');
  }
  return found;
}

/** Keeps the last few answers of `make`, by name, so nothing is worked out twice. ready() says if one is there. */
function remember(most, make) {
  const kept = new Map();
  const done = new WeakSet();
  const get = (id, ...args) => {
    const answer = kept.get(id) || make(...args);
    kept.delete(id);
    kept.set(id, answer);
    answer.then(() => done.add(answer), () => kept.get(id) === answer && kept.delete(id));
    if (kept.size > most) kept.delete(kept.keys().next().value);
    return answer;
  };
  get.ready = (id) => kept.has(id) && done.has(kept.get(id));
  return get;
}

const read = (file) => sharp(file).autoOrient().removeAlpha().toColourspace('srgb');

/** The photo on screen, large enough for close-ups (up to 50 MB). Gives a function that cuts out a part. */
const large = remember(1, async (file) => {
  const { data, info } = await read(file).resize(4096, 4096, { fit: 'inside', withoutEnlargement: true }).raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  return (frame) => {
    const [left, top, right, bottom] = frame.map((v, k) => Math.round(v * (k % 2 ? info.height : info.width)));
    return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) });
  };
});

/** Each of these stays studied (17 MB). */
const look = remember(4, async (photo, file) => {
  small().catch(() => {}); // Have it ready for the first click.
  large(photo, file).catch(() => {});
  const { autoOrient } = await sharp(file).metadata();
  const [width, height] = rasterSize(autoOrient.width, autoOrient.height);
  return { seen: await encode(read(file)), width, height };
});

/** `points` are [x, y, 1 for what to select or 0 for what not to], from 0 to 1. */
async function put(seen, points, box) {
  const { pred_masks, iou_scores } = await (await small()).run({
    ...seen,
    input_points: new Tensor('float32', points.flatMap(([x, y]) => [x * SIDE, y * SIDE]), [1, 1, points.length, 2]),
    input_labels: new Tensor('int64', points.map((point) => BigInt(point[2])), [1, 1, points.length]),
    input_boxes: box ? new Tensor('float32', box.map((v) => v * SIDE), [1, 1, 4]) : new Tensor('float32', [], [1, 0, 4]),
  });
  return { maps: [0, 1, 2].map((i) => pred_masks.data.slice(i * LOW * LOW, (i + 1) * LOW * LOW)), scores: iou_scores.data };
}
const ask = remember(40, put);
/** Part of a photo, studied by itself. Clicks tend to come back to the same part. */
const closer = remember(4, async (photo, file, frame) => encode((await large(photo, file))(frame)));
/** Clicks on what to select (1) or not (0) in `frame`, for put(). */
const points = (clicks, keep, frame) => within(clicks, frame).map(([x, y]) => [x / 100, y / 100, keep]);

/** Draws a model map of `frame` at the editor's size, with its edges moved onto the photo's. */
async function draw(cut, map, frame, width, height) {
  const at = frame.map((v, k) => Math.round(v * (k % 2 ? height : width)));
  const [w, h] = [at[2] - at[0], at[3] - at[1]];
  // Small things are drawn larger first, or their edges would be too close together to tell apart.
  const times = Math.max(1, Math.min(4, Math.floor(1024 / Math.max(w, h))));
  const size = [w * times, h * times];
  const half = size.map((n) => Math.max(1, n >> 1));
  const [photo, less] = await Promise.all([size, half].map((n) => cut(frame).resize(...n, { fit: 'fill' }).raw().toBuffer()));
  return place(followEdges(studyEdges(less, ...half), enlarge(steady(toEdges(map, frame)), ...size), photo, ...size), times, at, width, height);
}

const sketch = remember(12, async (map, { width, height }, frame = WHOLE) => {
  const at = frame.map((v, k) => Math.round(v * (k % 2 ? height : width)));
  return place(enlarge(steady(toEdges(map, frame)), at[2] - at[0], at[3] - at[1]), 1, at, width, height);
});
/**
 * The model draws everything 256 pixels wide, so something small in a large photo comes out rough. This has it
 * look again at just that part of the photo.
 */
const finish = remember(24, async (photo, file, map, [x, y, which], studied, { frame: from = WHOLE, others = [] }) => {
  const { width, height } = studied;
  const cut = await large(photo, file);
  const drawn = async (found, seen, frame, [[a, b]]) => draw(cut, await settle(found, [a, b], async (hints) => (await put(seen, hints)).maps), frame, width, height);
  const [left, top, right, bottom] = from;
  const [across, down] = [right - left, bottom - top];
  const part = closeUp(map, Math.round(across * width), Math.round(down * height));
  if (!part) return drawn(map, from === WHOLE ? studied.seen : await closer([photo, ...from].join(), photo, file, from), from, points([[x, y]], 1, from));
  const frame = part.frame.map((v, k) => (k % 2 ? top + v * down : left + v * across));
  const box = part.box.map((v, k) => (v - part.frame[k % 2]) / (part.frame[(k % 2) + 2] - part.frame[k % 2]));
  const click = points([[x, y]], 1, frame);
  // A size chosen by hand can give something beside the click, which there is no asking about again.
  if (click.length) {
    const seen = await closer([photo, ...frame].join(), photo, file, frame);
    const { maps } = await put(seen, [...click, ...points(others, 0, frame)], box);
    const close = match(maps, map, part.frame, which);
    if (close) return drawn(close, seen, frame, click);
  }
  return from === WHOLE ? sketch([photo, x, y, which, undefined].join(), map, studied) : draw(cut, map, from, width, height);
});

/** `quick` leaves out any closer look that is still to come, for something to show in the meantime. */
async function find({ photo, file, points: wanted, quick }) {
  const studied = await look(photo, photo, file);
  const about = (click) => ask([photo, ...click].join(), studied.seen, points([click], 1, WHOLE));
  /** Looks at the smallest thing that was added around the click, and asks what is there apart from what must stay. */
  const askApart = async (click, added) => {
    let frame;
    for (const [x, y, , which] of added) {
      const around = closeUp((await about([x, y])).maps[which], studied.width, studied.height)?.frame || WHOLE;
      const size = ([left, top, right, bottom]) => (right - left) * (bottom - top);
      if (points([click], 1, around).length && (!frame || size(around) < size(frame))) frame = around;
    }
    if (!frame) return null;
    // Even for a rough outline, as the whole photo can give something else altogether.
    const seen = frame === WHOLE ? studied.seen : await closer([photo, ...frame].join(), photo, file, frame);
    const others = added.map(([x, y]) => [x, y]);
    return { ...(await ask([photo, ...frame, ...click, ...others].join(), seen, [...points([click], 1, frame), ...points(others, 0, frame)])), frame, others };
  };
  const { clicks, map } = await select(
    wanted,
    about,
    (found, click, { frame, others = [] }) => {
      const id = [photo, ...click, frame, ...others].join();
      return quick && !finish.ready(id) ? sketch(id, found, studied, frame) : finish(id, photo, file, found, click, studied, { frame, others });
    },
    studied.width,
    askApart,
  );
  return { points: clicks, map, width: studied.width, height: studied.height };
}

process.on('message', async ({ id, points, ...rest }) => {
  try {
    const result = points ? await find({ points, ...rest }) : await look(rest.photo, rest.photo, rest.file).then(() => ({}));
    process.send({ id, ...result });
  } catch (error) {
    process.send({ id, error: error.message });
  }
});
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));

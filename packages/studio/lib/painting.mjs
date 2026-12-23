/**
 * Paints finished photos on every processor core. The maths is in public/js/kernel.js, shared with the
 * live preview. Workers get plain data and shared memory, and take rows until there are none left.
 */
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { REACH, locate, paint } from '../public/js/kernel.js';
import { prepare } from '../public/js/develop.js';
import { besideReader, reader, speckReader } from '../public/js/raster.js';

const ROWS = 32;
const INLINE = 400000; // Below this many pixels, starting workers costs more than it saves.
const pause = () => new Promise((resolve) => setImmediate(resolve));
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const topOf = (pixels) => (pixels.BYTES_PER_ELEMENT === 2 ? 65535 : 255);

/** A copy in memory every worker can read, or empty memory when `from` is a length. */
export function shared(from, Kind = from.constructor === Buffer ? Uint8Array : from.constructor) {
  const length = typeof from === 'number' ? from : from.length;
  const out = new Kind(new SharedArrayBuffer(length * Kind.BYTES_PER_ELEMENT));
  if (typeof from !== 'number') out.set(from);
  return out;
}

/** Adds colour: `pixels` are already framed. `rasters` holds the painted area of each brush or people mask. */
function painter({ pixels, softened, out, width, height, recipe, size, air, guide, guideSize, medium, colours, mediumSize, rasters }) {
  const job = prepare(recipe, { width: size[0], height: size[1], air });
  job.softened = softened;
  job.top = topOf(pixels);
  job.full = topOf(out);
  job.guide = reader(guide, ...guideSize, 4);
  job.medium = reader(medium, ...mediumSize, 1, 1 / 255);
  job.colours = reader(colours, ...mediumSize, 3, 1 / 255);
  job.specks = speckReader();
  const last = 1023;
  const read = (table, channel) => (x) => {
    const at = clamp(x) * last;
    const i = Math.min(last - 1, at | 0);
    const k = i * 4 + channel;
    return table[k] + (table[k + 4] - table[k]) * (at - i);
  };
  job.tables = {
    curveR: read(job.curves, 0), curveG: read(job.curves, 1), curveB: read(job.curves, 2),
    bandHue: read(job.bands, 0), bandChroma: read(job.bands, 1), bandLight: read(job.bands, 2),
  };
  job.masks.forEach((layer, i) => {
    if (!rasters[i]) return;
    const { data, width: w, height: h } = rasters[i];
    layer.raster = reader(data, w, h, 1, 1 / 255);
    if (layer.shape[9]) layer.beside = besideReader(data, w, h, REACH, layer.shape[7] > 0.5);
  });
  return (from, to, start = from) => paint(pixels, out, width, height, from, to, start, job);
}

/** Straightening, tilt and lens correction in a single bicubic resampling, so edges stay crisp. */
function warper({ pixels, from: [w, h], out, width, height, shape }) {
  const top = topOf(out);
  const wx = [0, 0, 0, 0];
  const wy = [0, 0, 0, 0];
  const weigh = (t, into) => {
    into[0] = ((2 - t) * t - 1) * t * 0.5;
    into[1] = (t * t * (3 * t - 5) + 2) * 0.5;
    into[2] = ((4 - 3 * t) * t + 1) * t * 0.5;
    into[3] = (t - 1) * t * t * 0.5;
  };
  return (first, last) => {
    for (let y = first, at = first * width * 3; y < last; y++)
      for (let x = 0; x < width; x++, at += 3) {
        const [sx, sy] = locate(shape, (x + 0.5) / width, (y + 0.5) / height);
        const px = sx * w - 0.5, py = sy * h - 0.5;
        const i = Math.floor(px), j = Math.floor(py);
        weigh(px - i, wx);
        weigh(py - j, wy);
        let r = 0, g = 0, b = 0;
        for (let n = 0; n < 4; n++) {
          const line = clamp(j + n - 1, 0, h - 1) * w;
          for (let m = 0; m < 4; m++) {
            const k = (line + clamp(i + m - 1, 0, w - 1)) * 3;
            const weight = wx[m] * wy[n];
            r += pixels[k] * weight;
            g += pixels[k + 1] * weight;
            b += pixels[k + 2] * weight;
          }
        }
        out[at] = clamp(r + 0.5, 0, top);
        out[at + 1] = clamp(g + 0.5, 0, top);
        out[at + 2] = clamp(b + 0.5, 0, top);
      }
  };
}
export const toolFor = (task) => (task.shape ? warper(task) : painter(task));

/** Works through rows alongside the other workers. */
export function work(task) {
  const rows = toolFor(task);
  const next = new Int32Array(task.next);
  for (;;) {
    const from = Atomics.add(next, 0, ROWS);
    if (from >= task.height) return;
    rows(from, Math.min(task.height, from + ROWS));
  }
}

let crew = [];
let rest;
let line = Promise.resolve();
function dismiss() {
  for (const { worker } of crew) worker.terminate();
  crew = [];
}
async function together(task) {
  clearTimeout(rest);
  // One core stays free, so Studio keeps answering.
  const count = clamp(availableParallelism() - 1, 1, 8);
  while (crew.length < count) {
    const worker = new Worker(new URL('./paint-worker.mjs', import.meta.url));
    const hand = { worker, done() {}, failed() {} };
    worker.on('message', () => hand.done());
    worker.on('error', (error) => hand.failed(error));
    worker.on('exit', () => hand.failed(Error('A paint worker stopped')));
    crew.push(hand);
  }
  const shift = { ...task, next: new SharedArrayBuffer(4) };
  try {
    await Promise.all(crew.map((hand) => new Promise((done, failed) => {
      Object.assign(hand, { done, failed });
      hand.worker.ref();
      hand.worker.postMessage(shift);
    })));
  } catch (error) {
    dismiss();
    throw error;
  }
  for (const { worker } of crew) worker.unref();
  rest = setTimeout(dismiss, 30000);
  rest.unref();
}

/** Fills task.out. Everything a task holds must be plain data; put pixels in shared(). */
export function share(task) {
  const alone = async () => {
    const rows = toolFor(task);
    for (let from = 0; from < task.height; from += ROWS) {
      rows(from, Math.min(task.height, from + ROWS));
      await pause();
    }
  };
  if (task.width * task.height < INLINE) return alone();
  const turn = line.then(() => together(task)).catch((error) => {
    console.warn('Painting on one core:', error.message);
    return alone();
  });
  line = turn.catch(() => {});
  return turn;
}

import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fetchChecked } from './models.mjs';
import { mean } from './maps.mjs';
import { locate } from '../public/js/kernel.js';
import { prepare, recipe, neutralise } from '../public/js/develop.js';
import { Brush, rasterSize } from '../public/js/raster.js';
import { share, shared } from './painting.mjs';

export { recipe };

export const portraitPath = (dir) => join(dir, 'models', 'portrait', 'modnet-q8.onnx');
const digest = '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a';
export async function installPortrait(dir, progress) {
  mkdirSync(join(dir, 'models', 'portrait'), { recursive: true });
  await fetchChecked(
    'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_quantized.onnx',
    portraitPath(dir), digest, 'Portrait model', (n) => progress(n / 6632188)
  );
}

/** Reads a photograph upright, in sRGB, without transparency. */
const open = (source) => sharp(source).autoOrient().removeAlpha().toColourspace('srgb');
/** Small copies for working things out: 0–255, with decimals when the photo has 16 bits. */
async function thumb(source, long) {
  const { depth } = await sharp(source).metadata();
  const image = open(source).resize(long, long, { fit: 'inside', withoutEnlargement: true });
  const { data, info } = await pixelsOf(image, depth === 'ushort');
  return { data: depth === 'ushort' ? Float32Array.from(data, (v) => v / 257) : data, info };
}
const raw = (image) => image.raw().toBuffer({ resolveWithObject: true });
const luma = (data) => {
  const out = new Float32Array(data.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = (0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]) / 255;
  return out;
};

/** Guided filter: smooths `map` but follows the edges in `light`. Result = a × light + b. */
function guided(light, map, w, h, radius, strength) {
  const times = (a, b) => a.map((v, i) => v * b[i]);
  const ml = mean(light, w, h, radius);
  const mm = mean(map, w, h, radius);
  const both = mean(times(light, map), w, h, radius);
  const square = mean(times(light, light), w, h, radius);
  const a = both.map((v, i) => (v - ml[i] * mm[i]) / (square[i] - ml[i] * ml[i] + strength));
  const b = mm.map((v, i) => v - a[i] * ml[i]);
  return [mean(a, w, h, radius), mean(b, w, h, radius)];
}

/**
 * The maps the engine needs beside the pixels: edge-aware brightness and haze, a medium blur, and the photo itself
 * small, for the colours around an edge.
 * They come from the whole original, so cropping or exporting at another size never changes them.
 */
export async function analyse(source) {
  const { data, info } = await thumb(source, 384);
  const { width: w, height: h } = info;
  const light = luma(data);
  const [a, b] = guided(light, light, w, h, Math.max(2, Math.round(Math.max(w, h) / 40)), 0.006);
  const linear = (v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  let veil = new Float32Array(w * h);
  for (let i = 0; i < veil.length; i++) veil[i] = linear(Math.min(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]));
  const lowest = new Float32Array(veil.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let least = 1;
      for (let j = Math.max(0, y - 3); j <= Math.min(h - 1, y + 3); j++)
        for (let i = Math.max(0, x - 3); i <= Math.min(w - 1, x + 3); i++) least = Math.min(least, veil[j * w + i]);
      lowest[y * w + x] = least;
    }
  const air = Math.min(1, Math.max(0.55, lowest.slice().sort()[Math.floor(lowest.length * 0.998)]));
  veil = lowest.map((v) => Math.min(1, v / air));
  const [ha, hb] = guided(light, veil, w, h, Math.max(2, Math.round(Math.max(w, h) / 24)), 0.002);
  const guide = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) guide.set([a[i], b[i], ha[i], hb[i]], i * 4);

  const larger = await thumb(source, 1024);
  const { width: mw, height: mh } = larger.info;
  const bright = luma(larger.data);
  const grey = Buffer.from(bright.map((v) => v * 255 + 0.5));
  const medium = await sharp(grey, { raw: { width: mw, height: mh, channels: 1 } })
    .blur({ sigma: Math.max(0.5, Math.max(mw, mh) / 480), precision: 'float', minAmplitude: 0.01 })
    .extractChannel(0)
    .raw()
    .toBuffer();

  const colours = larger.data instanceof Float32Array ? Uint8Array.from(larger.data, (v) => v + 0.5) : larger.data;

  // What Auto works from.
  const sorted = light.slice().sort();
  let chroma = 0;
  const cast = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 3) {
    const top = Math.max(data[i], data[i + 1], data[i + 2]);
    const spread = (top - Math.min(data[i], data[i + 1], data[i + 2])) / 255;
    chroma += spread;
    if (top > 40 && top < 245 && spread < 0.16) {
      const weight = 1 - spread / 0.16;
      for (let c = 0; c < 3; c++) cast[c] += (data[i + c] / 255) * weight;
      cast[3] += weight;
    }
  }
  // Correct most of a colour cast, not all: evening light should stay warm, and a meadow green.
  const gentle = (x) => Math.round(clamp(x * 0.7, -30, 30));
  const white = cast[3] > w * h * 0.03 ? neutralise(cast.slice(0, 3).map((v) => v / cast[3])) : { temperature: 0, tint: 0 };
  return {
    guide, guideSize: [w, h], medium, colours, mediumSize: [mw, mh], air,
    stats: {
      levels: [0.01, 0.1, 0.5, 0.9, 0.99].map((p) => sorted[Math.floor((sorted.length - 1) * p)]),
      chroma: chroma / (w * h),
      level: findLevel(mean(mean(bright, mw, mh, 1), mw, mh, 1), mw, mh),
      white: { temperature: gentle(white.temperature), tint: gentle(white.tint) },
    },
  };
}

/**
 * How far off level the picture is, in degrees to turn it back, or 0 when unsure. Straight lines all
 * lean the same way, so their edge directions pile up at one angle; texture spreads over all of them.
 */
function findLevel(map, w, h) {
  const bins = new Float64Array(161); // −10° to 10° in eighths
  for (let y = 3; y < h - 3; y++)
    for (let x = 3; x < w - 3; x++) {
      const k = y * w + x;
      const gx = map[k + 2] - map[k - 2] + map[k + 2 + 2 * w] - map[k - 2 + 2 * w] + map[k + 2 - 2 * w] - map[k - 2 - 2 * w];
      const gy = map[k + 2 * w] - map[k - 2 * w] + map[k + 2 * w + 2] - map[k - 2 * w + 2] + map[k + 2 * w - 2] - map[k - 2 * w - 2];
      const size = Math.hypot(gx, gy);
      if (size < 0.12) continue;
      const angle = (Math.atan2(gy, gx) * 180) / Math.PI;
      const lean = ((((angle + 45) % 90) + 90) % 90) - 45;
      const slot = Math.round((lean + 10) * 8);
      if (slot >= 0 && slot < bins.length) bins[slot] += Math.min(size, 0.8) * (Math.abs(gy) > Math.abs(gx) ? 1.6 : 1);
    }
  // A slope outside this window is probably a hillside, not a horizon.
  const smooth = bins.map((_, i) => [0.4, 0.8, 1, 0.8, 0.4].reduce((n, weight, j) => n + weight * (bins[i + j - 2] || 0), 0));
  let best = 80;
  smooth.forEach((n, i) => (best = n > smooth[best] ? i : best));
  const middle = smooth.slice().sort()[80];
  const lean = best / 8 - 10;
  return smooth[best] > middle * 1.5 && Math.abs(lean) >= 0.2 && Math.abs(lean) < 7 ? -Math.round(lean * 10) / 10 : 0;
}

let session;
/** Where people are in the original, as an 8-bit map that follows hair and clothing edges. */
export async function findSubject(source, dir) {
  const path = portraitPath(dir);
  if (!existsSync(path)) throw Error('Install Portrait masks in Settings → Downloads first.');
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  session ||= InferenceSession.create(path, { intraOpNumThreads: 2 });
  const model = await session;
  const { autoOrient } = await sharp(source).metadata();
  const [width, height] = rasterSize(autoOrient.width, autoOrient.height);
  // The model was trained with 512 pixels on the short side. Smaller, and it loses people in groups.
  const fit = Math.min(512 / Math.min(width, height), 1536 / Math.max(width, height));
  const [w, h] = [width, height].map((n) => Math.max(32, 32 * Math.round((n * fit) / 32)));
  const { data } = await raw(open(source).resize(w, h, { fit: 'fill' }));
  const floats = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) floats[(i % 3) * w * h + Math.floor(i / 3)] = data[i] / 127.5 - 1;
  const output = await model.run({ [model.inputNames[0]]: new Tensor('float32', floats, [1, 3, h, w]) });
  const alpha = output[model.outputNames[0]].data;
  const rough = await sharp(Buffer.from(alpha.map((v) => 255 * clamp(v))), { raw: { width: w, height: h, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .extractChannel(0)
    .raw()
    .toBuffer();
  const light = luma((await raw(open(source).resize(width, height, { fit: 'fill' }))).data);
  const [a, b] = guided(light, Float32Array.from(rough, (v) => v / 255), width, height, 6, 0.0004);
  return { width, height, data: Buffer.from(a.map((v, i) => 255 * clamp(v * light[i] + b[i]) + 0.5)) };
}

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

/** Pixels as whole numbers, keeping 16 bits when the photo has them. */
async function pixelsOf(image, deep) {
  const { data, info } = await image.toColourspace(deep ? 'rgb16' : 'srgb').raw({ depth: deep ? 'ushort' : 'uchar' }).toBuffer({ resolveWithObject: true });
  if (!deep) return { data, info };
  const bytes = data.byteOffset % 2 ? Uint8Array.from(data) : data;
  return { data: new Uint16Array(bytes.buffer, bytes.byteOffset, data.length / 2), info };
}
const again = ({ data, info: { width, height, channels } }) => sharp(data, { raw: { width, height, channels } });

/** The framed pixels before any colour work, at `scale` output pixels per original pixel. */
async function frame(source, shape, meta, width, height, scale, deep) {
  if (shape.cosA === 1 && !shape.lens && !shape.tiltH && !shape.tiltV) {
    const ends = [locate(shape, 0, 0), locate(shape, 1, 1)];
    const [left, right] = ends.map((p) => Math.round(clamp(p[0]) * meta.width)).sort((a, b) => a - b);
    const [top, bottom] = ends.map((p) => Math.round(clamp(p[1]) * meta.height)).sort((a, b) => a - b);
    const box = {
      left: Math.min(left, meta.width - 1), top: Math.min(top, meta.height - 1),
      width: Math.max(1, right - left), height: Math.max(1, bottom - top),
    };
    const sideways = shape.turn % 2;
    let out = await pixelsOf(open(source).extract(box).resize(sideways ? height : width, sideways ? width : height, { fit: 'fill' }), deep);
    if (shape.turn) out = await pixelsOf(again(out).rotate(shape.turn * 90), deep);
    if (shape.flip) out = await pixelsOf(again(out).flip(), deep);
    if (shape.flop) out = await pixelsOf(again(out).flop(), deep);
    return shared(out.data);
  }
  const from = [meta.width, meta.height].map((n) => Math.max(1, Math.round(n * scale)));
  const { data } = await pixelsOf(open(source).resize(...from, { fit: 'fill' }), deep);
  const out = shared(width * height * 3, deep ? Uint16Array : Uint8Array);
  await share({ shape, pixels: shared(data), from, out, width, height });
  return out;
}

/**
 * Everything painting needs for one finished photo, as plain data. `limit` is the longest side in pixels,
 * or 0 for full size. `maps` takes ready-made results of analyse() and findSubject(), and object(mask),
 * which finds what a click selected.
 */
export async function setUp(source, values, limit, dir, maps = {}) {
  const r = recipe(values);
  const { autoOrient: meta, depth } = await sharp(source).metadata();
  const deep = depth === 'ushort';
  const analysis = maps.analysis || (await analyse(source));
  const job = prepare(r, { ...meta, air: analysis.air });
  const long = Math.max(...job.size);
  const scale = limit ? Math.min(1, limit / long) : 1;
  const [width, height] = job.size.map((n) => Math.max(1, Math.round(n * scale)));
  const pixels = await frame(source, job.shape, meta, width, height, scale, deep);
  const task = { pixels, width, height, recipe: r, size: [meta.width, meta.height], air: analysis.air, painted: !Object.keys(r).some((k) => k !== 'v') };
  if (task.painted) return task;

  const softening = job.spread * Math.max(meta.width, meta.height) * scale;
  if (softening >= 0.3) {
    const info = { width, height, channels: 3 };
    const soft = again({ data: deep ? new Uint16Array(pixels) : Buffer.from(pixels), info }).blur({ sigma: softening, precision: 'float', minAmplitude: 0.01 });
    task.softened = shared((await pixelsOf(soft, deep)).data);
  }
  Object.assign(task, { guide: shared(analysis.guide), guideSize: analysis.guideSize, medium: shared(analysis.medium), colours: shared(analysis.colours), mediumSize: analysis.mediumSize });
  let people;
  task.rasters = [];
  for (const { mask } of job.masks) {
    let raster = null;
    if (mask.type === 'brush') {
      const brush = new Brush(meta.width, meta.height);
      raster = { data: shared(brush.update(mask.strokes)), width: brush.w, height: brush.h };
    } else if (['subject', 'background'].includes(mask.type)) {
      const subject = await (maps.subject?.() || findSubject(source, dir));
      raster = people ||= { data: shared(subject.data), width: subject.width, height: subject.height };
    } else if (mask.type === 'object') {
      const [w, h] = rasterSize(meta.width, meta.height);
      const object = mask.points.length ? await maps.object(mask) : { data: new Uint8Array(w * h), width: w, height: h };
      const selected = shared(object.data);
      const data = mask.strokes ? shared(new Brush(meta.width, meta.height).update(mask.strokes, object.data)) : selected;
      raster = { data, selected, width: object.width, height: object.height };
    }
    task.rasters.push(raster);
  }
  return task;
}

/** Paints a set-up photo on the processor. `deep` keeps 16 bits in the result. */
export async function finish(task, deep = false) {
  const { width, height, pixels } = task;
  let out = pixels;
  if (!task.painted) {
    out = shared(pixels.length, deep ? Uint16Array : Uint8Array);
    await share({ ...task, out });
  }
  const data = out.BYTES_PER_ELEMENT === 2 ? new Uint16Array(out) : Buffer.from(out);
  const image = sharp(data, { raw: { width, height, channels: 3 } });
  return deep ? image.toColourspace('rgb16') : image.toColourspace('srgb');
}
export const renderPhoto = async (source, values, limit, dir, maps, deep) => finish(await setUp(source, values, limit, dir, maps), deep);

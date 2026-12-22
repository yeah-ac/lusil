import sharp from 'sharp';
import { existsSync, readFileSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { download } from './models.mjs';

export const portraitPath = (dir) => join(dir, 'models', 'portrait', 'modnet-q8.onnx');
const digest = '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a';
export async function installPortrait(dir, progress) {
  const target = portraitPath(dir);
  mkdirSync(join(dir, 'models', 'portrait'), { recursive: true });
  const tmp = target + '.check';
  try {
    await download(
      'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_quantized.onnx',
      tmp,
      (n) => progress(n / 6632188)
    );
    if (createHash('sha256').update(readFileSync(tmp)).digest('hex') !== digest)
      throw Error('Portrait model integrity check failed');
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

let session;
async function matte(input, width, height, dir) {
  const path = portraitPath(dir);
  if (!existsSync(path)) throw Error('Install Portrait masks in Settings → Downloads first.');
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  session ||= InferenceSession.create(path, { intraOpNumThreads: 2 });
  const model = await session;
  const w = Math.max(32, 32 * Math.round((16 * width) / Math.max(width, height)));
  const h = Math.max(32, 32 * Math.round((16 * height) / Math.max(width, height)));
  const rgb = await sharp(input, { raw: { width, height, channels: 3 } })
    .resize(w, h, { fit: 'fill' })
    .raw()
    .toBuffer();
  const floats = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) floats[(i % 3) * w * h + Math.floor(i / 3)] = rgb[i] / 127.5 - 1;
  const output = await model.run({ [model.inputNames[0]]: new Tensor('float32', floats, [1, 3, h, w]) });
  const alpha = output[model.outputNames[0]].data;
  return sharp(Buffer.from(alpha.map((v) => 255 * clamp(v))), { raw: { width: w, height: h, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
}

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const byte = (v) => Math.round(255 * clamp(v));
export function recipe(input = {}) {
  const r = {};
  for (const name of [
    'exposure',
    'contrast',
    'shadows',
    'highlights',
    'blacks',
    'whites',
    'temperature',
    'tint',
    'vibrance',
    'saturation',
    'red',
    'green',
    'blue',
    'curveLow',
    'curveMid',
    'curveHigh',
    'vignette',
    'grain',
    'sharpen',
    'noise',
    'clarity',
    'dehaze',
    'texture',
    'lens',
    'straighten',
    'local',
    'angle',
    'hue',
    'lightness',
  ]) {
    r[name] = clamp(Number(input[name]) || 0, -100, 100);
  }
  for (const name of ['x', 'y', 'mx', 'my', 'radius', 'width', 'height'])
    r[name] = clamp(Number(input[name] ?? (name === 'width' || name === 'height' ? 100 : 50)) || 0, 0, 100);
  r.mask = ['radial', 'linear', 'portrait', 'background'].includes(input.mask) ? input.mask : 'off';
  r.turn = [90, 180, 270].includes(input.turn) ? input.turn : 0;
  for (const k of ['flip', 'flop', 'mono']) r[k] = input[k] === true;
  return r;
}

// Distortion is corrected before local tone changes. Keep sampling inside the frame.
function distort(buf, w, h, k) {
  const copy = Buffer.from(buf);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const scale = (1 + k * ((x / w - 0.5) ** 2 + (y / h - 0.5) ** 2)) / (1 + Math.max(0, k / 2));
      const u = clamp((x - w / 2) * scale + w / 2, 0, w - 1),
        v = clamp((y - h / 2) * scale + h / 2, 0, h - 1);
      const i = Math.floor(u),
        j = Math.floor(v),
        a = u - i,
        b = v - j;
      const p = (j * w + i) * 3,
        dx = i === w - 1 ? 0 : 3,
        dy = j === h - 1 ? 0 : w * 3;
      for (let c = 0; c < 3; c++)
        buf[(y * w + x) * 3 + c] = Math.round(
          (copy[p + c] * (1 - a) + copy[p + dx + c] * a) * (1 - b) +
            (copy[p + dy + c] * (1 - a) + copy[p + dy + dx + c] * a) * b
        );
    }
}

function tone(data, w, h, r, alpha) {
  const base = 2 ** (r.exposure / 25),
    sat = r.mono ? 0 : 1 + r.saturation / 100;
  const sin = Math.sin((r.angle * Math.PI) / 100),
    cos = Math.cos((r.angle * Math.PI) / 100);
  const hue = (r.hue * Math.PI) / 100,
    cs = Math.cos(hue),
    sn = Math.sin(hue);
  let seed = 1234567;
  for (let i = 0; i < data.length; i += 3) {
    const j = i / 3,
      x = (j % w) / w,
      y = Math.floor(j / w) / h;
    let a = data[i] / 255,
      b = data[i + 1] / 255,
      c = data[i + 2] / 255;
    const l = 0.2126 * a + 0.7152 * b + 0.0722 * c;
    let mask = 0;
    const dx = x - r.mx / 100,
      dy = y - r.my / 100;
    if (alpha) mask = r.mask === 'portrait' ? alpha[j] / 255 : 1 - alpha[j] / 255;
    else if (r.mask === 'linear') mask = clamp(0.5 + ((dx * sin + dy * cos) * 100) / Math.max(1, r.radius));
    else if (r.mask === 'radial') mask = clamp(2 - (200 * Math.sqrt(dx * dx + dy * dy)) / Math.max(1, r.radius));
    const gain =
      base *
      (mask ? 2 ** ((r.local * mask) / 50) : 1) *
      (1 - (r.vignette / 50) * ((x - 0.5) ** 2 + (y - 0.5) ** 2));
    const curve =
      (r.curveLow * clamp(1 - Math.abs(4 * l - 1)) +
        r.curveMid * clamp(1 - Math.abs(4 * l - 2)) +
        r.curveHigh * clamp(1 - Math.abs(4 * l - 3))) /
      300;
    const tone =
      curve +
      (r.blacks * (1 - l) ** 4 +
        r.whites * l ** 4 +
        r.highlights * 4 * l * l * (1 - l) +
        r.shadows * 4 * l * (1 - l) ** 2) /
        240;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const offset = tone + ((seed / 4294967296 - 0.5) * r.grain) / 500;
    const chroma = Math.max(a, b, c) - Math.min(a, b, c);
    const s = sat * (1 + (r.vibrance / 100) * (1 - chroma));
    const contrast = 1 + r.contrast / 100 + r.dehaze / 250;
    const light = (l * gain - 0.5) * contrast + 0.5 + offset + r.lightness / 300;
    const u = (a - l) * cs - (c - l) * sn,
      v = (c - l) * cs + (a - l) * sn;
    a = u + r.temperature / 500 + r.red / 350;
    b = (-0.2126 * u - 0.0722 * v) / 0.7152 - r.tint / 500 + r.green / 350;
    c = v - r.temperature / 500 + r.blue / 350;
    data[i] = byte(light + a * s * gain * contrast);
    data[i + 1] = byte(light + b * s * gain * contrast);
    data[i + 2] = byte(light + c * s * gain * contrast);
  }
}

export async function renderPhoto(source, values, limit, dir) {
  const r = recipe(values);
  const image = sharp(source).autoOrient().removeAlpha().toColourspace('srgb');
  const meta = await image.metadata();
  const { width: w, height: h } = meta.autoOrient;
  const width = clamp(Math.round((w * r.width) / 100), 1, w),
    height = clamp(Math.round((h * r.height) / 100), 1, h);
  image.extract({
    left: Math.round(((w - width) * r.x) / 100),
    top: Math.round(((h - height) * r.y) / 100),
    width,
    height,
  });
  if (limit) image.resize(limit, limit, { fit: 'inside', withoutEnlargement: true });
  const first = await image.raw().toBuffer({ resolveWithObject: true });
  const transform = sharp(first.data, { raw: first.info });
  if (r.flip) transform.flip();
  if (r.flop) transform.flop();
  const angle = r.straighten * 0.15;
  if (r.turn || angle) transform.rotate(r.turn + angle);
  const rotated = await transform.raw().toBuffer({ resolveWithObject: true });
  const img = sharp(rotated.data, { raw: rotated.info });
  if (angle) {
    const t = (Math.abs(angle) * Math.PI) / 180;
    const [a, b] = r.turn % 180 ? [first.info.height, first.info.width] : [first.info.width, first.info.height];
    const scale = Math.cos(t) + Math.max(a / b, b / a) * Math.sin(t);
    const width = Math.max(1, Math.floor(a / scale)),
      height = Math.max(1, Math.floor(b / scale));
    img.extract({
      left: Math.floor((rotated.info.width - width) / 2),
      top: Math.floor((rotated.info.height - height) / 2),
      width,
      height,
    });
  }

  if (r.sharpen > 0 || r.texture > 0)
    img.sharpen({
      sigma: 0.5 + Math.max(0, r.texture) / 50,
      m1: Math.max(0, r.sharpen) / 40,
      m2: 1 + Math.max(0, r.sharpen) / 50,
    });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  // Blend a low-pass estimate only where local luminance is similar.
  if (r.noise > 0) {
    const smooth = await sharp(data, { raw: info })
      .blur(0.5 + r.noise / 40)
      .raw()
      .toBuffer();
    for (let i = 0; i < data.length; i += 3) {
      const delta =
        (data[i] - smooth[i]) * 0.21 + (data[i + 1] - smooth[i + 1]) * 0.72 + (data[i + 2] - smooth[i + 2]) * 0.07;
      const weight = r.noise / 100 / (1 + (delta / (4 + r.noise * 0.22)) ** 2);
      for (let j = i; j < i + 3; j++) data[j] = Math.round(data[j] + weight * (smooth[j] - data[j]));
    }
  }
  if (r.lens) distort(data, info.width, info.height, r.lens / 200);
  if (r.clarity) {
    const soft = await sharp(data, { raw: info }).blur(6).raw().toBuffer();
    for (let i = 0; i < data.length; i++)
      data[i] = clamp(data[i] + ((data[i] - soft[i]) * r.clarity) / 75, 0, 255);
  }
  const alpha = ['portrait', 'background'].includes(r.mask)
    ? await matte(data, info.width, info.height, dir)
    : null;
  tone(data, info.width, info.height, r, alpha);
  return sharp(data, { raw: info });
}

/**
 * Develops RAW files with darktable, if it is installed. Studio takes the plain light the sensor recorded,
 * in 16 bits, and gives it a finished look that keeps everything beyond white for the editor to bring back.
 */
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import piexif from 'piexifjs';

const run = promisify(execFile);
export const rawTypes = ['.dng', '.nef', '.cr2', '.cr3', '.arw', '.raf', '.rw2', '.orf', '.pef'];
const darktable = () =>
  process.env.LUSIL_DARKTABLE ||
  (process.platform === 'darwin' ? '/Applications/darktable.app/Contents/MacOS/darktable-cli' : 'darktable-cli');
const KEEP = 24; // developed files; they are large, and can be made again from the RAW

function check(file) {
  const header = Buffer.alloc(16);
  const handle = openSync(file, 'r');
  readSync(handle, header, 0, 16, 0);
  closeSync(handle);
  if (!/^(II|MM|FUJIFILMCCD-RAW|.{4}ftypcrx)/s.test(header.toString('latin1'))) throw Error('Unrecognised RAW header');
}
/** One job at a time: darktable is heavy, and two would fight over its settings folder. */
let line = Promise.resolve();
function darktableTo(...args) {
  const job = line.then(() => develop(...args));
  line = job.catch(() => {});
  return job;
}
async function develop(file, out, dir, options = [], conf = []) {
  mkdirSync(dir, { recursive: true });
  try {
    await run(
      darktable(),
      [file, out, '--hq', 'true', ...options, '--core', '--configdir', dir, '--library', ':memory:', '--disable-opencl', ...conf.flatMap((c) => ['--conf', c])],
      { cwd: dir, timeout: 120000, windowsHide: true }
    );
    return await sharp(out).metadata();
  } catch (e) {
    throw Error(
      e.code === 'ENOENT'
        ? 'Install darktable or set LUSIL_DARKTABLE to darktable-cli.'
        : 'darktable could not render this file. Check camera support.'
    );
  }
}

/**
 * Sensor light → picture, as a table over 16-bit sRGB. A touch brighter with more contrast, like a camera's
 * own JPEG, then the engine's shoulder (roll() in kernel.js), which it can undo exactly.
 */
export const LOOK = 1; // Saved with each RAW. If the look ever changes, add a new number, so finished edits keep theirs.
let look;
export function lookTable() {
  if (look) return look;
  look = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) {
    const x = i / 65535;
    const light = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    const bright = 0.18 * ((light * 1.6) / 0.18) ** 1.2;
    const rolled = Math.min(1, bright / (1 + bright ** 2.5) ** 0.4 / 0.97);
    look[i] = Math.round(65535 * (rolled <= 0.0031308 ? rolled * 12.92 : 1.055 * rolled ** (1 / 2.4) - 0.055));
  }
  return look;
}

/** Camera details for the JPEG, without maker notes or an old thumbnail. */
function details(exif) {
  if (!exif) return null;
  try {
    const text = exif.toString('latin1');
    const all = piexif.load(text.startsWith('Exif') ? text : 'Exif\0\0' + text);
    delete all.Exif[piexif.ExifIFD.MakerNote];
    delete all.Exif[piexif.ExifIFD.PixelXDimension];
    delete all.Exif[piexif.ExifIFD.PixelYDimension];
    all['0th'][piexif.ImageIFD.Orientation] = 1;
    all['1st'] = {};
    all.thumbnail = null;
    const out = Buffer.from(piexif.dump(all), 'latin1');
    return out.length < 65000 ? out : null;
  } catch {
    return null;
  }
}
function withDetails(jpeg, exif) {
  const kept = details(exif);
  if (!kept) return jpeg;
  const mark = Buffer.from([0xff, 0xe1, 0, 0]);
  mark.writeUInt16BE(kept.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), mark, kept, jpeg.subarray(2)]);
}

export const developedPath = (localDir, id) => join(localDir, 'cache', 'raw', id + '.tif');

/** Makes the 16-bit picture, and with `jpeg` returns a JPEG that looks the same. */
export async function developRaw(file, id, localDir, { jpeg = false } = {}) {
  check(file);
  const folder = join(localDir, 'cache', 'raw');
  mkdirSync(folder, { recursive: true });
  const target = developedPath(localDir, id);
  const work = join(folder, id + '.work.png');
  const temporary = join(folder, id + '.work.tif');
  try {
    const { depth, exif, xmp } = await darktableTo(file, work, join(localDir, 'darktable'), ['--icc-type', 'SRGB', '--apply-custom-presets', 'false'], [
      'plugins/darkroom/workflow=none',
      'plugins/imageio/format/png/bpp=16',
      'plugins/imageio/format/png/compression=1',
    ]);
    // darktable lists the steps it took. A tone curve of its own would spoil the sensor's plain light.
    const steps = [...String(xmp || '').matchAll(/darktable:operation="(\w+)"\s+darktable:enabled="1"/g)].map((m) => m[1]);
    if (depth !== 'ushort' || !steps.includes('demosaic') || steps.some((name) => /exposure|filmic|sigmoid|agx|curve|channelmixer|colorbalance|tone/.test(name)))
      throw Error('darktable did not return plain 16 bits');
    const { data, info } = await sharp(work).removeAlpha().toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
    const bytes = data.byteOffset % 2 ? Uint8Array.from(data) : data;
    const pixels = new Uint16Array(bytes.buffer, bytes.byteOffset, data.length / 2);
    const table = lookTable();
    for (let i = 0; i < pixels.length; i++) pixels[i] = table[pixels[i]];
    const raw = { width: info.width, height: info.height, channels: 3 };
    await sharp(pixels, { raw }).toColourspace('rgb16').tiff({ compression: 'none' }).toFile(temporary);
    renameSync(temporary, target);
    tidy(folder, id);
    if (!jpeg) return null;
    return withDetails(await sharp(target).toColourspace('srgb').jpeg({ quality: 98, chromaSubsampling: '4:4:4' }).toBuffer(), exif);
  } finally {
    rmSync(work, { force: true });
    rmSync(temporary, { force: true });
  }
}
function tidy(folder, id) {
  const files = readdirSync(folder).filter((name) => /^[\w-]+\.tif$/.test(name) && name !== id + '.tif');
  const oldest = files.map((name) => [statSync(join(folder, name)).mtimeMs, name]).sort((a, b) => b[0] - a[0]);
  for (const [, name] of oldest.slice(KEEP - 1))
    try {
      rmSync(join(folder, name), { force: true });
    } catch {} // In use. It goes next time.
}

/** darktable's own JPEG, for versions that cannot give Studio 16 bits. */
export async function plainJpeg(file, out, localDir) {
  check(file);
  await darktableTo(file, out, join(localDir, 'darktable'));
}

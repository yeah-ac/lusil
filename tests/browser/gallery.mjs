/** A small demo gallery, and Studio running on a throwaway copy of it. */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
/** Set LUSIL_STUDIO to an unpacked npm archive to test exactly what would be published. */
export const studioDir = resolve(process.env.LUSIL_STUDIO || join(repo, 'packages/studio'));
const require = createRequire(join(studioDir, 'package.json'));
export const sharp = require('sharp');

/** Draws a photo from a function of position (0–1) that returns 0–255 colours. */
function draw(width, height, colour) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 3) data.set(colour((x + 0.5) / width, (y + 0.5) / height), i);
  return sharp(data, { raw: { width, height, channels: 3 } });
}
export const CORNERS = { topLeft: [200, 60, 60], topRight: [60, 170, 70], bottomLeft: [70, 80, 200], bottomRight: [190, 180, 60] };
/** How far the horizon photo leans, in degrees. */
export const LEAN = 3;

/** Makes the gallery once. Every test then works on its own copy. */
export async function seed(root) {
  const originals = join(root, 'public/original/demo');
  mkdirSync(originals, { recursive: true });
  for (const name of ['seine', 'coffee']) cpSync(join(repo, 'demo/photos', name + '.jpg'), join(originals, name + '.jpg'));
  // The library's map would fetch its tiles from another computer.
  const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  writeFileSync(join(root, 'lusil.config.json'), JSON.stringify({ map: { tiles: blank }, geocoder: null }));
  const save = (image, name) => image.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toFile(join(originals, name + '.jpg'));
  // Plain grey shows exactly what an adjustment did, and where.
  await save(draw(900, 600, () => [118, 118, 118]), 'grey');
  // A different colour in each corner shows which way up a picture is.
  await save(draw(900, 600, (x, y) => CORNERS[(y < 0.5 ? 'top' : 'bottom') + (x < 0.5 ? 'Left' : 'Right')]), 'corners');
  // Sea and sky, with the horizon falling to the right.
  const slope = Math.tan((LEAN * Math.PI) / 180) * (900 / 600);
  await save(draw(900, 600, (x, y) => {
    const sea = Math.min(1, Math.max(0, (y - 0.5 - (x - 0.5) * slope) * 200 + 0.5)); // a soft edge, as a lens draws it
    return [190 - 150 * sea, 205 - 135 * sea, 225 - 130 * sea];
  }), 'horizon');
  execFileSync(process.execPath, [join(studioDir, 'build.mjs'), '--root', root], { stdio: 'pipe' });
}

function freePort() {
  return new Promise((done, failed) => {
    const probe = createServer().once('error', failed);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

/**
 * Stands in for darktable: copies a prepared picture to wherever it is asked to write, and waits while
 * the file `hold` exists.
 */
function darktable(folder) {
  const [cli, picture, hold] = ['darktable-cli', 'picture.png', 'hold'].map((name) => join(folder, name));
  writeFileSync(cli, `#!${process.execPath}
const fs = require('node:fs');
const pause = new Int32Array(new SharedArrayBuffer(4));
while (fs.existsSync(${JSON.stringify(hold)})) Atomics.wait(pause, 0, 0, 25);
fs.copyFileSync(${JSON.stringify(picture)}, process.argv[3]);
`);
  chmodSync(cli, 0o755);
  return {
    cli,
    hold: () => writeFileSync(hold, ''),
    release: () => rmSync(hold, { force: true }),
    /** The light the next RAW file recorded: a function of position (0–1) that returns 0–1 colours. */
    async expose(width, height, light) {
      const data = new Uint16Array(width * height * 3);
      for (let y = 0, i = 0; y < height; y++)
        for (let x = 0; x < width; x++, i += 3) data.set(light((x + 0.5) / width, (y + 0.5) / height).map((v) => Math.round(v * 65535)), i);
      const steps = ['demosaic', 'colorin'].map((name) => `<li darktable:operation="${name}" darktable:enabled="1"/>`).join('');
      await sharp(data, { raw: { width, height, channels: 3 } }).withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/">${steps}</x:xmpmeta>`).toColourspace('rgb16').png().toFile(picture);
    },
  };
}

/** Starts Studio on a copy of `seeded`, on a port of its own. */
export async function startStudio(seeded) {
  const work = mkdtempSync(join(tmpdir(), 'lusil-browser-'));
  const root = join(work, 'gallery');
  cpSync(seeded, root, { recursive: true });
  const raw = darktable(work);
  const port = await freePort();
  const url = 'http://127.0.0.1:' + port;
  const env = { ...process.env, LUSIL_DARKTABLE: raw.cli, GIT_CEILING_DIRECTORIES: work };
  for (const name of ['ADMIN_PORT', 'LUSIL_ROOT']) delete env[name];
  const server = spawn(process.execPath, [join(studioDir, 'server.mjs'), '--root', root, '--port', String(port), '--no-ai'], { env });
  const ended = new Promise((done) => server.once('exit', done));
  let log = '';
  await new Promise((done, failed) => {
    for (const stream of [server.stdout, server.stderr])
      stream.on('data', (text) => {
        log += text;
        if (log.includes(url)) done();
      });
    ended.then(() => failed(Error('Studio stopped:\n' + log)));
  });
  const post = async (path, body, type) => {
    const res = await fetch(url + path, { method: 'POST', headers: { 'X-Gallery-Admin': '1', 'Content-Type': type }, body });
    if (!res.ok) throw Error((await res.json()).error);
    return res.headers.get('content-type').includes('json') ? res.json() : Buffer.from(await res.arrayBuffer());
  };
  return {
    url, root, raw,
    log: () => log,
    /** Where Studio keeps a photo, by its name in the gallery. */
    key: (name) => `/small/demo/${name}.jpg`,
    file: (...path) => join(root, ...path),
    develop: (action, body) => post('/api/develop', JSON.stringify({ ...body, action }), 'application/json'),
    /** Adds a RAW file as a photo of its own. */
    importRaw: (name) => post('/api/develop/source?' + new URLSearchParams({ name: name + '.dng', album: 'demo' }), 'II*\0 not really a photograph', 'application/octet-stream'),
    async stop() {
      raw.release();
      server.kill();
      await ended;
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

/** Decoded 8-bit pixels of an image file. */
export async function pixels(file) {
  const { data, info } = await sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return { data, ...info };
}
/** How far apart two pictures of the same size are: the average in levels, and the share clearly off. */
export async function compare(a, b) {
  const [one, two] = await Promise.all([pixels(a), pixels(b)]);
  if (one.width !== two.width || one.height !== two.height) throw Error(`${one.width} × ${one.height} is not ${two.width} × ${two.height}`);
  let total = 0;
  let far = 0;
  for (let i = 0; i < one.data.length; i++) {
    const away = Math.abs(one.data[i] - two.data[i]);
    total += away;
    far += away > 4;
  }
  return { average: total / one.data.length, far: far / one.data.length };
}
/** Average colour of part of an image file. The box is in fractions of its size. */
export async function colourOf(file, [x, y, w, h] = [0, 0, 1, 1]) {
  const { data, width, height } = await pixels(file);
  const sum = [0, 0, 0];
  let count = 0;
  for (let j = Math.floor(y * height); j < (y + h) * height; j++)
    for (let i = Math.floor(x * width); i < (x + w) * width; i++, count++) for (let c = 0; c < 3; c++) sum[c] += data[(j * width + i) * 3 + c];
  return sum.map((n) => n / count);
}

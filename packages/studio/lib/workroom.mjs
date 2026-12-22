import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  rmSync,
  statSync,
  realpathSync,
} from 'node:fs';
import { join, sep, extname, basename } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { readJson, writeJsonAtomic } from './files.mjs';
import { renderPhoto, recipe } from './develop.mjs';

const run = promisify(execFile);
const rawTypes = ['.dng', '.nef', '.cr2', '.cr3', '.arw', '.raf', '.rw2', '.orf', '.pef'];
const dt =
  process.env.LUSIL_DARKTABLE ||
  (process.platform === 'darwin' ? '/Applications/darktable.app/Contents/MacOS/darktable-cli' : 'darktable-cli');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const fingerprint = (file) => hash(readFileSync(file));

export function workingDir(config, rel) {
  return join(config.localDir, 'develop', hash(rel));
}

// Only the built-in adapter consumes these local renders. A later reprocess
// uses the active version unless the original has changed or was discarded.
export function currentRender(config, rel) {
  if (!config.localDir) return;
  const dir = workingDir(config, rel);
  const state = readJson(join(dir, 'versions.json'), null);
  if (
    !state?.active ||
    !existsSync(join(config.originalsDir, rel)) ||
    state.original !== fingerprint(join(config.originalsDir, rel))
  )
    return;
  const file = join(dir, state.active + '.jpg');
  if (!existsSync(file)) throw Error('Missing local render. Restore your Develop backup or reset this photo.');
  return file;
}

async function convertRaw(file, out, dir) {
  const header = readFileSync(file).subarray(0, 16).toString('latin1');
  if (!/^(II|MM|FUJIFILMCCD-RAW|.{4}ftypcrx)/s.test(header)) throw Error('Unrecognised RAW header');
  try {
    await run(
      dt,
      [file, out, '--hq', 'true', '--core', '--configdir', dir, '--library', ':memory:', '--disable-opencl'],
      { cwd: dir, timeout: 120000, windowsHide: true }
    );
    await sharp(out).metadata();
  } catch (e) {
    throw Error(
      e.code === 'ENOENT'
        ? 'Install darktable or set LUSIL_DARKTABLE to darktable-cli.'
        : 'darktable could not render this file. Check camera support.'
    );
  }
}

async function receive(req, max = 200 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) throw Error('File exceeds the local import limit.');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export class Workroom {
  constructor(store, pipeline) {
    this.store = store;
    this.pipeline = pipeline;
    this.config = store.config;
    this.library = join(store.config.localDir, 'collections.json');
    this.busy = false;
    this.cache = new Map();
  }

  fingerprint(file) {
    const stat = statSync(file);
    const cached = this.cache.get(file);
    if (cached?.mtime === stat.ctimeMs) return cached.value;
    const value = fingerprint(file);
    this.cache.set(file, { mtime: stat.ctimeMs, value });
    return value;
  }

  info(key) {
    const entry = this.store.byKey.get(key);
    if (!entry) throw Error('Select a library photograph.');
    const rel = this.store.relFor(entry);
    const dir = workingDir(this.config, rel);
    const file = join(this.config.originalsDir, rel);
    const available = existsSync(file);
    if (available && !realpathSync(file).startsWith(realpathSync(this.config.originalsDir) + sep))
      throw Error('Invalid original');
    const original = available ? this.fingerprint(file) : null;
    let state = readJson(join(dir, 'versions.json'), null);
    if (!state || state.original !== original) state = { original, versions: [], active: null };
    const source = available ? file : this.store.absolute(entry.file);
    if (
      !existsSync(source) ||
      (!available && !realpathSync(source).startsWith(realpathSync(this.config.publicDir) + sep))
    )
      throw Error('Source unavailable');
    return { entry, rel, dir, file, available, state, source };
  }

  async upload(req, url) {
    const key = url.searchParams.get('key');
    const name = basename(url.searchParams.get('name') || '');
    const ext = extname(name).toLowerCase();
    const raw = rawTypes.includes(ext);
    if (!raw && !['.jpg', '.jpeg', '.png'].includes(ext))
      throw Error('Select a photograph or a supported RAW file');
    const data = await receive(req);
    const id = randomUUID();
    const folder = join(this.config.localDir, 'sources');
    mkdirSync(folder, { recursive: true });
    const source = join(folder, id + ext);
    const rendered = join(folder, id + '.jpg');
    writeFileSync(source, data, { flag: 'wx' });
    try {
      if (raw) {
        const cache = join(this.config.localDir, 'darktable');
        mkdirSync(cache, { recursive: true });
        await convertRaw(source, rendered, cache);
      } else {
        const meta = await sharp(data).metadata();
        if (!['jpeg', 'png'].includes(meta.format)) throw Error('Invalid image');
        if (source !== rendered)
          await sharp(data).autoOrient().withMetadata().jpeg({ quality: 98 }).toFile(rendered);
      }
      let target = key;
      if (!target) {
        const result = await this.pipeline.importStream(Readable.from([readFileSync(rendered)]), {
          album: url.searchParams.get('album'),
          name: basename(name, extname(name)) + '.jpg',
        });
        if (result.status !== 'imported') throw Error(result.message);
        while (['queued', 'processing'].includes(this.pipeline.items.get(result.rel)?.state))
          await new Promise((resolve) => setTimeout(resolve, 100));
        target = result.key;
      }
      const { dir, state } = this.info(target);
      mkdirSync(dir, { recursive: true });
      state.sources = [...(state.sources || []), { id, name, raw }];
      writeJsonAtomic(join(dir, 'versions.json'), state);
      return { id, key: target };
    } catch (e) {
      rmSync(source, { force: true });
      rmSync(rendered, { force: true });
      throw e;
    }
  }

  async request(body) {
    const { action, key } = body;
    if (action === 'library') {
      if (body.value) {
        if (JSON.stringify(body.value).length > 4e6) throw Error('Collection settings too large');
        writeJsonAtomic(this.library, body.value);
      }
      return readJson(this.library, {});
    }
    const { entry, rel, dir, available, state, source } = this.info(key);
    if (!available && !['quality', 'detail', 'info', 'preview', 'export'].includes(action))
      throw Error('Restore the original first.');
    const input = body.source && state.sources?.find((s) => s.id === body.source);
    if (body.source && !input) throw Error('Missing source version');
    const file = input ? join(this.config.localDir, 'sources', input.id + '.jpg') : source;
    if (action === 'info') {
      const exifr = (await import('exifr/dist/full.esm.mjs')).default;
      const exif = (await exifr.parse(file, { xmp: true, iptc: true }).catch(() => null)) || {};
      const meta = await sharp(file).metadata();
      return {
        ...state,
        available,
        canApply: available && this.store.adapter.name === 'default',
        width: meta.autoOrient.width,
        height: meta.autoOrient.height,
        lens: exif.LensModel,
        rating: exif.Rating,
        label: exif.Label,
        creator: exif.Artist || exif.Byline,
        copyright: exif.Copyright,
      };
    }
    if (action === 'quality') {
      const { data, info } = await sharp(file)
        .autoOrient()
        .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const w = info.width;
      let edge = 0,
        black = 0,
        white = 0;
      for (let i = w + 1; i < data.length - w - 1; i++) {
        if (i % w === 0 || i % w === w - 1) continue;
        edge += Math.abs(4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w]);
        black += data[i] < 5;
        white += data[i] > 250;
      }
      return { key, detail: edge / data.length, clipped: (black + white) / data.length };
    }
    if (action === 'detail') {
      const {
        autoOrient: { width, height },
      } = await sharp(file).metadata();
      const size = (n, max) => Math.min(max, Math.max(1, Math.round(Number(n) || max)));
      const w = Math.min(width, size(body.width, 2400)),
        h = Math.min(height, size(body.height, 1800));
      const offset = (v, n) => Math.round(n * Math.max(0, Math.min(1, Number(v) || 0)));
      return sharp(file)
        .autoOrient()
        .extract({ left: offset(body.x, width - w), top: offset(body.y, height - h), width: w, height: h })
        .jpeg({ quality: 96 })
        .toBuffer();
    }
    const r = recipe(body.recipe);
    if (action === 'preview' || action === 'export') {
      const size = action === 'preview' ? 1100 : ({ web: 2048, print: 6000, full: 0 }[body.profile] ?? 3200);
      const image = await renderPhoto(file, r, size, this.config.localDir);
      return image.jpeg({ quality: action === 'preview' ? 88 : body.profile === 'web' ? 86 : 97 }).toBuffer();
    }
    mkdirSync(dir, { recursive: true });
    const manifest = join(dir, 'versions.json');
    if (action === 'copy') {
      state.versions.push({
        id: randomUUID(),
        source: input?.id,
        recipe: r,
        name: String(body.name || 'Copy').slice(0, 80),
        virtual: true,
      });
      writeJsonAtomic(manifest, state);
      return state;
    }
    if (action !== 'apply' || !available || this.store.adapter.name !== 'default')
      throw Error('Gallery rendering requires an original and the built-in image pipeline. Use Export instead.');
    if (this.pipeline.items.get(rel)?.state === 'processing') throw Error('Wait for processing to finish.');
    const id = randomUUID();
    const version = { id, source: input?.id, recipe: r, name: new Date().toLocaleString() };
    const previous = structuredClone(state);
    const previousEmbedded = this.store.embedded.get(key);
    const previousOverride = structuredClone(this.store.overrides?.[entry.id]);
    if (!body.reset) {
      const image = await renderPhoto(
        file,
        r,
        Math.max(3200, this.config.defaultPipeline.display.width),
        this.config.localDir
      );
      // Deliberately omit embedded previews, location and private face metadata.
      await this.store.ensureEmbedded([entry.id]);
      const embedded = this.store.embedded.get(key);
      const fields = { Make: entry.Make, Model: entry.Model, ImageDescription: embedded?.ImageDescription };
      const camera = {};
      const date = embedded?.CreateDate || entry.CreateDate;
      if (date) {
        const d = new Date(date);
        const stamp = new Date(+d - d.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 19)
          .replaceAll('-', ':')
          .replace('T', ' ');
        camera.DateTimeOriginal = stamp;
        camera.DateTimeDigitized = stamp;
      }
      for (const field of ['FocalLength', 'FNumber', 'ExposureTime', 'ApertureValue']) {
        if (+entry[field] > 0) camera[field] = Math.round(+entry[field] * 1000000) + '/1000000';
      }
      if (+entry.ISO > 0) camera.ISOSpeedRatings = String(entry.ISO);
      const ifd = Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string' && v));
      if (Object.keys(ifd).length || Object.keys(camera).length) image.withExif({ IFD0: ifd, IFD2: camera });
      await image.jpeg({ quality: 98 }).toFile(join(dir, id + '.jpg'));
      state.versions.push(version);
    }
    state.active = body.reset ? null : id;
    const outputs = this.store.adapter.outputs(rel);
    const backups = outputs.map((path, i) => (existsSync(path) ? join(dir, id + '-' + i + '.bak') : null));
    for (const [i, path] of outputs.entries()) if (backups[i]) copyFileSync(path, backups[i]);
    try {
      writeJsonAtomic(manifest, state);
      await this.store.adapter.processOriginal(rel, { force: true });
      const gps = await this.pipeline.privacy?.protectFiles(rel);
      const raw = await this.store.adapter.describe(rel, { overrides: {} });
      if (!raw) throw Error('Could not read gallery output');
      this.store.upsert(raw);
      if (!body.reset) {
        if (entry.Keywords?.length) await this.store.edit([key], { type: 'setTags', tags: entry.Keywords });
        if (entry.latitude !== '' && entry.latitude != null && this.config.showLocations !== false)
          await this.store.pinLocation(key, { lat: +entry.latitude, lng: +entry.longitude });
      }
      await this.pipeline.privacy?.protectEntry(key, gps);
      if (this.store.faceIndex.photos[key]) {
        delete this.store.faceIndex.photos[key];
        this.store.saveFaceIndex();
      }
      this.pipeline.ai?.enqueue([key]);
      await this.store.refreshGit();
      this.store.emit('change', { keys: [key] });
      return state;
    } catch (e) {
      writeJsonAtomic(manifest, previous);
      outputs.forEach((path, i) => (backups[i] ? copyFileSync(backups[i], path) : rmSync(path, { force: true })));
      if (!body.reset) rmSync(join(dir, id + '.jpg'), { force: true });
      if (this.store.overrides) {
        if (previousOverride) this.store.overrides[entry.id] = previousOverride;
        else delete this.store.overrides[entry.id];
        this.store.saveOverrides();
      }
      this.store.upsert(entry);
      if (previousEmbedded) this.store.embedded.set(key, previousEmbedded);
      else this.store.embedded.delete(key);
      throw e;
    } finally {
      for (const path of backups) if (path) rmSync(path, { force: true });
    }
  }
}

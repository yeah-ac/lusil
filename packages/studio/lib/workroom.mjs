import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  renameSync,
  copyFileSync,
  rmSync,
  statSync,
  realpathSync,
} from 'node:fs';
import { join, sep, extname, basename } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { readJson, writeJsonAtomic } from './files.mjs';
import { analyse, findSubject, finish, recipe, setUp } from './develop.mjs';
import { toolFor } from './painting.mjs';
import { LOOK, developRaw, developedPath, plainJpeg, rawTypes } from './raw.mjs';
import { Objects } from './objects.mjs';
import { FRAMING, follow, isSettled, objectKey, shapeOf } from '../public/js/develop.js';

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

/** Bytes for the editor: a header, then each part on a four-byte boundary. unpack() in renderer.js reads it. */
function packet(header, parts) {
  const bytes = Object.entries(parts).filter(([, part]) => part).map(([name, part]) => [name, Buffer.from(part.buffer, part.byteOffset, part.byteLength), { 1: 'Uint8Array', 2: 'Uint16Array', 4: 'Float32Array' }[part.BYTES_PER_ELEMENT]]);
  const even = (n) => Math.ceil(n / 4) * 4;
  const json = JSON.stringify({ ...header, parts: bytes.map(([name, part, kind]) => [name, kind, part.length]) });
  const text = Buffer.from(json.padEnd(json.length + even(Buffer.byteLength(json)) - Buffer.byteLength(json)));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(text.length);
  return { type: 'application/octet-stream', parts: [length, text, ...bytes.flatMap(([, part]) => [part, Buffer.alloc(even(part.length) - part.length)])] };
}

/** 16-bit whole numbers (0–1) → half floats, which every graphics chip can blend. */
let half;
function halves() {
  if (half) return half;
  half = new Uint16Array(65536);
  for (let i = 1; i < 65536; i++) {
    const x = i / 65535;
    const power = Math.max(-14, Math.floor(Math.log2(x)));
    const part = Math.round((x / 2 ** power) * 1024);
    // Rounding up to the next power carries over by itself.
    half[i] = power === -14 && part < 1024 ? part : ((power + 14) << 10) + part;
  }
  return half;
}

/** Reads exactly `size` bytes. */
async function receiveExactly(req, size) {
  const out = Buffer.allocUnsafe(size);
  let at = 0;
  for await (const part of req) {
    if (at + part.length > size) throw Error('Unexpected picture size');
    part.copy(out, at);
    at += part.length;
  }
  if (at !== size) throw Error('Unexpected picture size');
  return out;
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
    this.maps = new Map();
    this.tickets = new Map();
    this.objects = new Objects(store.config.localDir);
  }

  /** Keeps the last few results worked out from a file, so moving between photos stays quick. */
  remember(kind, file, make) {
    const id = kind + this.fingerprint(file);
    let result = this.maps.get(id);
    this.maps.delete(id);
    result ||= make().catch((error) => {
      this.maps.delete(id);
      throw error;
    });
    this.maps.set(id, result);
    if (this.maps.size > 24) this.maps.delete(this.maps.keys().next().value);
    return result;
  }
  analysis(file) {
    return this.remember('analysis', file, () => analyse(file));
  }
  async setUp(file, values, limit, dir) {
    const subject = () => this.remember('subject', file, () => findSubject(file, this.config.localDir));
    const object = (mask) => this.object(file, mask, dir);
    return setUp(file, values, limit, this.config.localDir, { analysis: await this.analysis(file), subject, object });
  }
  objectFile(file, mask, dir) {
    return join(dir, 'selections', hash(this.fingerprint(file) + objectKey(mask)) + '.png');
  }
  /**
   * What an object mask selects. The answer is kept beside the edit, so an edit always looks the same,
   * even without the model or after it is replaced by a better one. `quick` gives a rough outline sooner, to
   * look at while the real one is made. That is never kept.
   */
  async object(file, mask, dir, quick = false) {
    if (isSettled(mask)) {
      const kept = this.objectFile(file, mask, dir);
      if (existsSync(kept)) {
        const { data, info } = await sharp(kept).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height, points: mask.points };
      }
    }
    const found = await this.objects.find(this.fingerprint(file), file, mask.points, quick);
    if (quick) return found;
    const target = this.objectFile(file, found, dir);
    const tmp = target + '.' + randomUUID();
    mkdirSync(join(dir, 'selections'), { recursive: true });
    await sharp(found.data, { raw: { width: found.width, height: found.height, channels: 1 } }).png().toFile(tmp);
    renameSync(tmp, target);
    return found;
  }
  /** Forgets selections that no saved version or draft uses any more. */
  tidyObjects(dir, state, source) {
    const folder = join(dir, 'selections');
    if (!existsSync(folder)) return;
    const { localDir } = this.config;
    const files = [source, ...(state.sources || []).flatMap(({ id, deep }) => [join(localDir, 'sources', id + '.jpg'), ...(deep ? [developedPath(localDir, id)] : [])])];
    const used = new Set();
    for (const edit of [state.draft, ...state.versions])
      for (const mask of edit?.recipe?.masks || [])
        if (mask.type === 'object') for (const file of files) used.add(basename(this.objectFile(file, mask, dir)));
    for (const name of readdirSync(folder)) if (!used.has(name)) rmSync(join(folder, name), { force: true });
  }
  /** 16-bit pixels for the live preview as half floats, or word that the photo hasn't any. */
  async deepPixels(file, long) {
    if ((await sharp(file).metadata()).depth !== 'ushort') return { deep: false };
    const { data, info } = await sharp(file).autoOrient().resize(long, long, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
    const bytes = data.byteOffset % 2 ? Uint8Array.from(data) : data;
    const pixels = new Uint16Array(bytes.buffer, bytes.byteOffset, data.length / 2);
    const table = halves();
    for (let i = 0; i < pixels.length; i++) pixels[i] = table[pixels[i]];
    return packet({ width: info.width, height: info.height }, { half: pixels });
  }
  /** The longest side of a finished file, or 0 for full size. */
  sizeFor(use) {
    return { preview: 1600, web: 2048, print: 6000, full: 0 }[use] ?? Math.max(3200, this.config.defaultPipeline.display.width);
  }
  ticket(file, values, limit) {
    return hash([this.fingerprint(file), JSON.stringify(values), limit].join('|'));
  }

  /**
   * Finished files are painted by the editor's graphics chip when it can, because that is far quicker.
   * Studio frames the photo and hands out the pixels with a ticket for exactly this photo, edit and size.
   * It also paints a few rows itself, so a result that isn't right is never used.
   */
  async frame(file, values, limit, dir) {
    const task = await this.setUp(file, values, limit, dir);
    if (task.painted) return { ready: true };
    const { width, height, pixels, softened } = task;
    // At least one row from every strip the renderer paints (512 rows), never at the same place in it.
    const count = Math.max(6, Math.ceil(height / 512));
    const rows = [...new Set(Array.from({ length: count }, (_, i) => Math.floor(((i + ((i * 0.37 + 0.2) % 1)) / count) * height)))];
    const row = (from, y) => from.subarray(y * width * 3, (y + 1) * width * 3);
    const expected = rows.map((y) => {
      const out = new Uint8Array(width * 3);
      toolFor({ ...task, pixels: row(pixels, y), softened: softened && row(softened, y), out })(0, 1, y);
      return out;
    });
    const id = this.ticket(file, task.recipe, limit);
    this.tickets.delete(id);
    this.tickets.set(id, { task, rows, expected });
    while (this.tickets.size > 2) this.tickets.delete(this.tickets.keys().next().value);
    clearTimeout(this.tidy);
    this.tidy = setTimeout(() => this.tickets.clear(), 60000);
    this.tidy.unref();
    const { guide, medium, colours, guideSize, mediumSize, air, size, rasters } = task;
    const masks = (task.recipe.masks || []).filter((m) => !m.off);
    const people = rasters.find((r, i) => ['subject', 'background'].includes(masks[i].type));
    const objects = new Map(masks.flatMap((m, i) => (m.type === 'object' ? [[objectKey(m), rasters[i].selected]] : [])));
    return packet(
      { ticket: id, width, height, maps: { width: size[0], height: size[1], air, guideSize, mediumSize }, objects: [...objects.keys()] },
      { pixels, softened, guide, medium, colours, subject: people?.data, ...Object.fromEntries([...objects.values()].map((data, i) => ['object' + i, data])) }
    );
  }
  /** Takes painted RGBA pixels back. */
  async painted(req, id) {
    const ticket = this.tickets.get(id);
    if (!ticket) throw Error('This picture is no longer needed.');
    const { width, height } = ticket.task;
    const data = await receiveExactly(req, width * height * 4);
    let total = 0;
    let far = 0;
    ticket.rows.forEach((y, i) => {
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) {
          const away = Math.abs(data[(y * width + x) * 4 + c] - ticket.expected[i][x * 3 + c]);
          total += away;
          far += away > 4;
        }
    });
    const checked = ticket.rows.length * width * 3;
    const match = total / checked < 0.6 && far / checked < 0.005;
    if (match) Object.assign(ticket, { data, task: { width, height } });
    return { match, difference: +(total / checked).toFixed(3) };
  }
  /** A finished picture. `deep` keeps 16 bits, which only the processor can do. */
  async render(file, values, limit, dir, deep = false) {
    const id = this.ticket(file, recipe(values), limit);
    const ticket = this.tickets.get(id);
    this.tickets.delete(id);
    if (ticket?.data && !deep) {
      const { width, height } = ticket.task;
      return sharp(ticket.data, { raw: { width, height, channels: 4 } }).removeAlpha().toColourspace('srgb');
    }
    return finish(ticket?.task.pixels ? ticket.task : await this.setUp(file, values, limit, dir), deep);
  }

  /** Which photos have an unapplied edit ('draft') or an edited gallery version ('edited'). */
  edits(keys = []) {
    const out = {};
    for (const key of keys) {
      const entry = this.store.byKey.get(key);
      const state = entry && readJson(join(workingDir(this.config, this.store.relFor(entry)), 'versions.json'), null);
      if (state?.draft) out[key] = 'draft';
      else if (state?.active) out[key] = 'edited';
    }
    return out;
  }

  fingerprint(file) {
    if (file.startsWith(join(this.config.localDir, 'cache', 'raw') + sep)) return basename(file); // large, and never changes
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
    let deep = false;
    writeFileSync(source, data, { flag: 'wx' });
    try {
      if (raw) {
        try {
          writeFileSync(rendered, await developRaw(source, id, this.config.localDir, { jpeg: true }));
          deep = true;
        } catch (error) {
          if (!/16 bits|could not render/.test(error.message)) throw error;
          await plainJpeg(source, rendered, this.config.localDir);
        }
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
      state.sources = [...(state.sources || []), { id, name, raw, deep, look: deep ? LOOK : undefined }];
      // A photo that arrived as a RAW file opens as one.
      if (deep && !key) state.base = id;
      writeJsonAtomic(join(dir, 'versions.json'), state);
      return { id, key: target };
    } catch (e) {
      rmSync(source, { force: true });
      rmSync(rendered, { force: true });
      throw e;
    }
  }

  /** The picture behind a paired source. A RAW file is developed again if its 16-bit copy was cleared. */
  async pictureOf({ id, name, deep }) {
    const folder = join(this.config.localDir, 'sources');
    const flat = join(folder, id + '.jpg');
    if (!deep) return flat;
    const file = developedPath(this.config.localDir, id);
    if (existsSync(file)) return file;
    this.developing ||= new Map();
    if (!this.developing.has(id)) {
      const job = developRaw(join(folder, id + extname(name).toLowerCase()), id, this.config.localDir).then(() => file);
      this.developing.set(id, job.finally(() => this.developing.delete(id)));
    }
    return this.developing.get(id).catch((error) => {
      console.warn('Using the JPEG of', name + ':', error.message);
      return flat;
    });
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
    if (action === 'edits') return this.edits(body.keys);
    const { entry, rel, dir, available, state, source } = this.info(key);
    if (!available && !['quality', 'detail', 'info', 'preview', 'export', 'base', 'analysis', 'subject', 'look', 'object', 'frame', 'draft'].includes(action))
      throw Error('Restore the original first.');
    if (body.saved) body = { ...body, recipe: state.draft?.recipe, source: state.draft?.source };
    const input = body.source && state.sources?.find((s) => s.id === body.source);
    if (body.source && !input) throw Error('Missing source version');
    const flat = input && join(this.config.localDir, 'sources', input.id + '.jpg');
    const file = !input ? source : ['info', 'draft', 'copy'].includes(action) ? flat : await this.pictureOf(input);
    if (action === 'info') {
      const exifr = (await import('exifr/dist/full.esm.mjs')).default;
      const exif = (await exifr.parse(file, { xmp: true, iptc: true }).catch(() => null)) || {};
      const meta = await sharp(file).metadata();
      return {
        ...state,
        available,
        // The RAW behind this photo has to be developed again before it can be shown in 16 bits.
        cold: (state.sources || []).some((s) => s.id === state.base && s.deep && !existsSync(developedPath(this.config.localDir, s.id))),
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
    // The live preview draws from the original pixels and these maps; see public/js/renderer.js.
    if (action === 'base') {
      if (body.deep) return this.deepPixels(file, body.full ? 6500 : 2560);
      const make = () => {
        const image = sharp(file).autoOrient().removeAlpha().toColourspace('srgb');
        if (!body.full) image.resize(2560, 2560, { fit: 'inside', withoutEnlargement: true });
        else image.resize(8192, 8192, { fit: 'inside', withoutEnlargement: true });
        return image.jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
      };
      return body.full ? make() : this.remember('base', file, make);
    }
    if (action === 'analysis') {
      const { guide, medium, colours, ...rest } = await this.analysis(file);
      const { autoOrient } = await sharp(file).metadata();
      return packet({ ...rest, width: autoOrient.width, height: autoOrient.height }, { guide, medium, colours });
    }
    if (action === 'subject') {
      const { data } = await this.remember('subject', file, () => findSubject(file, this.config.localDir));
      return Object.assign(Buffer.from(data), { type: 'application/octet-stream' });
    }
    if (action === 'look') {
      await this.objects.look(this.fingerprint(file), file);
      return { ready: true };
    }
    if (action === 'object') {
      const [mask] = recipe({ masks: [{ type: 'object', points: body.points }] }).masks;
      if (!mask.points.length) throw Error('Click something to select it.');
      const { data, points } = await this.object(file, mask, dir, Boolean(body.quick));
      return packet({ points }, { map: data });
    }
    const r = recipe(body.recipe || {});
    if (action === 'frame') return this.frame(file, r, this.sizeFor(body.use), dir);
    if (action === 'export' && body.profile === 'tiff') {
      const image = await this.render(file, r, 0, dir, true);
      return Object.assign(await image.withIccProfile('srgb').tiff({ compression: 'lzw', predictor: 'horizontal' }).toBuffer(), { type: 'image/tiff' });
    }
    if (action === 'preview' || action === 'export') {
      const use = action === 'preview' ? 'preview' : body.profile;
      const image = await this.render(file, r, this.sizeFor(use), dir);
      const small = use === 'preview' || use === 'web';
      return image.jpeg({ quality: small ? 90 : 97, chromaSubsampling: small ? '4:2:0' : '4:4:4' }).toBuffer();
    }
    mkdirSync(dir, { recursive: true });
    const manifest = join(dir, 'versions.json');
    if (action === 'draft') {
      // Saved as you work. It never touches the gallery; Apply does that.
      if (body.recipe) state.draft = { recipe: r, source: input?.id };
      else delete state.draft;
      writeJsonAtomic(manifest, state);
      return { saved: true };
    }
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
    let returnFaces;
    if (!body.reset) {
      const image = await this.render(file, r, this.sizeFor('gallery'), dir);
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
    delete state.draft;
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
      const was = recipe(previous.versions.find((v) => v.id === previous.active)?.recipe || {});
      const now = body.reset ? {} : r;
      if (FRAMING.some((name) => was[name] !== now[name])) {
        const { width, height } = (await sharp(file).metadata()).autoOrient;
        const [before, after] = [was, now].map((framing) => shapeOf(framing, width, height));
        returnFaces = this.store.moveFaces(key, (box) => follow(box, before, after));
      }
      if (this.store.faceIndex.photos[key]) {
        delete this.store.faceIndex.photos[key];
        this.store.saveFaceIndex();
      }
      this.pipeline.ai?.enqueue([key]);
      await this.store.refreshGit();
      this.store.emit('change', { keys: [key] });
      try {
        this.tidyObjects(dir, state, source);
      } catch {} // Only housekeeping.
      return state;
    } catch (e) {
      writeJsonAtomic(manifest, previous);
      returnFaces?.();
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

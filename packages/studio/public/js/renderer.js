/** Draws an edit on the GPU, live or as a finished file. The maths is in kernel.js, shared with Studio. */
import { GLOBAL, LOCAL, MASK_SIZE, MAX_MASKS, SHAPE, glsl } from './kernel.js';
import { hueOf, objectKey, prepare, roughKey } from './develop.js';
import { Brush, SPECKS, rasterSize, speckTile } from './raster.js';

const EMPTY = [];
const UNITS = ['photo', 'guide', 'medium', 'colours', 'curves', 'bands', 'specks', 'rasters', 'framed', 'softened'];
const STRIP = 512; // rows painted at once

const KINDS = { Uint8Array, Uint16Array, Float32Array };
/** Reads the bytes Studio sends: a header, then named pixels and maps. See packet() in lib/workroom.mjs. */
export function unpack(buffer) {
  const length = new DataView(buffer).getUint32(0, true);
  const { parts, ...header } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  let at = 4 + length;
  for (const [name, kind, bytes] of parts) {
    header[name] = new KINDS[kind](buffer, at, bytes / KINDS[kind].BYTES_PER_ELEMENT);
    at += Math.ceil(bytes / 4) * 4;
  }
  return header;
}
/** Lets the page draw and answer between pieces of work, in the background too. */
const breathe = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    resolve();
  };
  port2.postMessage(0);
});

export class Renderer {
  /** Throws when WebGL 2 is missing; callers fall back to server previews. */
  constructor(canvas, { exact = false } = {}) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }));
    if (!gl) throw Error('WebGL 2 is unavailable');
    const program = (this.program = gl.createProgram());
    const vertex = '#version 300 es\nvoid main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, glsl(exact)]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(shader) || 'Could not compile the preview');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(program) || 'Could not link the preview');
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.at = new Proxy({}, { get: (cache, name) => (cache[name] ??= gl.getUniformLocation(program, name)) });
    this.textures = Object.fromEntries(UNITS.map((name, unit) => {
      gl.uniform1i(this.at[name], unit);
      return [name, gl.createTexture()];
    }));
    this.limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.blends = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.upload('specks', SPECKS, SPECKS, gl.R16F, gl.RED, gl.FLOAT, speckTile(), gl.REPEAT);
    this.brushes = new Map();
    this.held = new Map();
    this.layers = []; // what each layer was drawn from, and the strokes painted over it
    this.painted = [];
  }

  bind(name, kind = this.gl.TEXTURE_2D) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + UNITS.indexOf(name));
    gl.bindTexture(kind, this.textures[name]);
  }
  smooth(kind, wrap, small = this.gl.LINEAR) {
    const { gl } = this;
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, small);
    gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_T, wrap);
  }
  upload(name, w, h, inner, format, type, data, wrap = this.gl.CLAMP_TO_EDGE) {
    const { gl } = this;
    this.bind(name);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    this.smooth(gl.TEXTURE_2D, wrap);
  }

  /** `image` is the upright original at any size, a bitmap or { width, height, half } for 16-bit photos; `analysis` comes from Studio's 'analysis' reply. */
  open(image, analysis) {
    const { gl } = this;
    this.bind('photo');
    if (image.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, image.width, image.height, 0, gl.RGBA, gl.HALF_FLOAT, image.half);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const steps = !image.half || this.blends;
    if (steps) gl.generateMipmap(gl.TEXTURE_2D);
    this.smooth(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, steps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    this.maps(analysis);
  }
  maps(analysis) {
    const { gl } = this;
    if (this.analysis === analysis) return;
    this.analysis = analysis;
    this.subject = null;
    this.objects = null;
    this.held.clear();
    this.brushes.clear();
    this.layers = [];
    this.upload('guide', ...analysis.guideSize, gl.RGBA16F, gl.RGBA, gl.FLOAT, analysis.guide);
    this.upload('medium', ...analysis.mediumSize, gl.R8, gl.RED, gl.UNSIGNED_BYTE, analysis.medium);
    this.upload('colours', ...analysis.mediumSize, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, analysis.colours);
    this.raster = rasterSize(analysis.width, analysis.height);
    gl.deleteTexture(this.textures.rasters);
    this.textures.rasters = gl.createTexture();
    this.bind('rasters', gl.TEXTURE_2D_ARRAY);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, ...this.raster, MAX_MASKS);
    this.smooth(gl.TEXTURE_2D_ARRAY, gl.CLAMP_TO_EDGE);
  }
  setSubject(map) {
    this.subject = map;
    this.layers = [];
  }

  /** `maps`: objectKey(mask) → what those clicks select. It can be added to later. */
  setObjects(maps) {
    this.objects = maps;
  }

  /** Paints brush strokes, people and objects into their texture layers, skipping layers that haven't changed. */
  fill(masks) {
    const { gl } = this;
    const paint = (mask, base) => {
      if (!this.brushes.has(mask.id)) this.brushes.set(mask.id, new Brush(this.analysis.width, this.analysis.height));
      return this.brushes.get(mask.id).update(mask.strokes, base);
    };
    masks.forEach(({ mask }, layer) => {
      let data;
      let stamp;
      const strokes = mask.strokes?.length ? mask.strokes : EMPTY;
      if (mask.type === 'brush') {
        stamp = strokes;
        if (this.layers[layer] === stamp) return;
        data = paint(mask);
      } else if (mask.type === 'subject' || mask.type === 'background') {
        stamp = this.subject || 'waiting';
        if (this.layers[layer] === stamp) return;
        // Until the people are found, the mask covers nothing.
        data = this.subject || new Uint8Array(this.raster[0] * this.raster[1]).fill(mask.type === 'background' ? 255 : 0);
      } else if (mask.type === 'object') {
        // While a new click is being worked out, keep showing the last answer.
        const found = this.objects?.get(objectKey(mask));
        if (found) this.held.set(mask.id, found);
        stamp = found || this.objects?.get(roughKey(mask)) || (mask.points?.length && this.held.get(mask.id)) || 'nothing';
        if (this.layers[layer] === stamp && this.painted[layer] === strokes) return;
        const base = stamp === 'nothing' ? null : stamp;
        data = strokes.length ? paint(mask, base) : base || new Uint8Array(this.raster[0] * this.raster[1]);
      } else return;
      this.layers[layer] = stamp;
      this.painted[layer] = strokes;
      this.bind('rasters', gl.TEXTURE_2D_ARRAY);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, ...this.raster, 1, gl.RED, gl.UNSIGNED_BYTE, data);
    });
  }

  /** Hands the shader everything about one edit. */
  load(job, recipe) {
    const { gl, at } = this;
    this.fill(job.masks);
    if (this.curveKey !== recipe.curves) {
      this.upload('curves', 1024, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, job.curves);
      this.curveKey = recipe.curves;
    }
    if (this.bandKey !== recipe.mixer || !this.banded) {
      this.upload('bands', 1024, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, job.bands);
      this.bandKey = recipe.mixer;
      this.banded = true;
    }
    for (const name of SHAPE) gl.uniform1f(at[name], job.shape[name]);
    for (const name of GLOBAL) gl.uniform1f(at[name], job.values[name]);
    gl.uniform1fv(at.settings, job.values.settings);
    gl.uniform1i(at.maskCount, job.masks.length);
    const shapes = new Float32Array(MAX_MASKS * MASK_SIZE);
    const settings = new Float32Array(MAX_MASKS * LOCAL.length);
    job.masks.forEach((m, i) => {
      shapes.set(m.shape, i * MASK_SIZE);
      settings.set(m.settings, i * LOCAL.length);
    });
    gl.uniform1fv(at.maskShape, shapes);
    gl.uniform1fv(at.maskSettings, settings);
    gl.uniform2f(at.aspect, ...job.aspect);
    gl.uniform1f(at.spread, job.spread);
  }

  /**
   * view: { place: [left, top, width, height] in canvas pixels, whole, split (0–1), clipping,
   * tint: { id, strength } }. Without `place` the picture fills the canvas.
   */
  draw(recipe, view = {}) {
    if (!this.analysis) return;
    const { gl, at } = this;
    const job = prepare(recipe, this.analysis, view);
    this.load(job, recipe);
    gl.uniform1f(at.split, view.split || 0);
    gl.uniform1f(at.showClipping, view.clipping ? 1 : 0);
    gl.uniform1f(at.tint, view.tint?.strength || 0);
    gl.uniform1f(at.tintMask, view.tint ? job.masks.findIndex((m) => m.mask.id === view.tint.id) : -1);
    const { width, height } = this.canvas;
    gl.uniform1f(at.canvasH, height);
    gl.uniform4f(at.place, ...(view.place || [0, 0, width, height]));
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (view.measure) this.measure(job, height);
    return job;
  }

  /** The whole finished picture at up to 240 pixels, or one mask's coverage of it (that of `tintMask`). */
  glance(job, onlyMask = false) {
    const { gl, at } = this;
    const scale = 240 / Math.max(...job.size);
    const w = Math.max(1, Math.round(job.size[0] * scale));
    const h = Math.max(1, Math.round(job.size[1] * scale));
    if (!this.small) {
      this.small = gl.createFramebuffer();
      this.smallColour = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.smallColour);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 240, 240);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.small);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.smallColour);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.small);
    gl.viewport(0, 0, w, h);
    gl.uniform1f(at.canvasH, h);
    gl.uniform4f(at.place, 0, 0, w, h);
    for (const name of ['split', 'showClipping', 'tint']) gl.uniform1f(at[name], 0);
    gl.uniform1f(at.onlyMask, onlyMask ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.uniform1f(at.onlyMask, 0);
    return pixels;
  }

  /** How light (0–1) the well-lit parts of what a mask covers are, before it changes the colour. Nothing if it covers nothing. */
  lightUnder(recipe, id) {
    if (!this.analysis) return null;
    const { gl, at } = this;
    const plain = (m) => ({ ...m, off: false, dye: undefined, adjust: { ...m.adjust, hue: 0 } });
    const look = (r, onlyMask) => {
      const job = prepare(r, this.analysis);
      this.load(job, r);
      gl.uniform1f(at.tintMask, job.masks.findIndex((m) => m.mask.id === id));
      return this.glance(job, onlyMask);
    };
    const now = { ...recipe, masks: recipe.masks.map((m) => (m.id === id ? plain(m) : m)) };
    const mask = look(now, true);
    // Mostly inside it, which for a faint brush is still faint.
    const inside = 0.8 * mask.reduce((most, v, i) => (i % 4 ? most : Math.max(most, v)), 0);
    if (inside < 5) return null;
    const picture = look(now);
    const lights = new Float32Array(101);
    let all = 0;
    for (let i = 0; i < mask.length; i += 4) {
      if (mask[i] < inside) continue;
      all++;
      lights[Math.round(100 * Math.min(1, hueOf([0, 1, 2].map((c) => picture[i + c] / 255)).light))]++;
    }
    let light = 0;
    for (let n = lights[0]; n < all * 0.7; n += lights[light]) light++;
    return light / 100;
  }

  /** Counts the finished picture's tones, cropped edges excluded, whatever part is on screen. */
  measure(job, canvasH) {
    const pixels = this.glance(job);
    this.gl.uniform1f(this.at.canvasH, canvasH);
    const size = pixels.length / 4;
    const bins = [0, 1, 2, 3].map(() => new Uint32Array(256));
    let dark = 0;
    let bright = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      bins[0][r]++;
      bins[1][g]++;
      bins[2][b]++;
      bins[3][Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
      bright += Math.min(r, g, b) >= 252;
      dark += Math.max(r, g, b) <= 3;
    }
    this.histogram = { bins, dark: dark / size, bright: bright / size };
  }

  /**
   * Paints a finished photo from the pixels Studio framed (see setUp() in lib/develop.mjs) and returns
   * strips of RGBA, top to bottom. Needs a renderer made with `exact`.
   */
  async finish({ width, height, pixels, softened, maps }, recipe) {
    const { gl, at } = this;
    if (width > this.limit) throw Error('Too wide for this graphics chip');
    this.maps(maps);
    const job = prepare(recipe, this.analysis);
    if (maps.subject) this.setSubject(maps.subject);
    this.setObjects(maps.objects);
    this.load(job, recipe);
    if (!softened) gl.uniform1f(at.spread, 0);
    const deep = pixels.BYTES_PER_ELEMENT === 2;
    const rows = Math.min(STRIP, height);
    gl.uniform1f(at.top, deep ? 65535 : 255);
    gl.uniform2f(at.whole, width, height);
    for (const name of softened ? ['framed', 'softened'] : ['framed']) {
      gl.deleteTexture(this.textures[name]);
      this.textures[name] = gl.createTexture();
      this.bind(name);
      gl.texStorage2D(gl.TEXTURE_2D, 1, deep ? gl.RGB16UI : gl.RGB8UI, width, rows);
      for (const kind of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, kind, gl.NEAREST);
    }
    const target = gl.createFramebuffer();
    const colour = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, colour);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, rows);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colour);
    const strips = [];
    try {
      for (let start = 0; start < height; start += rows) {
        const tall = Math.min(rows, height - start);
        for (const [name, data] of [['framed', pixels], ['softened', softened]]) {
          if (!data) continue;
          this.bind(name);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, tall, gl.RGB_INTEGER, deep ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, data.subarray(start * width * 3, (start + tall) * width * 3));
        }
        gl.viewport(0, 0, width, tall);
        gl.uniform1f(at.start, start);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const strip = new Uint8Array(width * tall * 4);
        gl.readPixels(0, 0, width, tall, gl.RGBA, gl.UNSIGNED_BYTE, strip);
        strips.push(strip);
        await breathe();
      }
      const trouble = gl.getError();
      if (trouble || gl.isContextLost()) throw Error('The graphics chip could not finish (' + trouble + ')');
      return strips;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(target);
      gl.deleteRenderbuffer(colour);
    }
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

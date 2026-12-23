/** Small image maps shared by the live preview and exports: brush strokes, grain and lookups. */

export const RASTER = 1024;
export function rasterSize(width, height) {
  const scale = RASTER / Math.max(width, height);
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** Adds part of a stroke (points[from…]) to a coverage map, keeping the strongest value. */
function stamp(map, w, h, stroke, from) {
  const long = Math.max(w, h);
  const radius = Math.max(0.6, (stroke.size / 200) * long);
  const inner = radius * (1 - (stroke.soft ?? 50) / 100) - 0.5;
  const outer = radius + 0.5;
  const at = (i) => [(stroke.points[i][0] / 100) * w, (stroke.points[i][1] / 100) * h];
  for (let i = from; i < stroke.points.length; i++) {
    const [bx, by] = at(i);
    const [ax, ay] = i ? at(i - 1) : [bx, by];
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy || 1;
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + outer));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + outer));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - outer)); y <= y1; y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - outer)); x <= x1; x++) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = Math.min(1, Math.max(0, (px * dx + py * dy) / length));
        const away = Math.sqrt((px - t * dx) ** 2 + (py - t * dy) ** 2);
        if (away >= outer) continue;
        let value = away <= inner ? 1 : (outer - away) / (outer - inner);
        value = value * value * (3 - 2 * value);
        const k = y * w + x;
        if (value > map[k]) map[k] = value;
      }
  }
}
function blend(under, map, stroke, out) {
  const flow = (stroke.flow ?? 100) / 100;
  for (let i = 0; i < out.length; i++) {
    const v = map[i] * flow;
    out[i] = 255 * (stroke.erase ? under[i] * (1 - v) : under[i] + (1 - under[i]) * v) + 0.5;
  }
}

/**
 * Paints strokes into an 8-bit map, over `base` if there is one. Repeated calls only draw what was added, so painting
 * stays live.
 */
export class Brush {
  constructor(width, height) {
    [this.w, this.h] = rasterSize(width, height);
    this.clear();
  }
  clear() {
    this.under = this.base ? Float32Array.from(this.base, (v) => v / 255) : new Float32Array(this.w * this.h);
    this.map = new Float32Array(this.w * this.h);
    this.out = new Uint8Array(this.w * this.h);
    this.strokes = [];
    this.last = null;
    this.drawn = 0;
  }
  settle() {
    const flow = (this.last.flow ?? 100) / 100;
    for (let i = 0; i < this.map.length; i++) {
      const v = this.map[i] * flow;
      this.under[i] = this.last.erase ? this.under[i] * (1 - v) : this.under[i] + (1 - this.under[i]) * v;
    }
    this.map.fill(0);
    this.strokes.push(this.last);
    this.last = null;
    this.drawn = 0;
  }
  update(strokes = [], base = null) {
    const same = (a, b) => a === b || (a && b && a.size === b.size && a.soft === b.soft && a.flow === b.flow && !a.erase === !b.erase && a.points[0] === b.points[0]);
    const kept = this.strokes.every((s, i) => s === strokes[i]);
    const current = strokes[this.strokes.length];
    const grown = !this.last || (same(this.last, current) && current.points.length >= this.drawn && this.last.points[this.drawn - 1] === current.points[this.drawn - 1]);
    if (base !== (this.base || null) || !kept || !grown || (this.last && !current)) {
      this.base = base;
      this.clear();
    }
    for (let i = this.strokes.length; i < strokes.length; i++) {
      stamp(this.map, this.w, this.h, strokes[i], this.last ? this.drawn : 0);
      this.last = strokes[i];
      this.drawn = strokes[i].points.length;
      if (i < strokes.length - 1) this.settle();
    }
    if (this.last) blend(this.under, this.map, this.last, this.out);
    else if (base) this.out.set(base);
    else this.out.fill(0);
    return this.out;
  }
}

/** Reads a map between its pixels exactly as a GPU texture does. */
export function reader(map, w, h, step = 1, scale = 1) {
  const pick = (sx, sy, c) => {
    const x = Math.min(w - 1, Math.max(0, sx * w - 0.5));
    const y = Math.min(h - 1, Math.max(0, sy * h - 0.5));
    const i = x | 0;
    const j = y | 0;
    const right = i < w - 1 ? step : 0;
    const down = j < h - 1 ? w * step : 0;
    const k = (j * w + i) * step + c;
    const a = map[k] + (map[k + right] - map[k]) * (x - i);
    const b = map[k + down] + (map[k + down + right] - map[k + down]) * (x - i);
    return (a + (b - a) * (y - j)) * scale;
  };
  if (step === 1) return (sx, sy) => pick(sx, sy, 0);
  return (sx, sy, out) => {
    for (let c = 0; c < step; c++) out[c] = pick(sx, sy, c);
  };
}

/** Tells quickly whether anything a map covers may be within `reach` (a share of the long edge), or anything it doesn't if `invert`. */
export function besideReader(map, w, h, reach, invert) {
  const size = Math.ceil(reach * Math.max(w, h)) + 1;
  const [across, down] = [Math.ceil(w / size), Math.ceil(h / size)];
  const near = new Uint8Array(across * down);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (map[y * w + x] === (invert ? 255 : 0)) continue;
      const [i, j] = [(x / size) | 0, (y / size) | 0];
      if (near[j * across + i] === 2) continue;
      for (let b = Math.max(0, j - 1); b <= Math.min(down - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(across - 1, i + 1); a++) near[b * across + a] ||= 1;
      near[j * across + i] = 2;
    }
  return (sx, sy) => near[Math.min(down - 1, Math.max(0, (sy * h) / size | 0)) * across + Math.min(across - 1, Math.max(0, (sx * w) / size | 0))] > 0;
}

export const SPECKS = 256;
let specks;
/** A repeating tile of soft film grain, −1 to 1. Always the same tile. */
export function speckTile() {
  if (specks) return specks;
  let seed = 1234567;
  const raw = Float32Array.from({ length: SPECKS * SPECKS }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  });
  const at = (x, y) => raw[((y + SPECKS) % SPECKS) * SPECKS + ((x + SPECKS) % SPECKS)];
  specks = new Float32Array(raw.length);
  for (let y = 0; y < SPECKS; y++)
    for (let x = 0; x < SPECKS; x++)
      specks[y * SPECKS + x] = at(x, y) * 1.1 + (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) * 0.45;
  return specks;
}
export function speckReader() {
  const tile = speckTile();
  return (x, y) => {
    const u = (x - Math.floor(x)) * SPECKS - 0.5;
    const v = (y - Math.floor(y)) * SPECKS - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const at = (a, b) => tile[((b + SPECKS) % SPECKS) * SPECKS + ((a + SPECKS) % SPECKS)];
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * (u - i);
    const low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * (u - i);
    return top + (low - top) * (v - j);
  };
}

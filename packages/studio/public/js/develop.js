/**
 * What an edit is, and how it becomes numbers for the engine. Used by the browser and the server.
 *
 * A saved edit ("recipe") holds only what differs from the original: {} is an untouched photo.
 * Positions are percentages of the original file, so masks stay on their subject when you crop,
 * and sizes are percentages of its long edge, so an edit looks the same at every resolution.
 */
import { GLOBAL, LOCAL, MAX_MASKS, locate, lifted } from './kernel.js';

export const RECIPE_VERSION = 1;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const number = (x, a, b, fallback = 0) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? clamp(Number(x), a, b) : fallback);
const tidy = (x) => Math.round(x * 1000) / 1000;

/** name: [least, most, default, step] */
export const RANGES = {
  exposure: [-4, 4, 0, 0.05],
  ...Object.fromEntries(
    ['contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'clarity', 'dehaze', 'texture', 'vignette', 'lens', 'tiltV', 'tiltH'].map(
      (name) => [name, [-100, 100, 0, 1]]
    )
  ),
  sharpen: [0, 100, 0, 1],
  noise: [0, 100, 0, 1],
  grain: [0, 100, 0, 1],
  straighten: [-15, 15, 0, 0.1],
  x: [0, 100, 50, 1],
  y: [0, 100, 50, 1],
  width: [1, 100, 100, 1],
  height: [1, 100, 100, 1],
};
export const LOCAL_NAMES = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'clarity', 'dehaze', 'texture', 'sharpen'];
/** What a mask can also do to colour: turn every hue, in degrees. See DYE for replacing it. */
export const HUE = [-180, 180, 0, 1];
/** A new colour for a mask: hue in degrees, how vivid, and how much lighter or darker. */
export const DYE = [[0, 360, 0, 1], [0, 100, 60, 1], [-100, 100, 0, 1]];
export const FRAMING = ['x', 'y', 'width', 'height', 'straighten', 'tiltV', 'tiltH', 'lens', 'turn', 'flip', 'flop'];
/** Colours in the mixer, with their centre on the OKLCh hue circle in degrees. */
export const BANDS = { red: 25, orange: 55, yellow: 105, green: 142, aqua: 195, blue: 255, purple: 300, magenta: 340 };
export const ZONES = ['shadows', 'midtones', 'highlights'];
export const CHANNELS = ['rgb', 'red', 'green', 'blue'];
export const MASK_TYPES = { subject: 'Subject', background: 'Background', object: 'Object', brush: 'Brush', linear: 'Linear gradient', radial: 'Radial gradient', light: 'Brightness range', colour: 'Colour range' };
/** Settings a mask starts with, and their limits. Lengths are percentages of the long edge. */
export const MASK_SHAPE = {
  linear: { x1: [-50, 150, 50], y1: [-50, 150, 0], x2: [-50, 150, 50], y2: [-50, 150, 50] },
  radial: { x: [-50, 150, 50], y: [-50, 150, 50], rx: [0.5, 150, 22], ry: [0.5, 150, 16], angle: [-180, 180, 0], feather: [0, 100, 60] },
  light: { from: [0, 100, 60], to: [0, 100, 100], feather: [1, 60, 20] },
  colour: { r: [-1, 1, 0], b: [-1, 1, 0], reach: [2, 60, 15] },
};

/** Names what an object mask selects. */
export const objectKey = (mask) => JSON.stringify(mask.points);
/** The same for the rough outline shown until the answer is there. */
export const roughKey = (mask) => 'rough ' + objectKey(mask);
/** Whether every click says how much it takes. Studio writes that in when it finds the answer. */
export const isSettled = (mask) => mask.points.every((p) => p[3] !== undefined);

const flat = [[0, 0], [100, 100]];
export const isFlat = (points) => !points || JSON.stringify(points) === JSON.stringify(flat);
const curve = (points) => {
  const fine =
    Array.isArray(points) && points.length >= 2 && points.length <= 16 &&
    points.every((p, i) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 100) && (!i || p[0] > points[i - 1][0]));
  if (!fine) throw Error('Invalid curve');
  return points.map((p) => p.map(tidy));
};

const cleanStrokes = (strokes) =>
  (Array.isArray(strokes) ? strokes : []).map((s) => {
    if (!Array.isArray(s.points) || !s.points.length) throw Error('Invalid brush stroke');
    const stroke = { size: number(s.size, 0.2, 100, 8), soft: number(s.soft, 0, 100, 50), points: s.points.map((p) => [tidy(number(p[0], -50, 150)), tidy(number(p[1], -50, 150))]) };
    if (number(s.flow, 1, 100, 100) !== 100) stroke.flow = number(s.flow, 1, 100, 100);
    if (s.erase === true) stroke.erase = true;
    return stroke;
  });

function cleanMask(mask, index) {
  if (!mask || !Object.hasOwn(MASK_TYPES, mask.type)) throw Error('Unknown mask');
  const out = { id: String(mask.id || index + 1).slice(0, 40), type: mask.type };
  if (mask.name) out.name = String(mask.name).slice(0, 60);
  for (const [name, [min, max, start]] of Object.entries(MASK_SHAPE[mask.type] || {})) out[name] = tidy(number(mask[name], min, max, start));
  if (mask.invert === true) out.invert = true;
  if (mask.off === true) out.off = true;
  const amount = number(mask.amount, 0, 200, 100);
  if (amount !== 100) out.amount = amount;
  if (mask.type === 'brush') out.strokes = cleanStrokes(mask.strokes);
  if (mask.type === 'object') {
    // Clicks, in order: [x, y, 1 to add or 0 to take away, how much: 0 whole object, 1 detail, 2 part].
    out.points = (Array.isArray(mask.points) ? mask.points : []).slice(0, 60).map((p) => {
      if (!Array.isArray(p)) throw Error('Invalid selection');
      const at = [tidy(number(p[0], 0, 100, 50)), tidy(number(p[1], 0, 100, 50))];
      return [...at, p[2] === 0 ? 0 : 1, ...([0, 1, 2].includes(p[3]) ? [p[3]] : [])];
    });
    // What was painted in or out of that by hand.
    if (mask.strokes?.length) out.strokes = cleanStrokes(mask.strokes);
  }
  const adjust = {};
  for (const name of LOCAL_NAMES) {
    // A mask adds to the photo's own settings, so sharpening may also be taken away.
    const value = number(mask.adjust?.[name], name === 'exposure' ? -4 : -100, RANGES[name][1]);
    if (value) adjust[name] = tidy(value);
  }
  const hue = tidy(number(mask.adjust?.hue, ...HUE));
  if (hue) adjust.hue = hue;
  out.adjust = adjust;
  if (Array.isArray(mask.dye)) out.dye = DYE.map((range, i) => tidy(number(mask.dye[i], ...range)));
  return out;
}

/** Checks an edit and drops everything at its default. Throws on curves and masks it can't read. */
export function recipe(input = {}) {
  const out = {};
  for (const [name, [min, max, start]] of Object.entries(RANGES)) {
    const value = tidy(number(input[name], min, max, start));
    if (value !== start) out[name] = value;
  }
  for (const name of ['flip', 'flop', 'mono']) if (input[name] === true) out[name] = true;
  if ([90, 180, 270].includes(input.turn)) out.turn = input.turn;
  const mixer = {};
  for (const band of Object.keys(BANDS)) {
    const value = [0, 1, 2].map((i) => number(input.mixer?.[band]?.[i], -100, 100));
    if (value.some(Boolean)) mixer[band] = value;
  }
  if (Object.keys(mixer).length) out.mixer = mixer;
  const grade = {};
  for (const zone of ZONES) {
    const [hue, amount, light] = [[0, 360], [0, 100], [-100, 100]].map(([a, b], i) => Math.round(number(input.grade?.[zone]?.[i], a, b)));
    if (amount || light) grade[zone] = [hue, amount, light];
  }
  const balance = number(input.grade?.balance, -100, 100);
  if (balance && Object.keys(grade).length) grade.balance = balance;
  if (Object.keys(grade).length) out.grade = grade;
  const curves = {};
  for (const channel of CHANNELS) {
    if (input.curves?.[channel] == null) continue;
    const points = curve(input.curves[channel]);
    if (!isFlat(points)) curves[channel] = points;
  }
  if (Object.keys(curves).length) out.curves = curves;
  if (input.masks?.length) {
    if (input.masks.length > MAX_MASKS) throw Error(`A photo can have up to ${MAX_MASKS} masks.`);
    const masks = input.masks.map(cleanMask);
    if (masks.reduce((n, m) => n + (m.strokes || []).reduce((k, s) => k + s.points.length, 0), 0) > 30000)
      throw Error('Brush limit reached. Undo the last stroke or clear the mask.');
    out.masks = masks;
  }
  if (Object.keys(out).length) out.v = RECIPE_VERSION;
  return out;
}
export const same = (a, b) => JSON.stringify(recipe(a)) === JSON.stringify(recipe(b));

/** The part of an edit that suits other photos: everything except framing and masks. */
export function look(r) {
  return Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'masks' && k !== 'v' && !FRAMING.includes(k)));
}
/** Replaces the look and keeps this photo's own framing and masks. */
export function wear(r, values) {
  const own = Object.fromEntries(Object.entries(r).filter(([k]) => k === 'masks' || FRAMING.includes(k)));
  return { ...values, ...own };
}
/** A look at part strength (amount 0–1.5). Curves and black and white are all or nothing. */
export function fade(values, amount) {
  const out = structuredClone(values);
  const scale = (x) => tidy(x * amount);
  for (const name of Object.keys(out)) if (typeof out[name] === 'number') out[name] = scale(out[name]);
  for (const band of Object.values(out.mixer || {})) band.forEach((x, i) => (band[i] = clamp(scale(x), -100, 100)));
  for (const zone of ZONES) if (out.grade?.[zone]) out.grade[zone] = [out.grade[zone][0], clamp(scale(out.grade[zone][1]), 0, 100), clamp(scale(out.grade[zone][2]), -100, 100)];
  for (const [name, points] of Object.entries(out.curves || {})) out.curves[name] = points.map(([x, y]) => [x, clamp(tidy(x + (y - x) * amount), 0, 100)]);
  return out;
}

// --- Curves and colour bands -----------------------------------------------------------------

/** A smooth curve through the points that never overshoots them (Fritsch–Carlson). */
export function curveAt(points) {
  const n = points.length;
  const slope = [];
  for (let i = 0; i < n - 1; i++) slope.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
  const tangent = points.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (!slope[i]) {
      tangent[i] = tangent[i + 1] = 0;
      continue;
    }
    const size = Math.hypot(tangent[i] / slope[i], tangent[i + 1] / slope[i]);
    if (size > 3) {
      tangent[i] *= 3 / size;
      tangent[i + 1] *= 3 / size;
    }
  }
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (points[i + 1][0] < x) i++;
    const h = points[i + 1][0] - points[i][0];
    const t = (x - points[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return clamp(
      (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * tangent[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * tangent[i + 1],
      0,
      100
    );
  };
}
const TABLE = 1024;
function curveTable(curves = {}) {
  const at = Object.fromEntries(CHANNELS.map((c) => [c, curveAt(curves[c] || flat)]));
  const out = new Float32Array(TABLE * 4);
  for (let i = 0; i < TABLE; i++) {
    const x = at.rgb((100 * i) / (TABLE - 1));
    ['red', 'green', 'blue'].forEach((c, j) => (out[i * 4 + j] = at[c](x) / 100));
  }
  return out;
}
function bandTable(mixer = {}) {
  const bands = Object.entries(BANDS);
  const out = new Float32Array(TABLE * 4);
  for (let i = 0; i < TABLE; i++) {
    const hue = (360 * i) / (TABLE - 1);
    let k = bands.findIndex(([, centre]) => centre > hue);
    if (k < 0) k = 0;
    const [after, high] = bands[k];
    const [before, low] = bands[(k + bands.length - 1) % bands.length];
    const span = (high - low + 360) % 360;
    let t = ((hue - low + 360) % 360) / span;
    t = t * t * (3 - 2 * t);
    [0.083, 1, 1].forEach((most, j) => (out[i * 4 + j] = (((mixer[before]?.[j] || 0) * (1 - t) + (mixer[after]?.[j] || 0) * t) / 100) * most));
  }
  return out;
}

// --- Framing ---------------------------------------------------------------------------------

/** Numbers for the engine's position maths. `whole` ignores the crop, for the crop tool. */
export function shapeOf(r, width, height, whole = false) {
  const long = Math.max(width, height);
  const turn = (r.turn || 0) / 90;
  const angle = ((r.straighten || 0) * Math.PI) / 180;
  const w = whole ? 100 : r.width ?? 100;
  const h = whole ? 100 : r.height ?? 100;
  const shape = {
    cropX: 0, cropY: 0, cropW: 1, cropH: 1,
    frameW: (turn % 2 ? height : width) / long,
    frameH: (turn % 2 ? width : height) / long,
    fit: 1, cosA: Math.cos(angle), sinA: Math.sin(angle),
    tiltH: (r.tiltH || 0) / 200, tiltV: (r.tiltV || 0) / 200, lens: (r.lens || 0) / 600,
    flip: r.flip ? 1 : 0, flop: r.flop ? 1 : 0, turn,
  };
  if (angle || shape.tiltH || shape.tiltV || shape.lens) {
    // The largest frame with no empty corners.
    const rim = [];
    for (let i = 0; i <= 8; i++) rim.push([i / 8, 0], [i / 8, 1], [0, i / 8], [1, i / 8]);
    const inside = (fit) => rim.every(([u, v]) => locate({ ...shape, fit }, u, v).every((p) => p >= 0 && p <= 1));
    let low = 0.2;
    let high = 1.3;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (inside(middle)) low = middle;
      else high = middle;
    }
    shape.fit = low;
  }
  shape.cropW = w / 100;
  shape.cropH = h / 100;
  shape.cropX = ((100 - w) * (whole ? 50 : r.x ?? 50)) / 10000;
  shape.cropY = ((100 - h) * (whole ? 50 : r.y ?? 50)) / 10000;
  return shape;
}
/** Finished size in pixels of the original. */
export function sizeOf(shape, width, height) {
  const long = Math.max(width, height) * shape.fit;
  return [Math.max(1, Math.round(shape.cropW * shape.frameW * long)), Math.max(1, Math.round(shape.cropH * shape.frameH * long))];
}
/** Original percentages → finished picture (0–1). The inverse of locate(), by Newton's method. */
export function reveal(shape, x, y) {
  let u = 0.5;
  let v = 0.5;
  for (let i = 0; i < 12; i++) {
    const [sx, sy] = locate(shape, u, v);
    const ex = x / 100 - sx;
    const ey = y / 100 - sy;
    if (Math.abs(ex) + Math.abs(ey) < 1e-7) break;
    const step = 1e-4;
    const [ax, ay] = locate(shape, u + step, v);
    const [bx, by] = locate(shape, u, v + step);
    const a = (ax - sx) / step, b = (bx - sx) / step, c = (ay - sy) / step, d = (by - sy) / step;
    const det = a * d - b * c;
    if (!det) break;
    u += (ex * d - ey * b) / det;
    v += (ey * a - ex * c) / det;
  }
  return [u, v];
}
/**
 * Where a box (0–1) on the picture framed by `before` sits once it is framed by `after`. Something cropped
 * away lands outside 0–1, so it finds its place again if the crop is undone.
 */
export function follow({ x, y, w, h }, before, after) {
  const sides = [[x, y + h / 2], [x + w, y + h / 2], [x + w / 2, y], [x + w / 2, y + h]].map(([u, v]) => {
    const [sx, sy] = locate(before, u, v);
    return reveal(after, sx * 100, sy * 100);
  });
  const [us, vs] = [0, 1].map((i) => sides.map((side) => side[i]));
  const round = (n) => Math.round(n * 10000) / 10000;
  const [left, top] = [Math.min(...us), Math.min(...vs)];
  return { x: round(left), y: round(top), w: round(Math.max(...us) - left), h: round(Math.max(...vs) - top) };
}
const box = (r) => {
  const w = r.width ?? 100;
  const h = r.height ?? 100;
  return [((100 - w) * (r.x ?? 50)) / 100, ((100 - h) * (r.y ?? 50)) / 100, w, h];
};
/** Turn a quarter clockwise. The crop, flips and tilt go with the picture. */
export function quarterTurn(r) {
  return {
    turn: ((r.turn || 0) + 90) % 360,
    flip: Boolean(r.flop), flop: Boolean(r.flip),
    width: r.height ?? 100, height: r.width ?? 100,
    x: 100 - (r.y ?? 50), y: r.x ?? 50,
    tiltH: -(r.tiltV || 0), tiltV: r.tiltH || 0,
  };
}
/** Mirror what you see: 'flop' left to right, 'flip' top to bottom. */
export function mirror(r, way) {
  const [at, tilt] = way === 'flop' ? ['x', 'tiltH'] : ['y', 'tiltV'];
  return { [way]: !r[way], [at]: 100 - (r[at] ?? 50), [tilt]: -(r[tilt] || 0), straighten: -(r.straighten || 0) };
}
/** The largest centred crop with this width:height, on the frame as shown. */
export function cropTo(r, ratio, width, height) {
  const sideways = (r.turn || 0) % 180;
  const frame = sideways ? height / width : width / height;
  const [left, top, w, h] = box(r);
  const next = ratio > frame ? { width: 100, height: (100 * frame) / ratio } : { width: (100 * ratio) / frame, height: 100 };
  const place = (middle, size) => (size >= 100 ? 50 : clamp((100 * (middle - size / 2)) / (100 - size), 0, 100));
  return { ...next, x: place(left + w / 2, next.width), y: place(top + h / 2, next.height) };
}

// --- Packing for the engine ------------------------------------------------------------------

/** A mask's hue and new colour, as the engine adds them up. Strength past 100% can't change a colour further. */
function colourOf({ adjust, dye, amount = 100 }) {
  const share = Math.min(1, 100 / (amount || 100));
  const angle = ((adjust?.hue || 0) * Math.PI) / 180;
  const turn = [Math.cos(angle) - 1, Math.sin(angle)];
  if (!dye) return [...turn, 0, 0, 0, 0].map((v) => v * share);
  const [hue, vivid, light] = dye;
  const reach = (vivid / 100) * vividest(hue);
  const at = (hue * Math.PI) / 180;
  return [...turn, 1, reach * Math.cos(at), reach * Math.sin(at), light < 0 ? light / 110 : 4 * (light / 100) ** 2].map((v) => v * share);
}

/** Everything the shader and the export loop need for one edit of one photo. */
export function prepare(input, { width, height, air = 1 }, { whole = false } = {}) {
  const r = input;
  const shape = shapeOf(r, width, height, whole);
  const long = Math.max(width, height);
  const aspect = [width / long, height / long];
  const settings = [...LOCAL_NAMES.map((name) => (name === 'exposure' ? r.exposure || 0 : (r[name] || 0) / 100)), 0, 0, 0, 0, 0, 0];
  const masks = (r.masks || []).filter((m) => !m.off).map((m) => {
    const X = (v) => (v / 100) * aspect[0];
    const Y = (v) => (v / 100) * aspect[1];
    const s = {
      linear: () => [1, X(m.x1), Y(m.y1), X(m.x2), Y(m.y2), 0, 0],
      radial: () => [2, X(m.x), Y(m.y), m.rx / 100, m.ry / 100, (m.angle * Math.PI) / 180, m.feather / 100],
      light: () => [4, m.from / 100, m.to / 100, m.feather / 100, 0, 0, 0],
      colour: () => [5, m.r, m.b, m.reach / 100, 0, 0, 0],
    }[m.type]?.() || [3, 0, 0, 0, 0, 0, 0];
    const invert = Boolean(m.invert) !== (m.type === 'background');
    return {
      mask: m,
      // A new colour looks for more of the old one just past the edge of an outline.
      shape: [...s, invert ? 1 : 0, (m.amount ?? 100) / 100, s[0] === 3 && (m.dye || m.adjust?.hue) ? 1 : 0],
      settings: [...LOCAL_NAMES.map((name) => (name === 'exposure' ? m.adjust?.exposure || 0 : (m.adjust?.[name] || 0) / 100)), ...colourOf(m)],
    };
  });
  const used = (name) => r[name] || masks.some((m) => m.mask.adjust?.[name]);
  const noise = (r.noise || 0) / 100;
  const zone = (name) => {
    const [hue = 0, amount = 0, light = 0] = r.grade?.[name] || [];
    const angle = (hue * Math.PI) / 180;
    return [Math.cos(angle) * amount * 0.0012, Math.sin(angle) * amount * 0.0012, light * 0.0015];
  };
  const [dark, middle, bright] = ZONES.map(zone);
  const values = {
    noise, air,
    vignette: (r.vignette || 0) / 100,
    grain: ((r.grain || 0) / 100) * 0.55,
    curved: r.curves ? 1 : 0,
    coloured: r.mono || r.mixer || r.grade || used('saturation') || used('vibrance') || used('hue') || masks.some((m) => m.mask.dye) ? 1 : 0,
    mono: r.mono ? 1 : 0,
    balance: (r.grade?.balance || 0) * -0.002,
    darkA: dark[0], darkB: dark[1], darkL: dark[2],
    midA: middle[0], midB: middle[1], midL: middle[2],
    brightA: bright[0], brightB: bright[1], brightL: bright[2],
    settings,
  };
  for (const name of GLOBAL) if (!Number.isFinite(values[name])) throw Error('Missing engine value ' + name);
  if (settings.length !== LOCAL.length) throw Error('Engine settings out of step');
  return {
    shape, values, masks, aspect,
    size: sizeOf(shape, width, height),
    /** Softening for noise and sharpening, as a share of the long edge: the same look at every size. */
    spread: noise || used('sharpen') ? (0.9 + 1.6 * noise) / 2400 : 0,
    curves: curveTable(r.curves),
    bands: bandTable(r.mixer),
  };
}

// --- Colour under the pointer ------------------------------------------------------------------

/** OKLCh hue (0–360), chroma and lightness of a displayed colour (0–1 each). */
export function hueOf(rgb) {
  const [r, g, b] = rgb.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { hue: ((Math.atan2(c, a) * 180) / Math.PI + 360) % 360, chroma: Math.hypot(a, c), light: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s };
}

/** The purest screen colours around the wheel: [hue, chroma for each step of lightness]. */
const purest = Array.from({ length: 360 }, (_, i) => {
  const side = (k) => clamp(Math.abs((((i / 60 + k) % 6) + 6) % 6 - 3) - 1, 0, 1);
  const { hue, chroma, light } = hueOf([side(0), side(4), side(2)]);
  return [hue, chroma / light];
}).sort((a, b) => a[0] - b[0]);
/** How vivid a hue can get, however light or dark it is: chroma over lightness. */
function vividest(hue) {
  let k = purest.findIndex(([at]) => at > hue % 360);
  if (k < 0) k = 0;
  const [[low, before], [high, after]] = [purest[(k + 359) % 360], purest[k]];
  const t = ((hue - low + 360) % 360) / ((high - low + 360) % 360 || 1);
  return before + (after - before) * clamp(t, 0, 1);
}
/**
 * The setting that gives a mask this colour (0–1 each, as displayed). `now` is how light the area is (0–1), so
 * a dark scarf also gets lighter when it turns yellow. Folds and texture stay either way.
 */
export function dyeFor(rgb, now) {
  const { hue, chroma, light } = hueOf(rgb);
  const vivid = (100 * chroma) / light / vividest(hue);
  let change = now ? (light / now - 1) * 1.1 : 0;
  if (change > 0) {
    let most = 4;
    for (change = 0; most - change > 0.001; ) {
      const middle = (change + most) / 2;
      if (lifted(now, middle) < light) change = middle;
      else most = middle;
    }
    change = Math.sqrt(change / 4);
  }
  return [Math.round(chroma < 0.005 ? 0 : hue), Math.round(clamp(chroma < 0.005 ? 0 : vivid, 0, 100)), Math.round(100 * clamp(change, -1, 1))];
}
/** The mixer colours either side of a hue, with how much each one matters (the stronger is 1). */
export function bandsNear(hue) {
  const bands = Object.entries(BANDS);
  let k = bands.findIndex(([, centre]) => centre > hue);
  if (k < 0) k = 0;
  const [after, high] = bands[k];
  const [before, low] = bands[(k + bands.length - 1) % bands.length];
  const t = ((hue - low + 360) % 360) / ((high - low + 360) % 360);
  const most = Math.max(t, 1 - t);
  return [[before, (1 - t) / most], [after, t / most]];
}

// --- Automatic settings ------------------------------------------------------------------------

/** The temperature and tint that make this colour (0–1, as displayed) neutral. */
export function neutralise([r, g, b]) {
  const linear = (x) => Math.max(0.0005, x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [r, g, b].map(linear);
  const temperature = Math.log2(B / R) / 1.2;
  const tint = -(Math.log2(R / G) + temperature * 0.6) / 0.4;
  return { temperature: Math.round(clamp(temperature * 100, -100, 100)), tint: Math.round(clamp(tint * 100, -100, 100)) };
}
/**
 * A starting point from the picture's own brightness: `levels` holds its 1st, 10th, 50th, 90th and
 * 99th percentiles (0–1, as displayed) and `chroma` its average colourfulness.
 */
export function autoTone({ levels: [least, low, middle, high, most], chroma }) {
  const stops = (x) => Math.log2((((x + 0.055) / 1.055) ** 2.4 || 0) + 0.002);
  // Move part of the way to a mid-grey middle, so night stays night and snow stays snow.
  // When even the brightest parts are dim, the photo is underexposed rather than moody: go further.
  const headroom = Math.max(0, stops(0.92) - stops(most) - 0.5);
  const exposure = clamp((stops(0.47) - stops(middle)) * 0.38 + headroom * 0.35, -1.2, 2.4);
  const lifted = exposure * 0.13;
  const whole = (x, a, b) => Math.round(clamp(x, a, b));
  return {
    exposure: Math.round(exposure * 20) / 20,
    contrast: whole((0.62 - (high - low)) * 55, -10, 32),
    highlights: whole((0.74 - high - lifted) * 160, -70, 0),
    shadows: whole((0.26 - low - lifted) * 170, 0, 55),
    whites: whole((0.96 - most - lifted) * 130, -25, 30),
    blacks: whole((0.02 - least) * 190, -85, 10),
    vibrance: whole((0.14 - chroma) * 190, 0, 22),
  };
}

/** Tidies what the model draws: evens out its guesses, and moves its edges onto the photo's own. */
import { mean } from './maps.mjs';
import { LOW } from './object-clicks.mjs';

export const ease = (low, high, x) => {
  const t = Math.min(1, Math.max(0, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

/** Applies `step` to every pixel and its neighbours, `before` to `after`, first across and then down. */
export function around(map, before, after, start, step, end) {
  let from = map;
  for (const stride of [1, LOW]) {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i++) {
      const at = stride === 1 ? i % LOW : Math.floor(i / LOW);
      let value = start;
      let count = 0;
      for (let k = Math.max(-before, -at); k <= Math.min(after, LOW - 1 - at); k++, count++) value = step(value, from[i + k * stride]);
      to[i] = end(value, count);
    }
    from = to;
  }
  return from;
}

/**
 * The model leaves out the very edge of a picture, so a sky would keep a hairline along the top. This takes what is
 * selected right up to the edges that `frame` ([left, top, right, bottom] from 0 to 1) shares with the photo.
 */
export function toEdges(map, frame = [0, 0, 1, 1]) {
  const out = Float32Array.from(map);
  const reach = (side, inner) => {
    for (let k = 0; k < LOW; k++) out[side(k)] = Math.max(out[side(k)], out[inner(k)]);
  };
  const last = LOW - 1;
  if (frame[0] <= 0) reach((k) => k * LOW, (k) => k * LOW + 1);
  if (frame[2] >= 1) reach((k) => k * LOW + last, (k) => k * LOW + last - 1);
  if (frame[1] <= 0) reach((k) => k, (k) => LOW + k);
  if (frame[3] >= 1) reach((k) => last * LOW + k, (k) => (last - 1) * LOW + k);
  return out;
}

/** Averages out the fine grid in the model's answers, which repeats every four pixels. */
export function grid(map) {
  const average = (from, before, after) => around(from, before, after, 0, (sum, v) => sum + v, (sum, n) => sum / n);
  return average(average(map, 2, 1), 1, 2);
}

/**
 * Where the model is unsure, that grid would show in a strong edit. It goes only where nothing nearby is sure, so
 * real edges stay as sharp as they were.
 */
export function steady(map) {
  const even = grid(map);
  const sure = around(map, 2, 2, 0, (most, v) => Math.max(most, Math.abs(v)), (most) => most);
  return map.map((v, i) => even[i] + (v - even[i]) * ease(2, 5, sure[i]));
}

const RADIUS = 6; // at half size
const PAIRS = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]];

/** What followEdges() needs to know about a photo, worked out once. `half` holds RGB bytes at half size. */
export function studyEdges(half, w, h) {
  const n = w * h;
  const blur = (map) => mean(map, w, h, RADIUS);
  const colour = [0, 1, 2].map((c) => Float32Array.from({ length: n }, (_, i) => half[i * 3 + c] / 255));
  const middle = colour.map(blur);
  // How the three colours vary together around each pixel, then the inverse of that 3 × 3 table.
  const vary = PAIRS.map(([a, b]) => blur(colour[a].map((v, i) => v * colour[b][i])).map((v, i) => v - middle[a][i] * middle[b][i]));
  const inverse = PAIRS.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const [rr, rg, rb, gg, gb, bb] = vary.map((map, k) => map[i] + ([0, 3, 5].includes(k) ? 1e-4 : 0));
    const [x, y, z] = [gg * bb - gb * gb, rb * gb - rg * bb, rg * gb - rb * gg];
    const size = rr * x + rg * y + rb * z;
    [x, y, z, rr * bb - rb * rb, rg * rb - rr * gb, rr * gg - rg * rg].forEach((v, k) => (inverse[k][i] = v / size));
  }
  return { colour, middle, inverse, w, h };
}

/**
 * Moves a selection's edges onto the photo's (a guided filter in colour). It is only trusted where colour
 * explains the edge, such as blue sky against grey rock. Elsewhere the model knows better, and `map` stays.
 * `map` is 8-bit and `photo` RGB bytes, both width × height, twice the size `study` was made at.
 */
export function followEdges({ colour, middle, inverse, w, h }, map, photo, width, height) {
  const n = w * h;
  const blur = (from, radius = RADIUS) => mean(from, w, h, radius);
  const near = (v, most) => Math.min(most - 1, v);
  const chosen = Float32Array.from({ length: n }, (_, i) => {
    const [left, top] = [near((i % w) * 2, width), near(Math.floor(i / w) * 2, height)];
    const [right, low] = [near(left + 1, width), near(top + 1, height)];
    return (map[top * width + left] + map[top * width + right] + map[low * width + left] + map[low * width + right]) / 1020;
  });
  const usual = blur(chosen);
  const spread = blur(chosen.map((v) => v * v)).map((v, i) => v - usual[i] * usual[i]);
  const shared = colour.map((c, k) => blur(c.map((v, i) => v * chosen[i])).map((v, i) => v - middle[k][i] * usual[i]));
  // The selection as a mix of the three colours: red × a + green × b + blue × c + d.
  const mix = Array.from({ length: 4 }, () => new Float32Array(n));
  const explained = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y, z] = shared.map((s) => s[i]);
    const [p, q, r, s, t, u] = inverse.map((v) => v[i]);
    const [a, b, c] = [p * x + q * y + r * z, q * x + s * y + t * z, r * x + t * y + u * z];
    [a, b, c, usual[i] - a * middle[0][i] - b * middle[1][i] - c * middle[2][i]].forEach((v, k) => (mix[k][i] = v));
    if (spread[i] > 0.002) explained[i] = (a * x + b * y + c * z) / spread[i];
  }
  const [a, b, c, d] = mix.map((m) => blur(m));
  const trust = blur(explained, 2);
  const out = Uint8Array.from(map);
  for (let y = 0; y < height; y++) {
    const v = Math.min(h - 1, Math.max(0, (y - 0.5) / 2));
    const top = Math.floor(v);
    const down = v - top;
    for (let x = 0; x < width; x++) {
      const u = Math.min(w - 1, Math.max(0, (x - 0.5) / 2));
      const left = Math.floor(u);
      const across = u - left;
      const i = top * w + left;
      const right = left < w - 1 ? 1 : 0;
      const below = top < h - 1 ? w : 0;
      const [one, two, three, four] = [(1 - across) * (1 - down), across * (1 - down), (1 - across) * down, across * down];
      const at = (m) => m[i] * one + m[i + right] * two + m[i + below] * three + m[i + below + right] * four;
      const weight = ease(0.5, 0.8, at(trust));
      if (!weight) continue;
      const k = y * width + x;
      const better = 255 * ease(0.1, 0.9, (at(a) * photo[k * 3] + at(b) * photo[k * 3 + 1] + at(c) * photo[k * 3 + 2]) / 255 + at(d));
      out[k] = map[k] + (better - map[k]) * weight + 0.5;
    }
  }
  return out;
}

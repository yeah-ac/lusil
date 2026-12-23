/** Mean over a square around each pixel. */
export function mean(map, w, h, radius) {
  const across = new Float32Array(map.length);
  const out = new Float32Array(map.length);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -radius; x < w; x++) {
      if (x + radius < w) sum += map[y * w + x + radius];
      if (x - radius - 1 >= 0) sum -= map[y * w + x - radius - 1];
      if (x >= 0) across[y * w + x] = sum / (Math.min(w - 1, x + radius) - Math.max(0, x - radius) + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y < h; y++) {
      if (y + radius < h) sum += across[(y + radius) * w + x];
      if (y - radius - 1 >= 0) sum -= across[(y - radius - 1) * w + x];
      if (y >= 0) out[y * w + x] = sum / (Math.min(h - 1, y + radius) - Math.max(0, y - radius) + 1);
    }
  }
  return out;
}

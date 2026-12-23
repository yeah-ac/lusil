/** Crop boxes, in percentages of the picture as shown (after turning and straightening). */
export const limit = (v, min = 0, max = 100) => Math.max(min, Math.min(max, v));

export function box(r) {
  const w = r.width ?? 100;
  const h = r.height ?? 100;
  return [((100 - w) * (r.x ?? 50)) / 100, ((100 - h) * (r.y ?? 50)) / 100, w, h];
}
const patch = (x, y, w, h) => ({
  width: w,
  height: h,
  x: w >= 100 ? 50 : limit((100 * x) / (100 - w)),
  y: h >= 100 ? 50 : limit((100 * y) / (100 - h)),
});

/** Moves a crop, or drags one of its handles. `ratio` (width% ÷ height%) keeps the proportions. */
export function resize([left, top, w, h], handle, dx, dy, ratio = 0) {
  let x = left;
  let y = top;
  let right = x + w;
  let bottom = y + h;
  if (handle === 'move') return patch(limit(x + dx, 0, 100 - w), limit(y + dy, 0, 100 - h), w, h);
  if (handle.includes('w')) x = limit(x + dx, 0, right - 1);
  if (handle.includes('e')) right = limit(right + dx, x + 1, 100);
  if (handle.includes('n')) y = limit(y + dy, 0, bottom - 1);
  if (handle.includes('s')) bottom = limit(bottom + dy, y + 1, 100);
  if (!ratio) return patch(x, y, right - x, bottom - y);

  const across = /[we]/.test(handle);
  const down = /[ns]/.test(handle);
  let wide = across ? right - x : (bottom - y) * ratio;
  if (across && down) wide = Math.max(wide, (bottom - y) * ratio);
  // Grow from the opposite side, or evenly from the middle of an edge, until the frame stops it.
  const roomX = across ? (handle.includes('w') ? right : 100 - x) : 2 * Math.min(left + w / 2, 100 - left - w / 2);
  const roomY = down ? (handle.includes('n') ? bottom : 100 - y) : 2 * Math.min(top + h / 2, 100 - top - h / 2);
  wide = Math.max(1, Math.min(wide, roomX, roomY * ratio));
  const high = wide / ratio;
  return patch(
    across ? (handle.includes('w') ? right - wide : x) : left + (w - wide) / 2,
    down ? (handle.includes('n') ? bottom - high : y) : top + (h - high) / 2,
    wide,
    high
  );
}

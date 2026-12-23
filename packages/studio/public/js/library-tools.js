export const labels = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'];

export const matches = (p, f, label) =>
  Object.entries(f).every(
    ([k, v]) =>
      !v ||
      (k === 'label'
        ? label === v
        : k === 'rating'
          ? p.rating >= +v
          : k === 'search'
            ? [p.name, p.description, p.keywords].join(' ').toLowerCase().includes(v.toLowerCase())
            : String(p[k]) === v)
  );

// Retain the grid order, even after a rating or flag changes its sort position.
export function frames(photos, keys, active, mode) {
  if (mode === 'Edit') return [active].filter(Boolean);
  const selected = new Set(keys);
  const chosen = photos.filter((p) => selected.has(p.key));
  const candidates = chosen.length >= 2 ? chosen : [...chosen, ...photos.filter((p) => !selected.has(p.key))];
  const result = candidates.slice(0, mode === 'Compare' ? 2 : 6);
  if (active && !result.includes(active)) result[Math.max(0, result.length - 1)] = active;
  return result;
}

export function stacksByPhoto(groups, photos) {
  const available = new Set(photos.map((p) => p.key));
  const stacks = new Map();
  for (const g of groups) {
    if (g.kind !== 'Stack') continue;
    const stack = { ...g, keys: g.keys.filter((key) => available.has(key)) };
    for (const key of stack.keys) stacks.set(key, stack);
  }
  return stacks;
}

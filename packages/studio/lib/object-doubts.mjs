/**
 * Settles what the model was in two minds about, such as white snow below white cloud. It is asked the same thing
 * again, this time with a few spots it was sure about to go by. Its new answer has the right shape but not the right
 * strength, so that is worked out from everything it was sure of. Only broad doubts change. Good edges, hair and
 * anything thin stay as they were.
 */
import { LOW } from './object-clicks.mjs';
import { around, ease, grid } from './object-edges.mjs';

const HINTS = 3; // of each kind
const LIMIT = 6;

/** The spots well inside (`way` 1) or well outside (-1) what was selected. */
function certain(map, way) {
  const found = [];
  const sure = (x, y) => x < 0 || y < 0 || x >= LOW || y >= LOW || map[y * LOW + x] * way >= 2;
  for (let y = 0; y < LOW; y++)
    for (let x = 0; x < LOW; x++)
      if (sure(x, y) && sure(x + 3, y) && sure(x - 3, y) && sure(x, y + 3) && sure(x, y - 3)) found.push(y * LOW + x);
  return found;
}

/** A few of `spots`, each as far as can be from the others and from `start`. */
function apart(spots, start) {
  const away = new Float32Array(spots.length).fill(Infinity);
  const from = (x, y) => spots.forEach((i, k) => (away[k] = Math.min(away[k], Math.hypot((i % LOW) - x, Math.floor(i / LOW) - y))));
  if (start) from(...start);
  return Array.from({ length: HINTS }, () => {
    const i = spots[away.reduce((best, v, k) => (v > away[best] ? k : best), 0)];
    from(i % LOW, Math.floor(i / LOW));
    return i;
  });
}

/** How to add up `maps` so that they say yes to `yes` and no to `no` (logistic regression). Gives that sum for every spot. */
function weigh(maps, yes, no) {
  const size = maps.length + 1;
  const weights = new Float64Array(size);
  const rows = [[yes, 1], [no, 0]].flatMap(([spots, answer]) => {
    const step = Math.max(1, Math.floor(spots.length / 2000));
    const some = spots.filter((_, k) => k % step === 0);
    return some.map((i) => ({ values: [...maps.map((map) => map[i] / 4), 1], answer, share: 0.5 / some.length }));
  });
  for (let round = 0; round < 8; round++) {
    const table = Array.from({ length: size }, (_, a) => Float64Array.from({ length: size + 1 }, (_, b) => (b === a ? 0.002 : b === size ? -0.002 * weights[a] : 0)));
    for (const { values, answer, share } of rows) {
      const chance = 1 / (1 + Math.exp(-values.reduce((sum, v, a) => sum + v * weights[a], 0)));
      const bend = share * Math.max(1e-4, chance * (1 - chance));
      for (let a = 0; a < size; a++) {
        for (let b = 0; b < size; b++) table[a][b] += bend * values[a] * values[b];
        table[a][size] += share * (answer - chance) * values[a];
      }
    }
    for (let a = 0; a < size; a++)
      for (let b = 0; b < size; b++) {
        if (a === b) continue;
        const times = table[b][a] / table[a][a];
        for (let c = a; c <= size; c++) table[b][c] -= times * table[a][c];
      }
    for (let a = 0; a < size; a++) weights[a] += Math.min(3, Math.max(-3, table[a][size] / table[a][a]));
  }
  return maps[0].map((_, i) => maps.reduce((sum, map, a) => sum + (map[i] / 4) * weights[a], weights[size - 1]));
}

/**
 * `map` is the model's answer for `click` ([x, y] from 0 to 1), and `ask` puts several points to it at once, each
 * [x, y, 1 or 0], for its three maps.
 */
export async function settle(map, click, ask) {
  const [yes, no] = [certain(map, 1), certain(map, -1)];
  if (Math.min(yes.length, no.length) < 50) return map;
  const nearest = around(map, 2, 2, 0, (most, v) => Math.max(most, Math.abs(v)), (most) => most);
  const doubt = nearest.map((v) => 1 - ease(4, 9, v));
  if (!doubt.some((v, i) => v > 0.5 && Math.abs(map[i]) < 3)) return map;
  const points = (spots, keep) => spots.map((i) => [((i % LOW) + 0.5) / LOW, (Math.floor(i / LOW) + 0.5) / LOW, keep]);
  const maps = await ask([[...click, 1], ...points(apart(yes, click.map((v) => v * LOW)), 1), ...points(apart(no), 0)]);
  const answer = grid(weigh(maps, yes, no).map((v) => Math.min(LIMIT, Math.max(-LIMIT, v))));
  return map.map((v, i) => v + answer[i] * doubt[i]);
}

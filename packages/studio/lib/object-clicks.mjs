/**
 * Turns clicks into one selection. The model answers a click with three maps: the whole object there, a
 * detail and a part. Several clicks at once it would treat as one object, so each is asked about by itself
 * and the answers are joined in turn: adding never loses what was selected, and taking away never adds. What to
 * take away is the exception. It is often a part the model wouldn't tell apart by itself, such as the frame of a
 * pair of glasses, so it is also told what was added on purpose and must stay.
 *
 * The model's maps are LOW × LOW, however large the photo. Above 0 means selected, and further from 0 means
 * surer. That is coarse for anything small, so it is shown those again, closer (see closeUp).
 */
export const LOW = 256;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const spot = ([x, y]) => {
  const at = (v) => clamp(Math.floor((v / 100) * LOW), 0, LOW - 1);
  return at(y) * LOW + at(x);
};

export const WHOLE = [0, 0, 1, 1];
/** Where clicks are in `frame` ([left, top, right, bottom] of the photo, from 0 to 1), in percentages of that. Those outside are left out. */
export const within = (clicks, [left, top, right, bottom]) =>
  clicks.map(([x, y]) => [(x - left * 100) / (right - left), (y - top * 100) / (bottom - top)]).filter((click) => click.every((v) => v >= 0 && v <= 100));

/** How much a map keeps its outline when the threshold moves, from 0 to 1. A guess hardly does. */
function firmness(map) {
  let sure = 0;
  let maybe = 0;
  for (const v of map) {
    sure += v > 1;
    maybe += v > -1;
  }
  return maybe ? sure / maybe : 0;
}
const isFirm = (map) => firmness(map) > 0.52;

/**
 * Picks the likeliest of the three that has the spot clicked. The model's own scores undervalue whole people,
 * so the whole is judged by its outline.
 */
export function choose({ maps, scores }, click) {
  const fits = maps.map((map) => map[spot(click)] > 0);
  if (fits[0] && isFirm(maps[0])) return 0;
  return [0, 1, 2].sort((a, b) => fits[b] - fits[a] || scores[b] - scores[a])[0];
}

/** How much of the photo a map of `frame` selects, from 0 to 1. */
const share = (map, [left, top, right, bottom] = WHOLE) => (map.reduce((sum, v) => sum + (v > 0), 0) / map.length) * (right - left) * (bottom - top);

/**
 * What to take away at `click`: of all that isn't much worse than the model's best answer, the smallest thing that has
 * none of `added` in it. If they all do, the best: a jacket goes as a whole, even if that is where the person was
 * clicked. Too little is easily made more, but too much looks as if the selection broke, so it is never all that a
 * click added.
 *
 * `answers` are the model's, each about its own `frame`, and `added` has the `size` of what each click added. Gives
 * the answer to use and which of its maps to try, in order.
 */
export function toTakeAway(answers, click, added) {
  const found = answers.flatMap(({ maps, scores, frame }, n) =>
    maps.map((map, which) => {
      const has = (at) => within([at], frame || WHOLE).some((there) => map[spot(there)] > 0);
      return { n, which, size: share(map, frame), good: has(click) ? scores[which] * firmness(map) : 0, lost: added.filter((one) => has(one.click)) };
    }),
  );
  found.sort((a, b) => b.good - a.good);
  const fit = found.filter((one) => one.good && one.lost.every((other) => one.size < other.size * 0.8));
  const apart = fit.filter((one) => !one.lost.length).sort((a, b) => a.size - b.size);
  const first = apart.find((one) => one.good * 2.5 >= fit[0].good) || fit[0] || found[0];
  const others = first.lost.length ? [] : apart.filter((one) => one.n === first.n && one !== first);
  return { answer: answers[first.n], order: [first, ...others].map((one) => one.which) };
}

/** Faint guesses go, and soft edges such as hair stay soft. `chance` is 0–1 and the result 0–255. */
const tone = (chance) => {
  const v = clamp((chance - 0.2) / 0.6, 0, 1);
  return 255 * v * v * (3 - 2 * v) + 0.5;
};
/** The way back from tone(). */
const CHANCE = Float32Array.from({ length: 256 }, (_, v) => (v ? 0.8 - 0.6 * (0.5 + Math.sin(Math.asin(1 - (2 * v) / 255) / 3)) : 0));

/** The chance that either map has each spot, so neighbours such as a shirt and trousers join without a seam. */
const join = (a, b) => a.map((v, i) => (v && b[i] ? tone(1 - (1 - CHANCE[v]) * (1 - CHANCE[b[i]])) : v || b[i]));

/** The least or most (`pick`) of each pixel and those up to `reach` away. */
function spread(map, width, reach, pick) {
  let from = map;
  for (const [step, across] of [[1, true], [width, false]]) {
    const to = new Uint8Array(from.length);
    for (let i = 0; i < from.length; i++) {
      let v = from[i];
      for (let k = 1; k <= reach; k++) {
        const [a, b] = [i - k * step, i + k * step];
        if (across ? i % width >= k : a >= 0) v = pick(v, from[a]);
        if (across ? (i % width) + k < width : b < from.length) v = pick(v, from[b]);
      }
      to[i] = v;
    }
    from = to;
  }
  return from;
}

/** Takes `gone` out of `map`, with the thin lines that would stay along it because no two outlines are the same. */
function takeAway(map, gone, width) {
  const left = map.map((v, i) => Math.min(v, 255 - gone[i]));
  const solid = spread(spread(left, width, 2, Math.min), width, 2, Math.max);
  const beside = spread(gone, width, 4, Math.max);
  return left.map((v, i) => (beside[i] > 127 ? Math.min(v, solid[i]) : v));
}

/** For when taking away would leave next to nothing of what `kept` added: what is nearer to those clicks stays. */
function spare(gone, click, kept, width) {
  const height = gone.length / width;
  const from = ([x, y]) => [(x / 100) * width - 0.5, (y / 100) * height - 0.5];
  const [a, b] = from(click);
  const others = kept.map(from);
  return gone.map((v, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    return v && others.some(([c, d]) => Math.hypot(x - c, y - d) <= Math.hypot(x - a, y - b)) ? 0 : v;
  });
}

/**
 * `clicks` are [x, y, 1 to add or 0 to take away, which map], in order. `ask` puts one click to the model, and
 * `askApart` one to take away, with those added before it that must stay. Its answer is about a `frame` of the
 * photo, or there is none. `finish` turns the chosen map into an 8-bit one, `width` across. Returns those joined,
 * and the clicks with the choices written in, so that the same clicks always select the same thing.
 */
export async function select(clicks, ask, finish, width, askApart = async () => null) {
  const settled = [];
  const brought = new Map(); // What each click added, and its share of the photo.
  let map;
  const selected = (from, [x, y]) => {
    const height = from.length / width;
    return from[Math.min(height - 1, Math.floor((y / 100) * height)) * width + Math.min(width - 1, Math.floor((x / 100) * width))] > 127;
  };
  /** Whether `gone` has nearly all that a click added. */
  const ends = (gone, click) => {
    let [all, left] = [0, 0];
    brought.get(click).map.forEach((v, i) => {
      if (v < 128) return;
      all++;
      left += gone[i] < 128;
    });
    return left < all * 0.2;
  };
  for (const [x, y, keep, which] of clicks) {
    const added = settled.filter((click) => click[2] && map && selected(map, click));
    let answer = await ask([x, y]);
    let order;
    if (keep) order = [choose(answer, [x, y])];
    else {
      const apart = added.length ? await askApart([x, y], added) : null;
      ({ answer, order } = toTakeAway(apart ? [apart, answer] : [answer], [x, y], added.map((click) => ({ click, size: brought.get(click).size }))));
    }
    const { maps } = answer;
    let [chosen, ...others] = which !== undefined ? [which] : order;
    let found = await finish(maps[chosen], [x, y, chosen], answer);
    // The model's maps are too coarse to be certain, so check again that what was to stay does.
    for (const other of others) {
      if (!added.some((click) => selected(found, click))) break;
      const next = await finish(maps[other], [x, y, other], answer);
      if (selected(next, [x, y]) && !added.some((click) => selected(next, click))) [chosen, found] = [other, next];
    }
    if (!keep) {
      const lost = added.filter((click) => selected(found, click) && ends(found, click));
      if (lost.length) found = spare(found, [x, y], lost, width);
    }
    settled.push([x, y, keep ? 1 : 0, chosen]);
    if (keep) brought.set(settled.at(-1), { map: found, size: share(maps[chosen]) });
    if (keep) map = map ? join(map, found) : found;
    else map = map ? takeAway(map, found, width) : new Uint8Array(found.length);
  }
  return { clicks: settled, map };
}

/** Everything joined to `start` where `open` allows, marked in `seen`. */
function flood(start, seen, open) {
  const found = [start];
  seen[start] = 1;
  for (let n = 0; n < found.length; n++) {
    const i = found[n];
    const x = i % LOW;
    for (const [next, there] of [[i - 1, x > 0], [i + 1, x < LOW - 1], [i - LOW, i >= LOW], [i + LOW, i < LOW * (LOW - 1)]]) {
      if (!there || seen[next] || !open(next)) continue;
      seen[next] = 1;
      found.push(next);
    }
  }
  return found;
}

/**
 * The part of the photo to look at again, closer: what was selected and some of what is around it, with stray
 * specks left out. `box` is around the selection and `frame` is what to look at, which is whole pixels of a map
 * width × height. Both are [left, top, right, bottom] from 0 to 1. Nothing if it is most of the photo anyway.
 */
export function closeUp(map, width, height) {
  const seen = new Uint8Array(map.length);
  const areas = [];
  for (let i = 0; i < map.length; i++) if (!seen[i] && map[i] > 0) areas.push(flood(i, seen, (next) => map[next] > 0));
  const most = Math.max(0, ...areas.map((area) => area.length));
  if (!most) return null;
  const box = [1, 1, 0, 0];
  for (const area of areas) {
    if (area.length < most * 0.03) continue;
    for (const i of area) {
      const [x, y] = [i % LOW, Math.floor(i / LOW)];
      box[0] = Math.min(box[0], x / LOW);
      box[1] = Math.min(box[1], y / LOW);
      box[2] = Math.max(box[2], (x + 1) / LOW);
      box[3] = Math.max(box[3], (y + 1) / LOW);
    }
  }
  const frame = box.map((v, k) => {
    const size = box[(k % 2) + 2] - box[k % 2];
    const room = Math.max(size * 0.2, (0.1 - size) / 2, 0.02); // At least a tenth of the photo.
    const pixels = k % 2 ? height : width;
    return (k < 2 ? Math.floor(Math.max(0, v - room) * pixels) : Math.ceil(Math.min(1, v + room) * pixels)) / pixels;
  });
  return (frame[2] - frame[0]) * (frame[3] - frame[1]) > 0.6 ? null : { box, frame };
}

/** Which spot of a map of the whole photo each spot of a close-up is. */
const places = ([left, top, right, bottom]) => Uint32Array.from({ length: LOW * LOW }, (_, i) =>
  spot([(left + (((i % LOW) + 0.5) / LOW) * (right - left)) * 100, (top + ((Math.floor(i / LOW) + 0.5) / LOW) * (bottom - top)) * 100]));

/**
 * Picks the one of three close-ups that shows the same thing as `map`, where answer `which` was chosen. Specks,
 * pieces that aren't part of it and faint guesses away from it go. Nothing if none agrees, because the model then took it for something else.
 */
export function match(maps, map, frame, which) {
  const place = places(frame);
  const scores = maps.map((close) => {
    let both = 0;
    let either = 0;
    for (let i = 0; i < close.length; i++) {
      const [a, b] = [close[i] > 0, map[place[i]] > 0];
      both += a && b;
      either += a || b;
    }
    return either ? both / either : 0;
  });
  const best = Math.max(...scores);
  if (best < 0.7) return null;
  // Close calls go to the whole object. The others tend to leave out a strap or an earring.
  const close = maps[which === 0 && scores[0] > best - 0.05 ? 0 : scores.indexOf(best)];
  const seen = new Uint8Array(close.length);
  const pieces = [];
  for (let i = 0; i < close.length; i++) if (!seen[i] && close[i] > 0 && map[place[i]] > 0) pieces.push(flood(i, seen, (next) => close[next] > 0));
  const least = Math.max(...pieces.map((piece) => piece.length)) * 0.01;
  const kept = new Uint8Array(close.length);
  for (const piece of pieces) if (piece.length >= least) for (const i of piece) kept[i] = 1;
  /** Soft edges belong to what is beside them. */
  const beside = (i) => {
    const [x, y] = [i % LOW, Math.floor(i / LOW)];
    for (let j = Math.max(0, y - 3); j <= Math.min(LOW - 1, y + 3); j++)
      for (let k = Math.max(0, x - 3); k <= Math.min(LOW - 1, x + 3); k++) if (kept[j * LOW + k]) return true;
    return false;
  };
  return close.map((v, i) => (v < -4 || kept[i] || beside(i) ? v : -4));
}

/** Puts a close-up of `frame`, drawn `times` as large, in its place on an empty map of the whole photo. */
export function place(close, times, [left, top, right, bottom], width, height) {
  const out = new Uint8Array(width * height);
  const [w, h] = [right - left, bottom - top];
  // Fade out towards its sides, except where the photo ends too.
  const sure = (i, size, start, end) => Math.min(1, start ? (i * 40) / size : 1, end ? ((size - 1 - i) * 40) / size : 1);
  for (let y = 0; y < h; y++) {
    const down = sure(y, h, top > 0, bottom < height);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < times; j++) for (let i = 0; i < times; i++) sum += close[(y * times + j) * w * times + x * times + i];
      out[(top + y) * width + left + x] = (sum / times ** 2) * down * sure(x, w, left > 0, right < width) + 0.5;
    }
  }
  return out;
}

/** Model map → 8-bit map at the editor's size. See tone(). */
export function enlarge(map, width, height) {
  const out = new Uint8Array(width * height);
  const column = Array.from({ length: width }, (_, x) => {
    const at = clamp(((x + 0.5) * LOW) / width - 0.5, 0, LOW - 1);
    return [Math.floor(at), Math.min(LOW - 1, Math.floor(at) + 1), at % 1];
  });
  for (let y = 0; y < height; y++) {
    const at = clamp(((y + 0.5) * LOW) / height - 0.5, 0, LOW - 1);
    const above = Math.floor(at) * LOW;
    const below = Math.min(LOW - 1, Math.floor(at) + 1) * LOW;
    const down = at % 1;
    for (let x = 0; x < width; x++) {
      const [a, b, t] = column[x];
      const top = map[above + a] + (map[above + b] - map[above + a]) * t;
      const low = map[below + a] + (map[below + b] - map[below + a]) * t;
      out[y * width + x] = tone(1 / (1 + Math.exp(-(top + (low - top) * down))));
    }
  }
  return out;
}

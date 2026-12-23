/** The editor's controls: sliders, curve, colour mixer, colour grading, histogram and masks. */
import { html } from './lib.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { limit } from './geometry.js';
import { BANDS, DYE, HUE, LOCAL_NAMES, MASK_SHAPE, MASK_TYPES, RANGES, ZONES, curveAt, dyeFor, isFlat } from './develop.js';

const icons = {
  Edit: 'M3 6h7m4 0h7M3 12h12m4 0h2M3 18h3m4 0h11M10 4v4M15 10v4M7 16v4',
  Crop: 'M6 2v16h16M2 6h16v16',
  Mask: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 3v18M12 10l5-5M12 16l8-8M14 20l7-7',
  Presets: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  History: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l4 2',
  Export: 'M12 16V3M7 8l5-5 5 5M4 14v6h16v-6',
  Undo: 'M8 5L3 10l5 5M3 10h11q7 0 7 9',
  Redo: 'M16 5l5 5-5 5M21 10H10q-7 0-7 9',
  Before: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14M12 5v14M12 8l4-1M12 12h7M12 16l4 1',
  Split: 'M3 5h18v14H3zM12 2v20',
  Library: 'M10 5l-7 7 7 7M3 12h18',
  Auto: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16v5M16.5 18.500h5',
  brush: 'M8 15L19 3l2 2L10 17M8 15q-4 0-5 6q8 0 7-4z',
  linear: 'M3 6h18M3 12h18M3 18h18M12 6v12',
  radial: 'M12 4a8 8 0 1 0 .1 0M12 9a3 3 0 1 0 .1 0',
  subject: 'M12 4a4 4 0 1 0 .1 0M5 20q0-6 7-6t7 6',
  background: 'M3 4h18v16H3zM3 17l6-7 5 5 3-3 4 5',
  light: 'M12 8a4 4 0 1 0 .1 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  colour: 'M12 3q7 8 7 12a7 7 0 0 1-14 0q0-4 7-12z',
  picker: 'M4 20l1-4 9-9 3 3-9 9zM13 5l2-2 6 6-2 2zM11 6l7 7',
  object: 'M8 3H5q-2 0-2 2v3M3 13v3M12 3h3M19 3q2 0 2 2v3M3 19q0 2 2 2h2M11 10l10 4-4.500 1.800L14.500 20z',
  target: 'M12 5a7 7 0 1 0 .1 0M12 2v6M12 16v6M2 12h6M16 12h6',
  Shown: 'M2 12q10-13 20 0q-10 13-20 0M12 9a3 3 0 1 0 .1 0',
  Hidden: 'M2 12q10-13 20 0q-10 13-20 0M4 20L20 4',
  Invert: 'M12 4a8 8 0 1 0 .1 0M12 4v16M12 7l5 2M12 12h8M12 17l5-2',
  Copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  Remove: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  Turn: 'M20 5v6h-6M20 11a8 8 0 1 0-2 6',
  Across: 'M12 3v18M9 7L3 17h6zM15 7l6 10h-6z',
  Down: 'M3 12h18M7 9L17 3v6zM7 15l10 6v-6z',
  Help: 'M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 18v.2',
};
export const glyph = (name) =>
  icons[name] &&
  html`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d=${icons[name]} /></svg>`;

export const NAMES = {
  exposure: 'Exposure', contrast: 'Contrast', highlights: 'Highlights', shadows: 'Shadows', whites: 'Whites', blacks: 'Blacks',
  temperature: 'Temperature', tint: 'Tint', hue: 'Hue', vibrance: 'Vibrance', saturation: 'Saturation', clarity: 'Clarity', dehaze: 'Dehaze',
  texture: 'Texture', sharpen: 'Sharpening', noise: 'Noise reduction', vignette: 'Vignette', grain: 'Grain',
  straighten: 'Straighten', tiltV: 'Vertical', tiltH: 'Horizontal', lens: 'Distortion',
};
const signed = (v, digits = 0) => (v > 0 ? '+' : '') + v.toFixed(digits);

/**
 * One setting. Drag, use the arrow keys (Shift for bigger steps), type a number, or double-click to
 * reset. `change(value, continuing)` is called as you drag; `end` when you let go.
 */
export function Slider({ name, label = NAMES[name] || name, value, range = RANGES[name], change, end, peek }) {
  const [min, max, start, step] = range;
  const [text, type] = useState(null);
  const skip = useRef(false);
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const v = value ?? start;
  const at = (x) => ((x - min) / (max - min)) * 100;
  const zero = at(limit(start, min, max));
  const commit = (e) => {
    const typed = e.target.value.trim().replace(',', '.').replace('−', '-');
    const next = Number(typed);
    type(null);
    if (skip.current || !typed || !Number.isFinite(next)) return void (skip.current = false);
    change(limit(next, min, max));
    end();
  };
  const by = (n) => change(Math.round(limit(v + n * step, min, max) / step) * step, true);
  return html`<div class="slide" data-control=${name} data-changed=${v !== start}>
    <span class="slide-name" title="Double-click to reset" onDblClick=${() => { change(start); end(); }}>${label}</span>
    <input
      type="range" aria-label=${label} min=${min} max=${max} step=${step} value=${v}
      style=${{ '--from': Math.min(zero, at(v)) + '%', '--to': Math.max(zero, at(v)) + '%' }}
      onInput=${(e) => change(+e.target.value, true)}
      onPointerDown=${(e) => peek?.(e.altKey)}
      onPointerUp=${() => { peek?.(false); end(); }}
      onPointerCancel=${() => { peek?.(false); end(); }}
      onDblClick=${() => { change(start); end(); }}
      onKeyDown=${(e) => {
        const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
        if (!way || !e.shiftKey) return;
        e.preventDefault();
        by(way * 10);
      }}
    />
    <input
      class="slide-value" type="text" inputmode="decimal" aria-label=${label + ' value'} value=${text ?? (min < 0 ? signed(v, digits) : v.toFixed(digits))}
      onFocus=${(e) => {
        const node = e.target;
        const shown = v.toFixed(digits);
        node.value = shown;
        node.select();
        type(shown);
        // A click then puts the cursor somewhere, so select again, unless you have started typing.
        requestAnimationFrame(() => node.value === shown && node.select());
      }}
      onInput=${(e) => type(e.target.value)}
      onBlur=${commit}
      onKeyDown=${(e) => {
        const way = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (way) {
          e.preventDefault();
          const next = limit(v + way * step * (e.shiftKey ? 10 : 1), min, max);
          type(next.toFixed(digits));
          change(Math.round(next / step) * step, true);
        }
        if (e.key === 'Enter') e.target.blur();
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); skip.current = true; e.target.blur(); }
      }}
    />
  </div>`;
}

/** A group of settings that folds away, shows when it's in use, and resets on its own. */
export function Section({ id, title, used, reset, open, toggle, action, children }) {
  return html`<section class="group" data-open=${open}>
    <header>
      <button type="button" class="group-title" aria-expanded=${open} onClick=${() => toggle(id)}><i class="chevron" />${title}${used && html`<b class="used" title="Changed" />`}</button>
      ${used && html`<button type="button" class="quiet" onClick=${reset} aria-label=${'Reset ' + title}>Reset</button>`}
      ${action}
    </header>
    ${open && html`<div class="group-body">${children}</div>`}
  </section>`;
}

/** Redrawn directly after each frame, so it keeps up with the sliders. */
export function Histogram({ reading, clipping, toggle }) {
  const canvas = useRef();
  const low = useRef();
  const high = useRef();
  useEffect(() => {
    reading.current = (data) => {
      const c = canvas.current?.getContext('2d');
      if (!c || !data) return;
      const { width, height } = c.canvas;
      c.clearRect(0, 0, width, height);
      // The ends hold clipped tones and would flatten everything else.
      const peak = Math.max(1, ...data.bins.flatMap((b) => [...b.subarray(3, 252)])) ** 0.6;
      c.globalCompositeOperation = 'screen';
      data.bins.forEach((bins, i) => {
        c.fillStyle = ['#d8504c', '#3f9e60', '#4a72d8', '#6d7178'][i];
        c.beginPath();
        c.moveTo(0, height);
        for (let x = 0; x < 256; x++) c.lineTo((x / 255) * width, height - Math.min(1, bins[x] ** 0.6 / peak) * (height - 4));
        c.lineTo(width, height);
        c.fill();
      });
      for (const [node, share, name] of [[low.current, data.dark, 'shadows'], [high.current, data.bright, 'highlights']]) {
        node.dataset.clipped = share > 0.0005;
        node.title = `${(share * 100).toFixed(1)}% of ${name} lost. Click to show where (J)`;
      }
    };
    return () => (reading.current = null);
  }, []);
  return html`<div class="histogram">
    <canvas ref=${canvas} width="512" height="132" role="img" aria-label="Histogram" />
    <button type="button" ref=${low} aria-label="Show clipped shadows and highlights" aria-pressed=${clipping} onClick=${toggle} />
    <button type="button" ref=${high} aria-label="Show clipped highlights and shadows" aria-pressed=${clipping} onClick=${toggle} />
  </div>`;
}

const inks = { rgb: '#dfe5ee', red: '#ff746c', green: '#6fd08f', blue: '#7da5ff' };
export function Curve({ curves = {}, change, end }) {
  const [channel, pick] = useState('rgb');
  const drag = useRef(null);
  const plot = useRef();
  const points = curves[channel] || [[0, 0], [100, 100]];
  const put = (list, continuing) => {
    const next = { ...curves, [channel]: list };
    if (isFlat(list)) delete next[channel];
    change(Object.keys(next).length ? next : undefined, continuing);
  };
  const spot = (e) => {
    const b = plot.current.getBoundingClientRect();
    return [limit((100 * (e.clientX - b.left)) / b.width), limit(100 - (100 * (e.clientY - b.top)) / b.height)];
  };
  const shift = (list, i, x, y) => list.map((p, j) => (j === i ? [i === 0 ? limit(x, 0, list[1][0] - 1) : i === list.length - 1 ? limit(x, list[i - 1][0] + 1) : limit(x, list[i - 1][0] + 1, list[i + 1][0] - 1), limit(y)] : p));
  const remove = (i) => {
    if (i > 0 && i < points.length - 1) {
      put(points.toSpliced(i, 1));
      end();
    }
  };
  function down(e) {
    if (e.button !== 0) return;
    const [x, y] = spot(e);
    let list = points;
    let i = list.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 6);
    if (i < 0) {
      if (list.length >= 16) return;
      i = list.findIndex((p) => p[0] > x + 0.5);
      if (i < 1 || x - list[i - 1][0] < 1) return;
      list = list.toSpliced(i, 0, [x, y]);
      put(list, true);
    }
    drag.current = { i, list };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e) {
    const d = drag.current;
    if (!d) return;
    const b = plot.current.getBoundingClientRect();
    // Pull a point off the graph to remove it.
    const off = e.clientY < b.top - 30 || e.clientY > b.bottom + 30;
    const inner = d.i > 0 && d.i < d.list.length - 1;
    put(off && inner ? d.list.toSpliced(d.i, 1) : shift(d.list, d.i, ...spot(e)), true);
  }
  const at = curveAt(points);
  const path = Array.from({ length: 101 }, (_, x) => `${x},${(100 - at(x)).toFixed(2)}`).join(' ');
  return html`<div class="curve">
    <div class="curve-channels" role="group" aria-label="Curve channel">
      ${Object.keys(inks).map((c) => html`<button type="button" style=${{ '--ink': inks[c] }} aria-pressed=${c === channel} data-used=${Boolean(curves[c])} onClick=${() => pick(c)}>${c === 'rgb' ? 'RGB' : c[0].toUpperCase() + c.slice(1)}</button>`)}
    </div>
    <svg ref=${plot} class="tone-plot" viewBox="0 0 100 100" role="group" aria-label="Tone curve" onPointerDown=${down} onPointerMove=${move} onPointerUp=${() => { drag.current = null; end(); }} onPointerCancel=${() => { drag.current = null; end(); }}>
      <path d="M25 0v100M50 0v100M75 0v100M0 25h100M0 50h100M0 75h100M0 100L100 0" />
      <polyline points=${path} style=${{ stroke: inks[channel] }} />
      ${points.map(([x, y], i) => html`<circle
        tabindex="0" role="slider" aria-label=${'Output at ' + Math.round(x) + '%'} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(y)}
        cx=${x} cy=${100 - y} r="2.2" onDblClick=${() => remove(i)}
        onKeyDown=${(e) => {
          if (['Backspace', 'Delete'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); remove(i); }
          const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
          if (step) { e.preventDefault(); e.stopPropagation(); put(shift(points, i, x + step[0], y + step[1]), true); }
        }}
      />`)}
    </svg>
    <p class="hint">Click to add a point. Double-click one to remove it.</p>
  </div>`;
}

const MIXES = [['Hue', 0], ['Saturation', 1], ['Brightness', 2]];
export const paint = (hue, chroma = 0.13, light = 0.7) => `oklch(${light} ${chroma} ${hue})`;
export function Mixer({ mixer = {}, change, end, picking, pick }) {
  const [index, show] = useState(1);
  const set = (band, value, continuing) => {
    const next = { ...mixer, [band]: [0, 1, 2].map((i) => (i === index ? value : mixer[band]?.[i] || 0)) };
    if (!next[band].some(Boolean)) delete next[band];
    change(Object.keys(next).length ? next : undefined, continuing);
  };
  const track = (hue) =>
    index === 0 ? `linear-gradient(90deg, ${[-30, 0, 30].map((d) => paint(hue + d)).join(', ')})`
    : index === 1 ? `linear-gradient(90deg, ${paint(hue, 0.01)}, ${paint(hue, 0.17)})`
    : `linear-gradient(90deg, ${paint(hue, 0.08, 0.3)}, ${paint(hue, 0.1, 0.88)})`;
  return html`<div class="mixer">
    <div class="row">
      <div class="tabs" role="group" aria-label="Mixer adjusts">
        ${MIXES.map(([name, i]) => html`<button type="button" aria-pressed=${i === index} data-used=${Object.values(mixer).some((v) => v[i])} onClick=${() => { show(i); if (picking) pick(i); }}>${name}</button>`)}
      </div>
      <button type="button" class="tool-button" aria-pressed=${picking} title="Drag a colour in the photo to adjust it" aria-label="Adjust colours by dragging on the photo" onClick=${() => pick(picking ? null : index)}>${glyph('target')}</button>
    </div>
    ${Object.entries(BANDS).map(([band, hue]) => html`<div style=${{ '--track': track(hue) }} class="tinted">
      <${Slider} key=${band} name=${band} label=${band[0].toUpperCase() + band.slice(1)} range=${[-100, 100, 0, 1]} value=${mixer[band]?.[index] || 0} change=${(v, more) => set(band, v, more)} end=${end} />
    </div>`)}
  </div>`;
}

function Wheel({ zone, value: [hue = 0, amount = 0, light = 0] = [], change, end }) {
  const disc = useRef();
  const drag = useRef(false);
  const name = zone[0].toUpperCase() + zone.slice(1);
  const set = (e) => {
    const b = disc.current.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width - 0.5;
    const y = 0.5 - (e.clientY - b.top) / b.height;
    change([Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360), Math.round(limit(Math.hypot(x, y) * 200)), light], true);
  };
  const angle = (hue * Math.PI) / 180;
  return html`<div class="wheel">
    <button type="button" class="wheel-name" title="Reset" onClick=${() => { change([0, 0, 0]); end(); }}>${name}</button>
    <div
      ref=${disc} class="disc" tabindex="0" role="slider" aria-label=${name + ' colour'} aria-valuenow=${amount} aria-valuemin="0" aria-valuemax="100" aria-valuetext=${`Hue ${hue}°, strength ${amount}`}
      onPointerDown=${(e) => { if (e.button) return; drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); set(e); }}
      onPointerMove=${(e) => drag.current && set(e)}
      onPointerUp=${() => { drag.current = false; end(); }} onPointerCancel=${() => { drag.current = false; end(); }}
      onDblClick=${() => { change([0, 0, light]); end(); }}
      onKeyDown=${(e) => {
        const step = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 2], ArrowDown: [0, -2] }[e.key];
        if (!step) return;
        e.preventDefault();
        change([(hue + step[0] + 360) % 360, limit(amount + step[1]), light], true);
      }}
    ><i style=${{ left: 50 + Math.cos(angle) * amount * 0.5 + '%', top: 50 - Math.sin(angle) * amount * 0.5 + '%', background: paint(hue, amount * 0.0014, 0.75) }} /></div>
    <input type="range" min="-100" max="100" value=${light} aria-label=${name + ' brightness'} title="Brightness" onInput=${(e) => change([hue, amount, +e.target.value], true)} onPointerUp=${end} onDblClick=${() => { change([hue, amount, 0]); end(); }} />
  </div>`;
}
export function Grading({ grade = {}, change, end }) {
  const set = (patch, more) => {
    const next = { ...grade, ...patch };
    const used = ZONES.some((z) => next[z]?.[1] || next[z]?.[2]);
    change(used ? next : undefined, more);
  };
  return html`<div class="wheels">${ZONES.map((zone) => html`<${Wheel} key=${zone} zone=${zone} value=${grade[zone]} change=${(v, more) => set({ [zone]: v }, more)} end=${end} />`)}</div>
    <${Slider} name="balance" label="Balance" range=${[-100, 100, 0, 1]} value=${grade.balance || 0} change=${(v, more) => set({ balance: v }, more)} end=${end} />`;
}

const start = (type) => Object.fromEntries(Object.entries(MASK_SHAPE[type] || {}).map(([k, v]) => [k, v[2]]));
export function newMask(type, masks) {
  const count = masks.filter((m) => m.type === type).length;
  return {
    id: Math.random().toString(36).slice(2, 10), type, ...start(type), adjust: {},
    name: MASK_TYPES[type] + (count ? ' ' + (count + 1) : ''),
    ...(type === 'brush' && { strokes: [] }),
    ...(type === 'object' && { points: [] }),
  };
}

const DYES = { Red: '#c8282d', Orange: '#e07020', Yellow: '#e8c020', Green: '#3f8f45', Teal: '#1f9a94', Blue: '#2a62c4', Purple: '#7b45b5', Pink: '#e0699f', Brown: '#7a4a2a', White: '#f0efec', Grey: '#85868a', Black: '#232326' };
const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** One click of an object mask. Each has settings of its own. */
function Click({ points, at, change, remove, setBrush }) {
  const [x, y, keep, reach] = points[at];
  const set = (point, label) => change({ points: points.with(at, point) }, label);
  const only = keep && points.filter((p) => p[2]).length === 1;
  return html`<div class="click" role="group" aria-label="This click">
    <div class="row"><i data-keep=${Boolean(keep)} /><span class="slide-name">${points.length > 1 ? `Click ${at + 1} of ${points.length}` : 'This click'}</span>
      <button type="button" class="tool-button" aria-label="Remove this click" title="Remove this click" onClick=${() => remove(at)}>${glyph('Remove')}</button></div>
    ${points.length > 1 && html`<div class="row"><div class="tabs" role="group" aria-label="What this click does">
      ${[['Adds', 1], ['Takes away', 0]].map(([label, way]) => html`<button type="button" disabled=${!way && only} title=${!way && only ? 'Something has to be added first' : null} aria-pressed=${keep === way} onClick=${() => keep !== way && set([x, y, way], label)}>${label}</button>`)}
    </div></div>`}
    <div class="row"><div class="tabs" role="group" aria-label="How much this click takes">
      ${[['Whole', 0, 'The whole object'], ['Part', 2, 'The part you clicked, such as a jacket'], ['Detail', 1, 'Only what is right under the click']].map(([label, size, title]) => html`<button type="button" title=${title} aria-pressed=${reach === size} onClick=${() => { if (keep) setBrush({ reach: size }); set([x, y, keep, size], 'Select ' + label.toLowerCase()); }}>${label}</button>`)}
    </div></div>
  </div>`;
}

/** Gives a mask a new colour. */
function Dye({ mask, change, end, recolour, hideOverlay }) {
  const [hue, vivid, light] = mask.dye || [];
  const set = (i, value, more) => change({ dye: mask.dye.with(i, value) }, 'Change colour', more);
  const chosen = (hex) => Boolean(mask.dye) && dyeFor(parts(hex)).slice(0, 2).every((v, i) => v === mask.dye[i]);
  const custom = mask.dye && !Object.values(DYES).some(chosen);
  const wheel = `linear-gradient(90deg, ${Array.from({ length: 13 }, (_, i) => paint(i * 30)).join(', ')})`;
  return html`<div class="dye">
    <span class="slide-name">Change colour</span>
    <div class="swatches" role="group" aria-label="Change colour">
      <button type="button" class="none" aria-label="Original colour" title="Original colour" aria-pressed=${!mask.dye} onClick=${() => { change({ dye: undefined }, 'Change colour'); hideOverlay(); }} />
      ${Object.entries(DYES).map(([name, hex]) => html`<button type="button" aria-label=${name} title=${name} style=${{ background: hex }} aria-pressed=${chosen(hex)} onClick=${() => recolour(hex)} />`)}
      <label class="any" title="Any colour" data-chosen=${custom}><input type="color" aria-label="Any colour" onInput=${(e) => recolour(e.target.value, true)} onChange=${end} /></label>
    </div>
    ${mask.dye && html`
      <div class="tinted" style=${{ '--track': wheel }}><${Slider} key=${mask.id + 'dye0'} name="dye-hue" label="Colour" range=${DYE[0]} value=${hue} change=${(v, more) => set(0, v, more)} end=${end} /></div>
      <div class="tinted" style=${{ '--track': `linear-gradient(90deg, ${paint(hue, 0)}, ${paint(hue, 0.2)})` }}><${Slider} key=${mask.id + 'dye1'} name="dye-vivid" label="Vividness" range=${DYE[1]} value=${vivid} change=${(v, more) => set(1, v, more)} end=${end} /></div>
      <${Slider} key=${mask.id + 'dye2'} name="dye-light" label="Lightness" range=${DYE[2]} value=${light} change=${(v, more) => set(2, v, more)} end=${end} />`}
  </div>`;
}

export function Masks({ masks, active, select, add, update, remove, duplicate, brush, setBrush, change, end, touching, setTouching, missing, tinted, setTinted, peek, dot, removeDot, recolour }) {
  const mask = masks.find((m) => m.id === active);
  const adjust = (name, value, more) => {
    const next = { ...mask.adjust, [name]: value };
    if (!value) delete next[name];
    change({ adjust: next }, NAMES[name], more);
  };
  const slider = (name) => html`<${Slider} key=${mask.id + name} name=${name} range=${{ sharpen: [-100, 100, 0, 1], hue: HUE }[name] || RANGES[name]} value=${mask.adjust[name] || 0} change=${(v, more) => adjust(name, v, more)} end=${end} peek=${peek} />`;
  const shape = (name, label) => {
    const [min, max, begin] = MASK_SHAPE[mask.type][name];
    return html`<${Slider} key=${mask.id + name} name=${name} label=${label} range=${[min, max, begin, 1]} value=${mask[name]} change=${(v, more) => change({ [name]: v }, label, more)} end=${end} />`;
  };
  const tip = {
    brush: 'Paint on the photo. Hold Option to erase. [ and ] change the size.',
    linear: 'Drag across the photo: full effect where you start, fading to where you stop.',
    radial: 'Drag on the photo to draw an oval.',
    light: 'Click a tone in the photo to select everything that bright.',
    colour: 'Click a colour in the photo to select it.',
    object: touching ? 'Paint in what the clicks missed. Hold Option to paint something out. [ and ] change the size.' : mask?.points?.length ? 'Click more of the photo to add it. Hold Option to take something away. Click a dot to change or remove it.' : 'Click something in the photo to select it.',
  }[mask?.type];
  return html`<div class="masks">
    ${masks.length > 0 && html`<ul class="mask-list">
      ${masks.map((m) => html`<li key=${m.id} data-active=${m.id === active} data-off=${Boolean(m.off)}>
        <button type="button" class="mask-name" aria-pressed=${m.id === active} onClick=${() => select(m.id === active ? null : m.id)}>${glyph(m.type)}<span>${m.name || MASK_TYPES[m.type]}</span></button>
        <button type="button" class="tool-button" aria-label=${(m.off ? 'Show ' : 'Hide ') + (m.name || m.type)} title=${m.off ? 'Turn on' : 'Turn off'} onClick=${() => update(m.id, { off: !m.off })}>${glyph(m.off ? 'Hidden' : 'Shown')}</button>
        <button type="button" class="tool-button" aria-label=${'Delete ' + (m.name || m.type)} title="Delete" onClick=${() => remove(m.id)}>${glyph('Remove')}</button>
      </li>`)}
    </ul>`}
    ${!mask && html`<div class="mask-add"><p class="hint">${missing.includes('object') ? (masks.length ? 'Add another mask' : 'Adjust just part of the photo. What would you like to select?') : 'Click anything in the photo to select it, or choose a mask.'}</p>
      ${Object.entries(MASK_TYPES).map(([type, title]) => html`<button type="button" disabled=${masks.length >= 8 || missing.includes(type)} onClick=${() => add(type)}>${glyph(type)}<span>${title}</span></button>`)}
    </div>`}
    ${mask && html`<div class="mask-edit">
      ${tip && html`<p class="hint">${tip}</p>`}
      <div class="row">
        <button type="button" class="chip" aria-pressed=${Boolean(mask.invert)} onClick=${() => update(mask.id, { invert: !mask.invert })}>${glyph('Invert')}Invert</button>
        <button type="button" class="chip" aria-pressed=${tinted} title="Show the selected area in red (O)" onClick=${() => setTinted(!tinted)}>${glyph(tinted ? 'Shown' : 'Hidden')}Overlay</button>
        <button type="button" class="chip" onClick=${() => duplicate(mask)}>${glyph('Copy')}Duplicate</button>
      </div>
      ${mask.type === 'object' && html`<div class="row"><div class="tabs" role="group" aria-label="Select with">
          <button type="button" aria-pressed=${!touching} onClick=${() => setTouching(false)}>Click</button>
          <button type="button" aria-pressed=${touching} title="Paint parts in or out by hand (B)" onClick=${() => setTouching(true)}>Brush</button>
        </div></div>`}
      ${(mask.type === 'brush' || touching) && html`<div class="row"><div class="tabs" role="group" aria-label="Brush">
          <button type="button" aria-pressed=${!brush.erase} onClick=${() => setBrush({ erase: false })}>Paint</button>
          <button type="button" aria-pressed=${brush.erase} onClick=${() => setBrush({ erase: true })}>Erase</button>
        </div><button type="button" class="quiet" disabled=${!mask.strokes?.length} onClick=${() => change({ strokes: [] }, 'Clear strokes')}>Clear</button></div>
        ${[['size', 'Size', [1, 60, 10, 1]], ['soft', 'Softness', [0, 100, 60, 1]], ['flow', 'Flow', [5, 100, 100, 1]]].map(([k, label, range]) => html`<${Slider} key=${k} name=${k} label=${label} range=${range} value=${brush[k]} change=${(v) => setBrush({ [k]: v })} end=${() => {}} />`)}`}
      ${mask.type === 'object' && !touching && html`<div class="row"><span class="slide-name">Next click</span><div class="tabs" role="group" aria-label="Next click">
          <button type="button" aria-pressed=${!brush.erase} onClick=${() => setBrush({ erase: false })}>Add</button>
          <button type="button" aria-pressed=${brush.erase} disabled=${!mask.points.length} onClick=${() => setBrush({ erase: true })}>Take away</button>
        </div><button type="button" class="quiet" disabled=${!mask.points.length && !mask.strokes?.length} onClick=${() => { setBrush({ erase: false, reach: undefined }); change({ points: [], strokes: [] }, 'Clear selection'); }}>Clear</button></div>
        ${mask.points[dot] && html`<${Click} points=${mask.points} at=${dot} change=${change} remove=${removeDot} setBrush=${setBrush} />`}`}
      ${mask.type === 'radial' && shape('feather', 'Softness')}
      ${mask.type === 'light' && html`${shape('from', 'Darkest')}${shape('to', 'Brightest')}${shape('feather', 'Softness')}`}
      ${mask.type === 'colour' && shape('reach', 'Range')}
      <${Slider} key=${mask.id + 'amount'} name="amount" label="Mask strength" range=${[0, 200, 100, 1]} value=${mask.amount ?? 100} change=${(v, more) => change({ amount: v }, 'Mask strength', more)} end=${end} />
      <hr />
      <${Dye} mask=${mask} change=${change} end=${end} recolour=${(hex, more) => recolour(mask.id, parts(hex), more)} hideOverlay=${() => setTinted(false)} />
      <hr />
      ${LOCAL_NAMES.flatMap((name) => (name === 'vibrance' && !mask.dye ? ['hue', name] : [name])).map(slider)}
      <button type="button" class="quiet done" onClick=${() => select(null)}>Done with this mask</button>
    </div>`}
  </div>`;
}

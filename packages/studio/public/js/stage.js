/** The photograph being edited: live drawing, zoom, and everything you can do on the picture itself. */
import { html } from './lib.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { box, limit, resize } from './geometry.js';
import { FRAMING, RANGES, bandsNear, hueOf, reveal, shapeOf, sizeOf } from './develop.js';
import { locate } from './kernel.js';
import { Renderer } from './renderer.js';

const PAD = 14;
const MAX_ZOOM = 8;
const framing = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => FRAMING.includes(k)));

export function Stage(props) {
  const { photo, media, recipe, tool, mask, fresh, brush, tinted, picking, speed, before, split, clipping, busy } = props;
  const mat = useRef();
  const canvas = useRef();
  const loupe = useRef();
  const renderer = useRef(null);
  const latest = useRef(props);
  latest.current = props;
  const [fallback, setFallback] = useState(false);
  const [area, setArea] = useState([0, 0]);
  const [view, setView] = useState(null); // null fits the window; otherwise { scale, u, v }
  const [sharp, setSharp] = useState(null); // the full-size original, once you zoom past the preview
  const [divide, setDivide] = useState(0.5);
  const [cursor, setCursor] = useState(null);
  const [painting, setPainting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [space, setSpace] = useState(false);
  const gesture = useRef(null);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cropping = tool === 'Crop';
  const paints = tool === 'Mask' && mask && props.paints;

  // --- Drawing -------------------------------------------------------------------------------

  useEffect(() => {
    const start = () => {
      try {
        renderer.current = new Renderer(canvas.current);
      } catch (error) {
        console.warn(error);
        setFallback(true);
        props.onFallback();
      }
    };
    start();
    const lost = (e) => e.preventDefault();
    const back = () => {
      start();
      drawn.current = {};
      schedule();
    };
    const node = canvas.current;
    node.addEventListener('webglcontextlost', lost);
    node.addEventListener('webglcontextrestored', back);
    const observer = new ResizeObserver(([{ contentRect: r }]) => setArea([r.width, r.height]));
    observer.observe(mat.current);
    return () => {
      observer.disconnect();
      node.removeEventListener('webglcontextlost', lost);
      node.removeEventListener('webglcontextrestored', back);
      renderer.current?.dispose();
    };
  }, []);

  const width = media?.analysis.width || photo.width || 3;
  const height = media?.analysis.height || photo.height || 2;
  const shape = shapeOf(recipe, width, height, cropping);
  const size = sizeOf(shape, width, height);
  const pad = cropping ? 34 : PAD;
  const fit = Math.min((area[0] - pad * 2) / size[0], (area[1] - pad * 2) / size[1]);
  const scale = view && !cropping ? view.scale / dpr : fit; // CSS pixels per picture pixel
  const w = size[0] * scale;
  const h = size[1] * scale;
  const hold = (centre, length, room) => (length <= room ? (room - length) / 2 : limit(room / 2 - centre * length, room - length, 0));
  const left = view && !cropping ? hold(view.u, w, area[0]) : (area[0] - w) / 2;
  const top = view && !cropping ? hold(view.v, h, area[1]) : (area[1] - h) / 2;
  const ready = Boolean(media && area[0] && !fallback);

  const drawn = useRef({});
  const frame = useRef(0);
  const place = useRef();
  place.current = { left, top, w, h, sharp, area, split: split ? divide : 0 };
  function paint() {
    frame.current = 0;
    const p = latest.current;
    const at = place.current;
    const r = renderer.current;
    if (!r || !p.media || !at.area[0]) return;
    const node = canvas.current;
    const cw = Math.round(at.area[0] * dpr);
    const ch = Math.round(at.area[1] * dpr);
    if (node.width !== cw || node.height !== ch) {
      node.width = cw;
      node.height = ch;
    }
    const image = at.sharp?.key === p.media.key ? at.sharp.bitmap : p.media.pixels || p.media.bitmap;
    if (drawn.current.image !== image) {
      r.open(image, p.media.analysis);
      drawn.current = { image };
    }
    if (drawn.current.subject !== p.media.subject) {
      r.setSubject(p.media.subject || null);
      drawn.current.subject = p.media.subject;
    }
    r.setObjects(p.media.objects);
    const whole = p.tool === 'Crop';
    r.draw(p.before ? framing(p.recipe) : p.trial || p.recipe, {
      place: [at.left * dpr, at.top * dpr, at.w * dpr, at.h * dpr],
      whole,
      split: p.before ? 0 : at.split,
      clipping: p.clipping && !p.before,
      tint: p.tinted && p.mask && !p.before ? { id: p.mask.id, strength: 0.55 } : null,
      measure: true,
    });
    p.onMeasure(r.histogram);
  }
  const schedule = () => (frame.current ||= requestAnimationFrame(paint));
  useLayoutEffect(() => void schedule());
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  useEffect(() => {
    setView(null);
    setSharp(null);
  }, [media?.key]);
  // Zooming past the preview's own pixels brings in the original at full size.
  const near = media?.pixels || media?.bitmap;
  const wants = ready && view && near.width < width && (scale * dpr * Math.max(width, height)) / Math.max(near.width, near.height) > 1.05;
  useEffect(() => {
    if (!wants || sharp?.key === media.key) return;
    let stale = false;
    media.full().then((bitmap) => !stale && setSharp({ key: media.key, bitmap })).catch(props.onError);
    return () => (stale = true);
  }, [wants, media?.key]);

  // --- Zoom ----------------------------------------------------------------------------------

  const zoomTo = (next, x = area[0] / 2, y = area[1] / 2) => {
    if (!ready || cropping) return;
    if (!next || next <= fit * dpr * 1.01) return setView(null);
    const s = Math.min(MAX_ZOOM, next);
    const u = (x - left) / w;
    const v = (y - top) / h;
    const nw = (size[0] * s) / dpr;
    const nh = (size[1] * s) / dpr;
    setView({ scale: s, u: limit(u - (x - area[0] / 2) / nw, 0, 1), v: limit(v - (y - area[1] / 2) / nh, 0, 1) });
  };
  const pan = (dx, dy) =>
    setView((now) => {
      if (!now) return now;
      const across = Math.min(0.5, area[0] / 2 / w);
      const down = Math.min(0.5, area[1] / 2 / h);
      return { ...now, u: limit(now.u - dx / w, across, 1 - across), v: limit(now.v - dy / h, down, 1 - down) };
    });
  const current = view && !cropping ? view.scale : fit * dpr;
  const closer = fit * dpr > 0.75 ? 2 : 1; // 100%, unless the window already shows nearly that
  props.control.current = {
    lightUnder: (id) => renderer.current?.lightUnder(props.recipe, id) ?? null,
    toggle: () => zoomTo(view ? 0 : closer),
    step: (way) => zoomTo(current * (way > 0 ? 1.5 : 1 / 1.5)),
    fit: () => setView(null),
    to: (s) => zoomTo(s),
  };
  useEffect(() => {
    const node = mat.current;
    const wheel = (e) => {
      e.preventDefault();
      const b = node.getBoundingClientRect();
      if (live.current.speed) return live.current.nudge(-(e.deltaY || e.deltaX) / 4);
      if (e.ctrlKey || e.metaKey) return live.current.zoomTo(live.current.current * Math.exp(-e.deltaY / 120), e.clientX - b.left, e.clientY - b.top);
      live.current.pan(-e.deltaX, -e.deltaY);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    const key = (e) => {
      if (e.code !== 'Space' || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
      e.preventDefault();
      setSpace(e.type === 'keydown');
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      node.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, []);

  // --- Working on the picture ----------------------------------------------------------------

  const local = (e) => {
    const b = mat.current.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  const toOriginal = ([x, y]) => locate(shape, (x - left) / w, (y - top) / h).map((n) => n * 100);
  const toScreen = (x, y) => {
    const [u, v] = reveal(shape, x, y);
    return [left + u * w, top + v * h];
  };
  const inside = ([x, y]) => x >= left && y >= top && x <= left + w && y <= top + h;
  /** The original's average colour in a small patch, 0–1. */
  const sample = ([x, y]) => {
    const { bitmap } = media;
    const c = (loupe.current ||= new OffscreenCanvas(5, 5)).getContext('2d', { willReadFrequently: true });
    const px = limit(Math.round((x / 100) * bitmap.width) - 2, 0, bitmap.width - 5);
    const py = limit(Math.round((y / 100) * bitmap.height) - 2, 0, bitmap.height - 5);
    c.drawImage(bitmap, px, py, 5, 5, 0, 0, 5, 5);
    const d = c.getImageData(0, 0, 5, 5).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) sum[j] += d[i + j];
    return sum.map((n) => n / 25 / 255);
  };
  const long = Math.max(width, height);
  const ax = width / long;
  const ay = height / long;
  const setMask = (patch, label, continuing) => props.onMask({ ...patch }, label, continuing);

  const nudge = (amount, from, done) => {
    const [min, max, start, step] = RANGES[speed];
    const base = from ?? recipe[speed] ?? start;
    const unit = (max - min) / 200;
    const value = limit(Math.round((base + amount * unit) / step) * step, min, max);
    props.onChange({ [speed]: value }, speed, !done);
  };
  const live = useRef();
  live.current = { speed, zoomTo, pan, current, nudge: (n) => speed && nudge(n) };

  function down(e) {
    if (busy || !ready || (e.button !== 0 && e.button !== 1) || gesture.current) return;
    if (e.target.closest('button')) return;
    const at = local(e);
    const spot = toOriginal(at);
    const g = { from: at, last: at, moved: false };
    const handle = e.target.dataset?.handle;
    if (handle === 'split') g.kind = 'split';
    else if (space || e.button === 1) g.kind = 'pan';
    else if (speed) Object.assign(g, { kind: 'speed', speed, start: recipe[speed] ?? RANGES[speed][2] });
    else if (picking && inside(at)) {
      const colour = sample(spot);
      if (picking.kind !== 'mixer') return props.onPick(colour);
      const { hue, chroma } = hueOf(colour);
      if (chroma < 0.015) return props.onError(Error('That spot has almost no colour to adjust.'));
      Object.assign(g, { kind: 'mixer', bands: bandsNear(hue), start: structuredClone(recipe.mixer || {}) });
    } else if (cropping) {
      if (handle) Object.assign(g, { kind: 'crop', handle, start: box(recipe) });
      else Object.assign(g, { kind: 'turn', start: recipe.straighten || 0, angle: Math.atan2(at[1] - top - h / 2, at[0] - left - w / 2) });
      if (g.kind === 'turn') setRotating(true);
    } else if (tool === 'Mask' && mask && !mask.off) {
      if (paints) {
        const erase = brush.erase !== e.altKey;
        const stroke = { size: brush.size / Math.max(1, view ? scale / fit : 1), soft: brush.soft, flow: brush.flow, ...(erase && { erase }), points: [spot] };
        Object.assign(g, { kind: 'brush', stroke, before: mask.strokes || [], gap: Math.max(0.12, stroke.size * 0.07) });
        setMask({ strokes: [...g.before, stroke] }, erase ? 'Erase' : 'Brush', true);
      } else if (['light', 'colour'].includes(mask.type) && inside(at)) {
        const [r, green, b] = sample(spot);
        const lum = 0.2126 * r + 0.7152 * green + 0.0722 * b;
        if (mask.type === 'colour') setMask({ r: r - lum, b: b - lum }, 'Colour range');
        else setMask({ from: limit(lum * 100 - 14), to: limit(lum * 100 + 14) }, 'Brightness range');
        return;
      } else if (['linear', 'radial'].includes(mask.type) && (handle || fresh)) {
        Object.assign(g, { kind: 'shape', handle: handle || 'new', spot, start: mask });
      }
    }
    g.kind ||= 'look';
    g.dot = /^click-/.test(handle) ? +handle.slice(6) : null;
    g.erase = brush.erase !== e.altKey;
    gesture.current = g;
    if (['brush', 'shape'].includes(g.kind)) setPainting(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    if (document.activeElement?.closest('aside')) document.activeElement.blur();
  }

  function move(e) {
    const at = local(e);
    if (paints) setCursor(inside(at) || gesture.current ? at : null);
    const g = gesture.current;
    if (!g) return;
    const dx = at[0] - g.from[0];
    const dy = at[1] - g.from[1];
    if (Math.hypot(dx, dy) > 3) g.moved = true;
    if (g.kind === 'pan' || (g.kind === 'look' && g.moved)) pan(at[0] - g.last[0], at[1] - g.last[1]);
    if (g.kind === 'split') setDivide(limit((at[0] - left) / w, 0, 1));
    if (g.kind === 'speed' && g.speed === speed) nudge(dx / 3, g.start); // Stops when you let go of the key.
    if (g.kind === 'mixer' && g.moved) {
      const mixer = structuredClone(g.start);
      for (const [name, weight] of g.bands) {
        if (weight < 0.15) continue;
        mixer[name] ||= [0, 0, 0];
        mixer[name][picking.index] = Math.round(limit((g.start[name]?.[picking.index] || 0) + ((dx - dy) / 2.5) * weight, -100, 100));
      }
      props.onChange({ mixer }, 'Colour mixer', true);
    }
    if (g.kind === 'crop') {
      const ratio = props.ratio && g.handle !== 'move' ? (props.ratio * shape.frameH) / shape.frameW : 0;
      props.onChange(resize(g.start, g.handle, (100 * dx) / w, (100 * dy) / h, ratio), 'Crop', true);
    }
    if (g.kind === 'turn') {
      const now = Math.atan2(at[1] - top - h / 2, at[0] - left - w / 2);
      const turned = (((now - g.angle) * 180) / Math.PI + 540) % 360 - 180;
      props.onChange({ straighten: Math.round(limit(g.start + turned, -15, 15) * 10) / 10 }, 'Straighten', true);
    }
    if (g.kind === 'brush') {
      const points = [...g.stroke.points];
      const trail = e.getCoalescedEvents?.() || [];
      for (const c of trail.length ? trail : [e]) {
        const [x, y] = toOriginal(local(c));
        const [px, py] = points.at(-1);
        if (Math.hypot((x - px) * ax, (y - py) * ay) >= g.gap) points.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
      }
      if (points.length === g.stroke.points.length) return;
      g.stroke = { ...g.stroke, points };
      setMask({ strokes: [...g.before, g.stroke] }, g.stroke.erase ? 'Erase' : 'Brush', true);
    }
    if (g.kind === 'shape') setMask(reshape(g, toOriginal(at)), 'Shape mask', true);
    g.last = at;
  }

  /** Moves the part of a gradient under the pointer. Positions are percentages of the original. */
  function reshape(g, [x, y]) {
    const m = g.start;
    const [sx, sy] = g.spot;
    if (m.type === 'linear') {
      if (g.handle === 'new') return { x1: sx, y1: sy, x2: x, y2: y };
      if (g.handle === 'start') return { x1: x, y1: y };
      if (g.handle === 'end') return { x2: x, y2: y };
      return { x1: m.x1 + x - sx, y1: m.y1 + y - sy, x2: m.x2 + x - sx, y2: m.y2 + y - sy };
    }
    const reach = ([a, b], cx, cy) => [(a - cx) * ax, (b - cy) * ay];
    if (g.handle === 'new') {
      const [rx, ry] = reach([x, y], sx, sy);
      return { x: sx, y: sy, rx: Math.max(1, Math.abs(rx)), ry: Math.max(1, Math.abs(ry)), angle: 0 };
    }
    if (g.handle === 'move') return { x: m.x + x - sx, y: m.y + y - sy };
    const [dx, dy] = reach([x, y], m.x, m.y);
    const angle = (m.angle * Math.PI) / 180;
    if (g.handle === 'turn') return { angle: Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360) - (((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360 > 180 ? 360 : 0) };
    if (g.handle === 'across') return { rx: Math.max(0.5, Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle))) };
    return { ry: Math.max(0.5, Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle))) };
  }

  /** A click with the Mask tool selects what is there, adds to an object mask or takes away from it. */
  function select(g) {
    const [x, y] = toOriginal(g.from).map((n) => Math.round(limit(n) * 100) / 100);
    if (!mask) return props.onSelect?.([x, y, 1]);
    if (mask.type !== 'object' || mask.off) return;
    const { points } = mask;
    if (g.dot !== null) return props.onDot(g.dot);
    const keep = g.erase && points.length ? 0 : 1;
    const reach = keep && brush.reach !== undefined ? [brush.reach] : []; // Once you ask for parts, you get parts.
    setMask({ points: [...points, [x, y, keep, ...reach]] }, keep ? 'Select' : 'Take away');
  }

  function up(e) {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    setPainting(false);
    setRotating(false);
    if (g.kind === 'look' && !g.moved && e.type === 'pointerup' && inside(g.from) && tool !== 'Mask') zoomTo(view ? 0 : closer, ...g.from);
    if (g.kind === 'look' && !g.moved && e.type === 'pointerup' && inside(g.from) && tool === 'Mask') select(g);
    if (g.kind === 'shape' && g.moved) props.onShaped();
    props.onEnd();
  }

  // --- What sits over the picture --------------------------------------------------------------

  const [cx, cy, cw, ch] = box(recipe);
  const placed = { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px' };
  const showShape = tool === 'Mask' && mask && !mask.off && !before;
  const dot = (handle, [x, y], title) => html`<circle data-handle=${handle} cx=${x} cy=${y} r="6.5"><title>${title}</title></circle>`;
  function outline() {
    if (mask.type === 'linear') {
      const a = toScreen(mask.x1, mask.y1);
      const b = toScreen(mask.x2, mask.y2);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (-(b[1] - a[1]) / length) * 4000;
      const ny = ((b[0] - a[0]) / length) * 4000;
      const line = ([x, y], name) => html`<line class=${name} x1=${x - nx} y1=${y - ny} x2=${x + nx} y2=${y + ny} />`;
      return html`${line(a, 'strong')}${line(m, 'faint')}${line(b, '')}
        <line class="faint" x1=${a[0]} y1=${a[1]} x2=${b[0]} y2=${b[1]} />
        ${dot('start', a, 'Full effect starts here')}${dot('move', m, 'Move')}${dot('end', b, 'Effect fades out here')}`;
    }
    const angle = (mask.angle * Math.PI) / 180;
    const on = (t, k = 1) => {
      const px = Math.cos(t) * mask.rx * k;
      const py = Math.sin(t) * mask.ry * k;
      return toScreen(mask.x + (px * Math.cos(angle) - py * Math.sin(angle)) / ax, mask.y + (px * Math.sin(angle) + py * Math.cos(angle)) / ay);
    };
    const ring = (k) => Array.from({ length: 65 }, (_, i) => on((i / 32) * Math.PI, k).map((n) => n.toFixed(1)).join(',')).join(' ');
    const crown = on(-Math.PI / 2);
    const middle = toScreen(mask.x, mask.y);
    const away = Math.hypot(crown[0] - middle[0], crown[1] - middle[1]) || 1;
    const knob = [crown[0] + ((crown[0] - middle[0]) / away) * 24, crown[1] + ((crown[1] - middle[1]) / away) * 24];
    return html`<polygon points=${ring(1)} /><polygon class="faint" points=${ring(1 - mask.feather / 100)} />
      <line x1=${crown[0]} y1=${crown[1]} x2=${knob[0]} y2=${knob[1]} />
      ${dot('across', on(0), 'Width')}${dot('across', on(Math.PI), 'Width')}${dot('tall', crown, 'Height')}${dot('tall', on(Math.PI / 2), 'Height')}
      ${dot('turn', knob, 'Rotate')}${dot('move', middle, 'Move')}`;
  }
  const mode = space ? 'pan' : speed ? 'speed' : picking ? 'pick' : cropping ? 'turn' : tool === 'Mask' && mask ? (paints ? 'paint' : fresh || ['light', 'colour', 'object'].includes(mask.type) ? 'pick' : view ? 'pan' : 'plain') : tool === 'Mask' && props.onSelect ? 'pick' : view ? 'zoomed' : 'look';
  const radius = (brush.size / Math.max(1, view ? scale / fit : 1) / 100) * long * scale;
  const [min, max, start] = speed ? RANGES[speed] : [];
  const value = speed ? recipe[speed] ?? start : 0;

  return html`<section
    class="stage"
    data-mode=${mode}
    ref=${mat}
    onPointerDown=${down}
    onPointerMove=${move}
    onPointerUp=${up}
    onPointerCancel=${up}
    onPointerLeave=${() => setCursor(null)}
  >
    ${!ready && html`<img class="stage-wait" src=${fallback && props.preview ? props.preview : photo.full} alt=${photo.name} />`}
    <canvas ref=${canvas} role="img" aria-label=${photo.name} hidden=${!ready} />
    ${ready && cropping && html`<div class=${'crop-frame' + (rotating ? ' rotating' : '')} style=${placed}>
      <div class="crop-shade"><i style=${{ left: cx + '%', top: cy + '%', width: cw + '%', height: ch + '%' }} /></div>
      <div class="crop-box" data-handle="move" style=${{ left: cx + '%', top: cy + '%', width: cw + '%', height: ch + '%' }}>
        ${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => html`<i data-handle=${k} class=${'grip ' + k} />`)}
      </div>
    </div>`}
    ${ready && showShape && ['linear', 'radial'].includes(mask.type) && html`<svg class="mask-lines">${outline()}</svg>`}
    ${ready && showShape && mask.type === 'object' && !paints && html`<svg class="mask-lines clicks">${mask.points.map(([x, y, keep], i) => {
      const [px, py] = toScreen(x, y);
      return html`<circle key=${i} data-handle=${'click-' + i} data-keep=${Boolean(keep)} data-active=${i === props.dot} cx=${px} cy=${py} r=${i === props.dot ? 7 : 5.5}><title>${i === props.dot ? (keep ? 'Added here' : 'Taken away here') : 'Change or remove this click'}</title></circle>`;
    })}</svg>`}
    ${ready && cursor && mode === 'paint' && html`<i class="brush-cursor" style=${{ left: cursor[0] + 'px', top: cursor[1] + 'px', width: radius + 'px', height: radius + 'px', '--soft': 100 - brush.soft + '%' }} data-erase=${brush.erase} />`}
    ${ready && split && !before && !cropping && html`<div class="split-line" data-handle="split" style=${{ left: left + w * divide + 'px', top: Math.max(0, top) + 'px', height: Math.min(area[1], h) + 'px' }}><span>Before</span><b data-handle="split" /><span>After</span></div>`}
    ${before && html`<span class="stage-note">Before</span>`}
    ${speed && html`<div class="speed-hud"><span>${props.names[speed] || speed}</span><i><b style=${{ left: ((value - min) / (max - min)) * 100 + '%' }} /></i><output>${speed === 'exposure' ? (value > 0 ? '+' : '') + value.toFixed(2) : value}</output></div>`}
    ${ready && !cropping && html`<div class="zoom-tools">
      <button type="button" aria-label="Zoom out" disabled=${!view} onClick=${() => props.control.current.step(-1)}>−</button>
      <button type="button" class="zoom-value" title="Zoom in or fit (Z)" onClick=${() => props.control.current.toggle()}>${view ? Math.round(view.scale * 100) + '%' : 'Fit'}</button>
      <button type="button" aria-label="Zoom in" onClick=${() => props.control.current.step(1)}>+</button>
    </div>`}
  </section>`;
}

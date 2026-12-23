/** The photo workspace: Edit, Compare and Survey. */
import { html } from './lib.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Curation } from './inspector.js';
import { NeedsDownload, needed } from './downloads.js';
import { labels, frames } from './library-tools.js';
import { Frame, request, useImage } from './compare.js';
import { Stage } from './stage.js';
import { Curve, Grading, Histogram, Masks, Mixer, NAMES, Section, Slider, glyph, newMask } from './photo-controls.js';
import { FRAMING, RANGES, autoTone, cropTo, dyeFor, fade, isSettled, look, mirror, neutralise, objectKey, quarterTurn, recipe as clean, roughKey, same, shapeOf, sizeOf, wear } from './develop.js';
import { Renderer, unpack } from './renderer.js';
import { paintAhead } from './finish.js';
import { LOOKS } from './looks.js';

export { request };

const TOOLS = ['Edit', 'Crop', 'Mask', 'Presets', 'History', 'Export'];
const RATIOS = [['Free', 0], ['Original', -1], ['1:1', 1], ['4:5', 4 / 5], ['3:2', 3 / 2], ['16:9', 16 / 9]];
/** Hold one of these and drag anywhere on the photo, scroll, or press the arrow keys. */
const SPEED = { q: 'exposure', w: 'contrast', a: 'highlights', s: 'shadows', e: 'temperature', d: 'vibrance' };
const HELP = [
  ['Hold Q W A S E D', 'and drag on the photo, scroll or press ← →: exposure, contrast, highlights, shadows, temperature, vibrance'],
  ['\\', 'Before. Hold for a glance, tap to stay'], ['Y', 'Before and after side by side'],
  ['Z or click', 'Zoom in and back. Pinch or ⌘-scroll for more'], ['Space', 'Hold to move around while painting'],
  ['⇧ A', 'Auto light'], ['V', 'Black and white'], ['R', 'Crop'], ['M', 'Masks. Click anything to select it, ⌥-click to take away'], ['O', 'Mask overlay'], ['B', 'Touch up an object mask by hand'], ['[ ]', 'Brush size'], ['⌫', 'Remove the click shown, or the mask'],
  ['⌘ Z, ⇧ ⌘ Z', 'Undo, redo'], ['⌘ C, ⌘ V', 'Copy the look, paste it on this photo or every checked one'],
  ['← →', 'Previous or next photo'], ['P X U, 0–5', 'Pick, reject, clear, rate'], ['J', 'Show clipping'], ['F', 'Just the photo'], ['Esc', 'Step back, then return to the library'],
];
const LIGHT = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'];
const DETAIL = ['texture', 'clarity', 'dehaze', 'sharpen', 'noise'];
const without = (names) => Object.fromEntries(names.map((name) => [name, undefined]));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stored(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem('lusil-studio:' + name)) ?? fallback;
  } catch {
    return fallback;
  }
}
function store(name, value) {
  try {
    localStorage.setItem('lusil-studio:' + name, JSON.stringify(value));
  } catch {}
}

/** Live thumbnails: every look, drawn on this photo. */
function Looks({ media, recipe, looks, trial, choose, remove }) {
  const nodes = useRef([]);
  const engine = useRef();
  const [small, shrink] = useState(null);
  useEffect(() => () => engine.current?.dispose(), []);
  useEffect(() => {
    if (!media) return;
    let stale = false;
    const { bitmap } = media;
    const scale = Math.min(1, 420 / Math.max(bitmap.width, bitmap.height));
    createImageBitmap(bitmap, { resizeWidth: Math.max(1, Math.round(bitmap.width * scale)), resizeHeight: Math.max(1, Math.round(bitmap.height * scale)), resizeQuality: 'medium' })
      .then((b) => !stale && shrink({ bitmap: b, analysis: media.analysis }));
    return () => (stale = true);
  }, [media?.key]);
  const own = Object.fromEntries(Object.entries(recipe).filter(([k]) => FRAMING.includes(k)));
  const framed = JSON.stringify(own);
  useEffect(() => {
    if (!small) return;
    try {
      engine.current ||= new Renderer(document.createElement('canvas'));
    } catch {
      return;
    }
    const r = engine.current;
    r.open(small.bitmap, small.analysis);
    const [w, h] = sizeOf(shapeOf(own, small.analysis.width, small.analysis.height), small.analysis.width, small.analysis.height);
    const scale = Math.max(320 / w, 214 / h);
    looks.forEach((item, i) => {
      const node = nodes.current[i];
      if (!node) return;
      // Fill the tile from the middle of the photo.
      r.canvas.width = node.width = 320;
      r.canvas.height = node.height = 214;
      r.draw(wear(own, look(item.recipe)), { place: [(320 - w * scale) / 2, (214 - h * scale) / 2, w * scale, h * scale] });
      node.getContext('2d').drawImage(r.canvas, 0, 0);
    });
  }, [small, framed, looks]);
  return html`<div class="look-grid">
    ${looks.map((item, i) => html`<div class="look" key=${item.name + i}>
      <button type="button" onMouseEnter=${() => trial(item)} onMouseLeave=${() => trial(null)} onFocus=${() => trial(item)} onBlur=${() => trial(null)} onClick=${() => { trial(null); choose(item); }}>
        <canvas ref=${(node) => (nodes.current[i] = node)} aria-hidden="true" /><span>${item.name}</span>
      </button>
      ${item.own && html`<button type="button" class="tool-button" aria-label=${'Delete preset ' + item.name} title="Delete preset" onClick=${() => remove(item)}>${glyph('Remove')}</button>`}
    </div>`)}
  </div>`;
}

const select = (label, value, options, change) =>
  html`<label>${label}<select value=${value || ''} onChange=${(e) => change(e.target.value)}>
    <option value="">—</option>${options.map((v) => html`<option value=${v}>${v}</option>`)}
  </select></label>`;
const upload = (label, accept, handle) =>
  html`<label class="wr-file">${label}<input type="file" accept=${accept} onChange=${(e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) handle(f);
  }} /></label>`;

export function Workspace({ photos, selected, actions, assets, onClose, initialMode, initialTool, activeKey, data, persist }) {
  const dialog = useRef();
  const film = useRef();
  const controls = useRef();
  const zoom = useRef({});
  const reading = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [key, focus] = useState(activeKey || (selected[0] || photos[0])?.key);
  const [keys, check] = useState(selected.length > 1 ? selected.map((p) => p.key) : []);
  const [tool, setTool] = useState({ Adjust: 'Edit', Versions: 'History' }[initialTool] || initialTool || 'Edit');
  const [info, setInfo] = useState(null);
  const [edit, setEdit] = useState(null);
  const [media, setMedia] = useState(null);
  const [edits, setEdits] = useState({});
  const [message, notify] = useState('');
  const [busy, lock] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState('');
  const [rev, refresh] = useState(0);
  const [pan, panTo] = useState(null);
  const [clipping, setClipping] = useState(false);
  const [peek, setPeek] = useState(false);
  const [before, setBefore] = useState(false);
  const [split, setSplit] = useState(false);
  const [bare, setBare] = useState(false);
  const [help, setHelp] = useState(false);
  const [trial, setTrial] = useState(null);
  const [worn, setWorn] = useState(null);
  const [naming, setNaming] = useState(null);
  const [clipboard, copy] = useState(null);
  const [maskId, pickMask] = useState(null);
  const [fresh, setFresh] = useState(false);
  const [overlay, setOverlay] = useState(null); // null: until the mask has an effect
  const [brush, tweakBrush] = useState({ size: 10, soft: 60, flow: 100, erase: false });
  const [touch, tweakTouch] = useState({ on: false, size: 3, soft: 30, flow: 100, erase: false }); // a finer brush, for what a click selected
  const [picked, pickDot] = useState(null); // which click of an object mask to change: null is the newest
  const [picking, setPicking] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [speed, setSpeed] = useState(null);
  const [ratio, setRatio] = useState(['Free', 0]);
  const [folds, setFolds] = useState(() => stored('editSections', { light: true, colour: true }));
  const [profile, setProfile] = useState('web');
  const [basic, setBasic] = useState(false);
  const [suggestion, suggest] = useState(null);

  const develop = mode === 'Edit';
  const photo = photos.find((p) => p.key === key);
  const { recipe, source } = edit?.key === key ? edit.steps[edit.index] : { recipe: {}, source: '' };
  const ready = edit?.key === key && info?.key === key;
  const live = ready ? info.versions.find((v) => v.id === info.active) : null;
  const home = info?.base || ''; // the file an untouched photo opens from: its RAW, if it came as one
  const dirty = ready && !(same(recipe, live?.recipe || {}) && source === ((live ? live.source : home) || ''));
  const colours = data.labels || {};
  const chosen = photos.filter((p) => keys.includes(p.key));
  const scene = frames(photos, keys, photo, mode);
  const needsModel = needed(assets, 'portrait');
  const needsObjects = needed(assets, 'objects');
  const masks = recipe.masks || [];
  const mask = masks.find((m) => m.id === maskId);
  const dots = mask?.points?.length || 0;
  const dot = picked ?? dots - 1;
  useLayoutEffect(() => pickDot(null), [maskId, dots, key]);
  useLayoutEffect(() => tweakTouch((now) => ({ ...now, on: false, erase: false })), [maskId, key]);
  const touching = mask?.type === 'object' && touch.on;
  const tip = touching ? { ...brush, ...touch } : brush;
  const setBrush = (patch) => (touching ? tweakTouch({ ...touch, ...patch }) : tweakBrush({ ...brush, ...patch }));
  const tinted = Boolean(mask) && (overlay ?? !(mask.dye || Object.keys(mask.adjust).length));
  const looks = useMemo(() => [...LOOKS, ...(data.presets || []).map((p) => ({ ...p, own: true }))], [data.presets]);
  const drafts = photos.filter((p) => (p.key === key && ready ? dirty : edits[p.key] === 'draft'));
  const fail = (e) => notify(e?.message || String(e));

  useEffect(() => {
    if (!message || busy) return;
    const timer = setTimeout(() => notify(''), 6000);
    return () => clearTimeout(timer);
  }, [message, busy]);

  /** How a photo opens: your saved edit, else what the gallery shows, else untouched. */
  const opening = (state) => state.draft || state.versions.find((v) => v.id === state.active) || { source: state.base };
  // --- Opening photos --------------------------------------------------------------------------

  const sessions = useRef(new Map());
  const cache = useRef(new Map());
  const heading = useRef({ at: 0 });
  /** Pixels and maps for the live preview. The last few photos stay ready. */
  function load(photoKey, from) {
    const id = photoKey + '|' + from;
    const kept = cache.current;
    let result = kept.get(id);
    kept.delete(id);
    result ||= (async () => {
      const where = { key: photoKey, source: from };
      const decode = (blob) => createImageBitmap(blob, { colorSpaceConversion: 'none' });
      // 16-bit pixels, for photos that have them.
      const deep = async (full) => {
        const reply = await request('base', { ...where, deep: true, full });
        return reply instanceof Blob ? unpack(await reply.arrayBuffer()) : null;
      };
      const [bitmap, analysis, pixels] = await Promise.all([
        request('base', where).then(decode),
        request('analysis', where).then((blob) => blob.arrayBuffer()).then(unpack),
        deep(false),
      ]);
      return { key: id, bitmap, analysis, pixels, objects: new Map(), full: () => (pixels ? deep(true) : request('base', { ...where, full: true }).then(decode)) };
    })();
    result.catch(() => kept.delete(id));
    kept.set(id, result);
    if (kept.size > 6) kept.delete(kept.keys().next().value);
    return result;
  }
  useEffect(() => {
    dialog.current.showModal();
    request('edits', { keys: photos.map((p) => p.key) }).then(setEdits).catch(() => {});
  }, []);
  useEffect(() => {
    let stale = false;
    setInfo(null);
    gesture.current = null;
    if (key)
      request('info', { key })
        .then((next) => {
          if (stale) return;
          const begin = opening(next);
          setInfo({ ...next, key });
          setEdit(sessions.current.get(key) || { key, index: 0, steps: [{ recipe: begin.recipe || {}, source: begin.source || '', label: 'Opened' }] });
        })
        .catch(fail);
    film.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return () => (stale = true);
  }, [key, rev]);
  useEffect(() => {
    setTrial(null);
    setWorn(null);
    pickMask(null);
    setPicking(null);
    setBefore(false);
    setRatio(['Free', 0]);
    notify('');
  }, [key]);
  useEffect(() => {
    setTrial(null);
    setPicking(null);
    if (controls.current) controls.current.scrollTop = 0;
    if (tool !== 'Mask') pickMask(null);
  }, [tool, mode]);
  useEffect(() => {
    if (!develop || !ready || basic) return;
    let stale = false;
    let early;
    if (info.cold && source === home) {
      // Its JPEG looks the same, so start from that.
      notify('Developing the RAW file…');
      early = load(key, '').then((m) => !stale && early && setMedia({ ...m, key: key + '|' + source })).catch(() => {});
    }
    load(key, source).then((m) => {
      if (stale) return;
      if (early) notify('');
      early = null;
      setMedia(m);
      // Have the next photos waiting before you ask for them, the way you are heading first.
      const at = photos.indexOf(photo);
      const way = at < heading.current.at ? -1 : 1;
      heading.current = { at };
      (async () => {
        for (const p of [photos[at + way], photos[at - way], photos[at + 2 * way]]) {
          if (stale) return;
          // A RAW that needs developing again is slow, so only the very next one is worth starting.
          if (p) await request('info', { key: p.key }).then((state) => (state.cold && p !== photos[at + way] ? null : load(p.key, opening(state).source || ''))).catch(() => {});
        }
      })();
    }).catch(fail);
    return () => (stale = true);
  }, [develop, ready, key, source, basic]);
  const shown = media?.key === key + '|' + source ? media : null;
  const wantsPeople = shown && !shown.subject && !needsModel && masks.some((m) => ['subject', 'background'].includes(m.type));
  useEffect(() => {
    if (!wantsPeople) return;
    let stale = false;
    notify('Finding people…');
    request('subject', { key, source })
      .then((blob) => blob.arrayBuffer())
      .then((map) => {
        if (stale) return;
        shown.subject = new Uint8Array(map);
        setMedia({ ...shown });
        notify('');
      })
      .catch((e) => !stale && fail(e));
    return () => (stale = true);
  }, [wantsPeople, shown?.key]);
  // What object masks select. Answers are kept with the photo, so undo and redo are instant.
  const unknown = shown ? masks.filter((m) => m.type === 'object' && m.points.length && !shown.objects.has(objectKey(m))) : [];
  const asked = JSON.stringify(unknown.map(objectKey));
  useEffect(() => {
    if (!unknown.length) return;
    let stale = false;
    setSelecting(true);
    const slow = setTimeout(() => notify('Selecting…'), 400);
    const { objects, key: shownKey } = shown;
    Promise.all(unknown.map(async (m) => {
      // A rough outline comes first, so a click is answered at once. Its edges sharpen a moment later.
      let over = false;
      request('object', { key, source, points: m.points, quick: true }).then((r) => r.arrayBuffer()).then((rough) => {
        if (stale || over) return;
        objects.set(roughKey(m), unpack(rough).map);
        setMedia((now) => (now?.key === shownKey ? { ...now } : now));
      }).catch(() => {}); // The real one says what is wrong.
      const { points, map } = await request('object', { key, source, points: m.points }).then((r) => r.arrayBuffer()).then(unpack).finally(() => {
        over = true;
        objects.delete(roughKey(m));
      });
      objects.set(objectKey(m), map);
      objects.set(objectKey({ points }), map);
      return [objectKey(m), points];
    }))
      .then((found) => {
        // Write down how much each click took, in every step that has these clicks.
        const settled = new Map(found);
        const open = (m) => m.type === 'object' && !isSettled(m) && settled.has(objectKey(m));
        setEdit((state) => (state.key !== key ? state : {
          ...state,
          steps: state.steps.map((step) => (step.recipe.masks?.some(open)
            ? { ...step, recipe: { ...step.recipe, masks: step.recipe.masks.map((m) => (open(m) ? { ...m, points: settled.get(objectKey(m)) } : m)) } }
            : step)),
        }));
        setMedia((now) => (now?.key === shownKey ? { ...now } : now));
      })
      .catch((e) => {
        if (stale) return;
        setMedia((now) => (now?.key === shownKey ? { ...now } : now)); // Without the rough outline.
        fail(e);
      })
      .finally(() => {
        clearTimeout(slow);
        if (stale) return;
        setSelecting(false);
        notify((now) => (now === 'Selecting…' ? '' : now));
      });
    return () => {
      stale = true;
      clearTimeout(slow);
      setSelecting(false);
      notify((now) => (now === 'Selecting…' ? '' : now));
    };
  }, [asked, shown?.key, !needsObjects]);
  // Studying a photo takes a moment, so start when the Mask tool opens.
  const studies = develop && tool === 'Mask' && shown && !needsObjects ? shown.key : null;
  useEffect(() => {
    if (!studies) return;
    const timer = setTimeout(() => request('look', { key, source }).catch(() => {}), 120);
    return () => clearTimeout(timer);
  }, [studies]);
  const fallback = useImage(develop && basic && ready ? 'preview' : null, { key, source, recipe: before ? {} : trial || recipe }, fail);

  // --- Changing and saving ---------------------------------------------------------------------

  const gesture = useRef(null);
  const press = useRef({ id: 0, down: false });
  /** Adds a step. Everything from one drag, or a quick run of key presses, is a single undo. */
  function change(patch, label = 'Edit') {
    if (busy || !ready) return;
    const now = Date.now();
    setEdit((state) => {
      const step = state.steps[state.index];
      const next = { ...step.recipe, ...patch };
      for (const name of Object.keys(next)) if (next[name] === undefined) delete next[name];
      if (Object.keys(patch).every((name) => next[name] === step.recipe[name])) return state;
      const g = gesture.current;
      const together = g && g.label === label && g.index === state.index && g.press === press.current.id && (press.current.down || now - g.time < 700);
      const steps = [...state.steps.slice(together ? 0 : Math.max(0, state.index - 198), state.index + (together ? 0 : 1)), { recipe: next, source: step.source, label: NAMES[label] || label }];
      gesture.current = { label, index: steps.length - 1, press: press.current.id, time: now };
      return { ...state, steps, index: steps.length - 1 };
    });
    setBefore(false);
  }
  const replace = (next, label, from = source) => {
    gesture.current = null;
    setEdit((state) => {
      const steps = [...state.steps.slice(Math.max(0, state.index - 198), state.index + 1), { recipe: next, source: from, label }];
      return { ...state, steps, index: steps.length - 1 };
    });
  };
  const jump = (index) => {
    if (!edit || index < 0 || index >= edit.steps.length) return;
    gesture.current = null;
    setEdit({ ...edit, index });
  };
  const end = () => {};
  useEffect(() => {
    const down = () => (press.current = { id: press.current.id + 1, down: true });
    const up = () => (press.current.down = false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, []);

  // Edits save themselves beside the original. The gallery changes only when you apply.
  const queue = useRef({ pending: new Map(), sending: null, running: null, timer: null });
  function flush() {
    const q = queue.current;
    clearTimeout(q.timer);
    if (q.running || !q.pending.size) return q.running;
    q.running = (async () => {
      try {
        while (q.pending.size) {
          const [photoKey, body] = q.pending.entries().next().value;
          q.pending.delete(photoKey);
          q.sending = [photoKey, body];
          for (let tries = 0; ; tries++) {
            try {
              await request('draft', { key: photoKey, ...body });
              break;
            } catch (e) {
              if (tries < 6 && !q.pending.has(photoKey)) {
                await wait(300 * (tries + 1));
                continue;
              }
              if (!q.pending.has(photoKey)) q.pending.set(photoKey, body);
              throw Error('Could not save your edit: ' + e.message);
            }
          }
        }
        setUnsaved('');
      } catch (e) {
        setUnsaved(e.message);
        throw e;
      } finally {
        q.running = q.sending = null;
        setSaving(false);
      }
    })();
    return q.running;
  }
  const lastSaved = useRef(new Map());
  // Queued before the screen repaints, which can take a while on a busy computer: the page may close first.
  useLayoutEffect(() => {
    if (!ready) return;
    sessions.current.set(key, edit);
    const text = JSON.stringify([clean(recipe), source]);
    setEdits((all) => {
      const status = dirty ? 'draft' : info.active ? 'edited' : undefined;
      return all[key] === status ? all : { ...all, [key]: status };
    });
    if (!lastSaved.current.has(key)) return void lastSaved.current.set(key, text);
    if (lastSaved.current.get(key) === text) return;
    lastSaved.current.set(key, text);
    const q = queue.current;
    q.pending.set(key, { recipe: dirty ? clean(recipe) : null, source });
    clearTimeout(q.timer);
    q.timer = setTimeout(() => flush()?.catch(() => {}), 450);
    setSaving(true);
  }, [edit, ready, dirty]);
  useEffect(() => {
    const leave = () => {
      // The browser cancels a save that is still on its way, so that one is sent again too.
      const { sending, pending } = queue.current;
      for (const [photoKey, body] of new Map([...(sending ? [sending] : []), ...pending]))
        fetch('/api/develop', { method: 'POST', keepalive: true, headers: { 'X-Gallery-Admin': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'draft', key: photoKey, ...body }) });
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);
  async function close() {
    try {
      await flush();
    } catch (e) {
      if (!confirm(e.message + '\nClose and lose it?')) return;
    }
    onClose(key, keys);
  }

  async function run(fn) {
    if (busy) return;
    lock(true);
    notify('');
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      lock(false);
    }
  }
  /** Renders finished edits into the gallery, one photo at a time. */
  async function apply(list) {
    await flush();
    let done = 0;
    for (const p of list) {
      if (list.length > 1) notify(`Applying ${done + 1} of ${list.length}…`);
      const state = await request('info', { key: p.key });
      if (!state.canApply) throw Error(`${p.name} has no local original, so it can only be exported.`);
      const next = p.key === key ? { recipe: clean(recipe), source } : state.draft;
      if (!next) continue;
      const untouched = !Object.keys(next.recipe).some((k) => k !== 'v') && (next.source || '') === (state.base || '');
      const finished = { key: p.key, recipe: next.recipe, source: next.source || undefined };
      if (!untouched) await paintAhead({ ...finished, use: 'gallery' });
      await request('apply', { ...finished, reset: untouched });
      setEdits((all) => ({ ...all, [p.key]: untouched ? undefined : 'edited' }));
      done++;
    }
    refresh((n) => n + 1);
    notify(done === 1 ? 'Your gallery now shows this version' : `Applied to ${done} photos`);
  }
  /** Puts a look on this photo, or on every checked photo. Framing and masks stay their own. */
  async function paste(values, label) {
    const others = chosen.filter((p) => p.key !== key);
    if (!others.length || keys.includes(key)) replace(wear(recipe, values), label);
    if (!others.length) return;
    await run(async () => {
      await flush();
      for (const p of others) {
        const state = await request('info', { key: p.key });
        const now = opening(state);
        await request('draft', { key: p.key, recipe: clean(wear(now.recipe || {}, values)), source: now.source });
        sessions.current.delete(p.key);
        lastSaved.current.delete(p.key);
        setEdits((all) => ({ ...all, [p.key]: 'draft' }));
      }
      notify(`Pasted on ${chosen.length} photos. Apply when you're happy.`);
    });
  }

  /** What Compare shows of an edit you haven't applied: as it is here, which may not be saved yet, or as Studio saved it. */
  function unapplied(p) {
    if (edits[p.key] !== 'draft') return null;
    const open = sessions.current.get(p.key);
    if (!open) return { saved: true };
    const step = open.steps[open.index];
    return { recipe: clean(step.recipe), source: step.source };
  }
  const auto = () => shown && change(autoTone(shown.analysis.stats), 'Auto light');
  const reset = () => {
    replace({}, 'Reset');
    pickMask(null);
    setRatio(['Free', 0]);
  };
  const updateMask = (id, patch, label = 'Mask', more) => {
    if (patch.strokes?.reduce((n, s) => n + s.points.length, 0) > 25000) return notify('This mask has as many brush strokes as it can hold. Add another mask.');
    change({ masks: masks.map((m) => (m.id === id ? { ...m, ...patch } : m)) }, label, more);
  };
  // A new colour comes out as light as the one chosen, which depends on what is under the mask. If nothing is yet,
  // because its outline is on the way or the brush hasn't been used, that is settled as soon as there is.
  const unmatched = useRef(new Map());
  const recolour = (id, rgb, more) => {
    const light = zoom.current.lightUnder?.(id);
    const dye = dyeFor(rgb, light);
    if (light != null) unmatched.current.delete(id);
    else unmatched.current.set(id, { rgb, dye: String(dye) });
    // The new colour takes the place of any change of hue.
    const { hue, ...adjust } = masks.find((m) => m.id === id).adjust;
    updateMask(id, { dye, adjust }, 'Change colour', more);
  };
  useEffect(() => {
    if (!unmatched.current.size) return;
    const timer = setInterval(() => {
      if (press.current.down) return;
      for (const [id, { rgb, dye }] of unmatched.current) {
        const chosen = masks.find((m) => m.id === id);
        if (String(chosen?.dye) !== dye) unmatched.current.delete(id);
        const light = chosen && zoom.current.lightUnder?.(id);
        if (light == null || !unmatched.current.delete(id)) continue;
        // Part of the step before, so one undo takes back both.
        const matched = { ...chosen, dye: dyeFor(rgb, light) };
        setEdit((state) => {
          const step = state.steps[state.index];
          if (step.recipe !== recipe) return state;
          return { ...state, steps: state.steps.with(state.index, { ...step, recipe: { ...recipe, masks: masks.map((m) => (m === chosen ? matched : m)) } }) };
        });
        return;
      }
    }, 150);
    return () => clearInterval(timer);
  }, [recipe]);
  function addMask(type, more) {
    if (masks.length >= 8) return notify('A photo can have up to 8 masks.');
    const next = { ...newMask(type, masks), ...more };
    if (type === 'object') tweakBrush({ ...brush, erase: false, reach: undefined });
    change({ masks: [...masks, next] }, next.name);
    pickMask(next.id);
    setOverlay(null);
    setFresh(['linear', 'radial'].includes(type));
  }
  function removeDot(i) {
    const rest = mask.points.toSpliced(i, 1);
    // Once nothing is added, there is nothing to take away from either.
    updateMask(maskId, { points: rest.some((p) => p[2]) ? rest : [] }, 'Remove click');
  }
  function removeMask(id) {
    const rest = masks.filter((m) => m.id !== id);
    change({ masks: rest.length ? rest : undefined }, 'Delete mask');
    if (maskId === id) pickMask(null);
  }
  const chooseLook = (item) => {
    const values = look(clean(item.recipe));
    setWorn({ name: item.name, values, amount: 100 });
    replace(wear(recipe, values), item.name);
  };
  function crop([name, value]) {
    setRatio([name, value]);
    if (value) change(cropTo(recipe, value < 0 ? ((recipe.turn || 0) % 180 ? info.height / info.width : info.width / info.height) : value, info.width, info.height), 'Crop');
  }
  const keepRatio = ratio[1] < 0 ? ((recipe.turn || 0) % 180 ? info?.height / info?.width : info?.width / info?.height) : ratio[1];
  function level() {
    const degrees = shown?.analysis.stats.level;
    if (!degrees) return notify('No clear horizon to level. Drag outside the crop to turn it yourself.');
    change({ straighten: Math.max(-15, Math.min(15, degrees)) }, 'Level');
  }

  // --- Library work ----------------------------------------------------------------------------

  const colour = (value) => persist({ labels: { ...colours, [key]: value } });
  async function rank() {
    const scores = [];
    for (const p of scene) scores.push(await request('quality', { key: p.key }));
    const score = (s) => s.detail * (1 - s.clipped) ** 2;
    scores.sort((a, b) => score(b) - score(a));
    suggest(scores[0]);
    focus(scores[0].key);
  }
  async function add(file) {
    const result = await request(null, { key }, file);
    setInfo({ ...(await request('info', { key })), key });
    replace(recipe, file.name, result.id);
  }
  async function metadata(file) {
    if (file.size > 5e6) throw Error('Sidecar is too large');
    const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (xml.querySelector('parsererror')) throw Error('Invalid XMP');
    const field = (name) => xml.getElementsByTagNameNS('*', name)[0];
    const value = (name) =>
      field(name)?.textContent ||
      Array.from(xml.getElementsByTagNameNS('*', 'Description')).map((el) => el.getAttribute('xmp:' + name)).find(Boolean);
    const tags = Array.from(field('subject')?.getElementsByTagNameNS('*', 'li') || [], (el) => el.textContent.trim()).filter(Boolean);
    const rating = value('Rating');
    const label = value('Label');
    if (!confirm(`${photo.name}\n${tags.join(', ')}\n${rating || '—'} stars · ${label || '—'}\nImport this metadata?`)) return;
    if (tags.length) await actions.edit([key], { type: 'addTags', tags }, 'Added keywords');
    if (/^[0-5]$/.test(rating)) await actions.rating([key], +rating, 'Rated');
    if (labels.includes(label)) await persist({ labels: { ...colours, [key]: label } });
  }

  // --- Keyboard --------------------------------------------------------------------------------

  const next = (n) => {
    if (photos.length) focus(photos[(photos.indexOf(photo) + n + photos.length) % photos.length].key);
  };
  function escape() {
    if (help) return setHelp(false);
    if (naming !== null) return setNaming(null);
    if (picking) return setPicking(null);
    if (bare) return setBare(false);
    if (touching && tool === 'Mask') return tweakTouch({ ...touch, on: false });
    if (mask) return pickMask(null);
    if (develop && tool !== 'Edit') return setTool('Edit');
    if (!busy) close();
  }
  const glance = useRef(0);
  function keydown(e) {
    const { tagName, type } = e.target;
    if (busy || (tagName === 'INPUT' && !['range', 'checkbox'].includes(type)) || /SELECT|TEXTAREA/.test(tagName)) return;
    const k = e.key.toLowerCase();
    const arrow = { arrowleft: -1, arrowright: 1, arrowup: 1, arrowdown: -1 }[k];
    const command = e.metaKey || e.ctrlKey;
    if (command) {
      if (!develop) return;
      if (k === 'z') jump(edit.index + (e.shiftKey ? 1 : -1));
      else if (k === 'y') jump(edit.index + 1);
      else if (k === 'c' && !e.shiftKey && !String(getSelection())) {
        copy(look(clean(recipe)));
        notify('Copied this look');
      } else if (k === 'v' && !e.shiftKey && clipboard) paste(clipboard, 'Paste');
      else return;
      return e.preventDefault();
    }
    if (e.altKey) return;
    if (develop && speed && arrow) {
      const [min, max, start, step] = RANGES[speed];
      const value = Math.min(max, Math.max(min, (recipe[speed] ?? start) + arrow * Math.max(step, (max - min) / 100) * (e.shiftKey ? 5 : 1)));
      change({ [speed]: value }, speed);
    } else if (type === 'range' && arrow) return;
    else if (k === 'arrowleft' || k === 'arrowright') next(arrow);
    else if (k === 'j') setClipping(!clipping);
    else if (k === '?') setHelp(!help);
    else if (photo && ['p', 'x', 'u'].includes(k)) actions.flag([key], { p: 'pick', x: 'reject', u: null }[k], 'Flag changed');
    else if (photo && /^[0-5]$/.test(k)) actions.rating([key], +k, 'Rated');
    else if (!develop) return;
    else if (e.shiftKey && k === 'a') auto();
    else if (SPEED[k] && !e.shiftKey) {
      if (!e.repeat) setSpeed(SPEED[k]);
    } else if (k === '\\') {
      if (!e.repeat) {
        glance.current = Date.now();
        setBefore(!before);
      }
    } else if (k === 'y') setSplit(!split);
    else if (k === 'z') zoom.current.toggle?.();
    else if (k === 'r') setTool(tool === 'Crop' ? 'Edit' : 'Crop');
    else if (k === 'm') setTool(tool === 'Mask' ? 'Edit' : 'Mask');
    else if (k === 'v') change({ mono: recipe.mono ? undefined : true }, 'Black and white');
    else if (k === 'f') setBare(!bare);
    else if (k === 'o' && mask) setOverlay(!tinted);
    else if (k === '[' || k === ']') setBrush({ size: k === ']' ? Math.min(60, Math.max(tip.size + 1, Math.round(tip.size * 1.25))) : Math.max(1, Math.min(tip.size - 1, Math.round(tip.size * 0.8))) });
    else if (k === 'b' && tool === 'Mask' && mask?.type === 'object') tweakTouch({ ...touch, on: !touch.on });
    else if ((k === 'backspace' || k === 'delete') && mask) dots && !touching ? removeDot(dot) : removeMask(maskId); // The click shown goes first.
    else if (k === 'enter' && tool === 'Crop' && tagName !== 'BUTTON') setTool('Edit');
    else return;
    e.preventDefault();
  }
  function keyup(e) {
    if (SPEED[e.key.toLowerCase()] === speed) setSpeed(null);
    if (e.key === '\\' && Date.now() - glance.current > 350) setBefore(false);
  }
  // Listened for on the window: when a focused control is disabled or removed, the browser moves
  // focus to the page body, outside this dialog, and shortcuts must carry on working.
  const keyboard = useRef();
  keyboard.current = { keydown, keyup, blur: () => setSpeed(null) };
  useEffect(() => {
    const heard = (e) => keyboard.current[e.type](e);
    const types = ['keydown', 'keyup', 'blur'];
    types.forEach((type) => window.addEventListener(type, heard));
    return () => types.forEach((type) => window.removeEventListener(type, heard));
  }, []);

  // --- Interface -------------------------------------------------------------------------------

  const button = (label, fn, { disabled = false, pressed, icon = label, title = label } = {}) =>
    html`<button type="button" class="wr-action" title=${title} aria-label=${label} disabled=${busy || disabled} aria-pressed=${pressed} onClick=${fn}>${glyph(icon)}<span>${label}</span></button>`;
  const slider = (name) => html`<${Slider} key=${name} name=${name} value=${recipe[name]} change=${(v) => change({ [name]: v === RANGES[name][2] ? undefined : v }, name)} end=${end} peek=${LIGHT.includes(name) ? setPeek : undefined} />`;
  const section = (id, title, names, children, action) => html`<${Section}
    id=${id} title=${title} open=${Boolean(folds[id])} action=${action}
    toggle=${(name) => { const all = { ...folds, [name]: !folds[name] }; setFolds(all); store('editSections', all); }}
    used=${names.some((n) => recipe[n] !== undefined && recipe[n] !== (RANGES[n]?.[2] ?? false))}
    reset=${() => change(without(names), 'Reset ' + title.toLowerCase())}
  >${children}<//>`;
  const pickWhite = (rgb) => {
    change(neutralise(rgb), 'White balance');
    setPicking(null);
  };
  const facts = photo ? [photo.camera, info?.lens, photo.focal && photo.focal + ' mm', photo.fNumber && 'ƒ/' + photo.fNumber, photo.exposure && photo.exposure + ' s', photo.iso && 'ISO ' + photo.iso].filter(Boolean) : [];
  const outputs = { web: 2048, print: 6000 };
  const finished = ready ? sizeOf(shapeOf(recipe, info.width, info.height), info.width, info.height) : [0, 0];
  const exported = finished.map((n) => Math.round(n * Math.min(1, (outputs[profile] || Infinity) / Math.max(...finished))));

  const panel = {
    Edit: () => html`
      ${section('light', 'Light', LIGHT, LIGHT.map(slider), html`<button type="button" class="chip auto" title="Set the light automatically (⇧A)" disabled=${!shown} onClick=${auto}>${glyph('Auto')}Auto</button>`)}
      ${section('colour', 'Colour', ['temperature', 'tint', 'vibrance', 'saturation', 'mono'], html`
        ${['temperature', 'tint'].map(slider)}
        <div class="row">
          <button type="button" class="chip" aria-pressed=${picking?.kind === 'white'} title="Click something in the photo that should be grey or white" onClick=${() => setPicking(picking?.kind === 'white' ? null : { kind: 'white' })}>${glyph('picker')}Pick a neutral</button>
          <button type="button" class="chip" disabled=${!shown} onClick=${() => change(shown.analysis.stats.white, 'Auto white balance')}>${glyph('Auto')}Auto</button>
          <button type="button" class="chip" aria-pressed=${Boolean(recipe.mono)} title="Black and white (V)" onClick=${() => change({ mono: recipe.mono ? undefined : true }, 'Black and white')}>B&W</button>
        </div>
        ${['vibrance', 'saturation'].map(slider)}`)}
      ${section('mixer', recipe.mono ? 'Black and white mix' : 'Colour mixer', ['mixer'], html`<${Mixer} mixer=${recipe.mixer} change=${(v) => change({ mixer: v }, 'Colour mixer')} end=${end} picking=${picking?.kind === 'mixer'} pick=${(index) => setPicking(index === null ? null : { kind: 'mixer', index })} />`)}
      ${section('grade', 'Colour grading', ['grade'], html`<${Grading} grade=${recipe.grade} change=${(v) => change({ grade: v }, 'Colour grading')} end=${end} />`)}
      ${section('curves', 'Tone curve', ['curves'], html`<${Curve} curves=${recipe.curves} change=${(v) => change({ curves: v }, 'Tone curve')} end=${end} />`)}
      ${section('detail', 'Detail', DETAIL, DETAIL.map(slider))}
      ${section('effects', 'Effects', ['vignette', 'grain'], ['vignette', 'grain'].map(slider))}`,
    Crop: () => html`
      <div class="tabs wrap" role="group" aria-label="Crop shape">${RATIOS.map((r) => html`<button type="button" aria-pressed=${r[0] === ratio[0]} onClick=${() => crop(r)}>${r[0]}</button>`)}
        <button type="button" disabled=${!(ratio[1] > 0 && ratio[1] !== 1)} title="Swap tall and wide" onClick=${() => crop([ratio[0], 1 / ratio[1]])}>⇄</button></div>
      <div class="row">
        <button type="button" class="chip" onClick=${() => change(quarterTurn(recipe), 'Turn')}>${glyph('Turn')}Turn</button>
        <button type="button" class="chip" aria-label="Flip left to right" title="Flip left to right" onClick=${() => change(mirror(recipe, 'flop'), 'Flip')}>${glyph('Across')}Flip ↔</button>
        <button type="button" class="chip" aria-label="Flip top to bottom" title="Flip top to bottom" onClick=${() => change(mirror(recipe, 'flip'), 'Flip')}>${glyph('Down')}Flip ↕</button>
      </div>
      <h3>Straighten <button type="button" class="chip auto" disabled=${!shown} onClick=${level}>${glyph('Auto')}Level</button></h3>
      ${slider('straighten')}
      <h3>Perspective and lens</h3>
      ${['tiltV', 'tiltH', 'lens'].map(slider)}
      <p class="hint">Drag the corners to crop, inside to move, outside to turn.</p>
      <div class="row"><button type="button" class="quiet" disabled=${!FRAMING.some((n) => recipe[n] !== undefined && recipe[n] !== false)} onClick=${() => { change(without(FRAMING), 'Reset crop'); setRatio(['Free', 0]); }}>Reset crop</button><button type="button" class="chip primary" onClick=${() => setTool('Edit')}>Done</button></div>`,
    Mask: () => html`
      ${needsModel && !mask && html`<${NeedsDownload} assets=${[needsModel]} lead="To select people, download" toast=${notify} />`}
      ${needsObjects && (!mask || mask.type === 'object') && html`<${NeedsDownload} assets=${[needsObjects]} lead="To select anything with a click, download" toast=${notify} />`}
      <${Masks}
        masks=${masks} active=${maskId} select=${(id) => { pickMask(id); setFresh(false); setOverlay(null); }} add=${addMask} remove=${removeMask}
        update=${(id, patch) => updateMask(id, patch)} change=${(patch, label) => updateMask(maskId, patch, label)} end=${end}
        duplicate=${(m) => { const twin = { ...m, id: Math.random().toString(36).slice(2, 10), name: (m.name + ' copy').slice(0, 60) }; change({ masks: [...masks, twin] }, 'Duplicate mask'); pickMask(twin.id); }}
        brush=${tip} setBrush=${setBrush} touching=${touching} setTouching=${(on) => tweakTouch({ ...touch, on })} missing=${[...(needsModel ? ['subject', 'background'] : []), ...(needsObjects ? ['object'] : [])]} tinted=${tinted} setTinted=${setOverlay} peek=${setPeek} dot=${dot} removeDot=${removeDot} recolour=${recolour}
      />`,
    Presets: () => html`
      ${worn && html`<${Slider} name="strength" label=${worn.name} range=${[0, 150, 100, 1]} value=${worn.amount} change=${(v) => { setWorn({ ...worn, amount: v }); const faded = clean(fade(worn.values, v / 100)); change({ ...Object.fromEntries(Object.keys(look(recipe)).map((k) => [k, undefined])), ...look(faded) }, worn.name + ' strength'); }} end=${end} />`}
      <${Looks} media=${shown} recipe=${recipe} looks=${looks} trial=${(item) => setTrial(item && wear(recipe, look(clean(item.recipe))))} choose=${chooseLook} remove=${(item) => run(() => persist({ presets: (data.presets || []).filter((p) => p.name !== item.name) }))} />
      ${naming === null
        ? html`<div class="row"><button type="button" class="chip" disabled=${!Object.keys(look(clean(recipe))).length} onClick=${() => setNaming('')}>Save as preset</button></div>`
        : html`<form class="row" onSubmit=${(e) => {
            e.preventDefault();
            const name = naming.trim();
            if (!name) return;
            if (looks.some((p) => p.name === name)) return notify('Choose a different name');
            setNaming(null);
            run(() => persist({ presets: [...(data.presets || []), { name, recipe: look(clean(recipe)) }] }));
          }}><input type="text" class="text" aria-label="Preset name" placeholder="Preset name" maxlength="40" value=${naming} ref=${(node) => node && !naming && node.focus()} onInput=${(e) => setNaming(e.target.value)} /><button class="chip primary">Save</button></form>`}
      <h3>Use this look elsewhere</h3>
      <div class="row"><button type="button" class="chip" onClick=${() => { copy(look(clean(recipe))); notify('Copied this look'); }}>${glyph('Copy')}Copy look</button><button type="button" class="chip" disabled=${!clipboard} onClick=${() => paste(clipboard, 'Paste')}>Paste</button></div>
      ${chosen.length > 1
        ? html`<button type="button" class="chip primary wide" onClick=${() => paste(look(clean(recipe)), 'Match checked photos')}>Match all ${chosen.length} checked photos</button>`
        : html`<p class="hint">Check photos in the filmstrip to give them all the same look. Each keeps its own crop and masks.</p>`}`,
    History: () => html`
      <h3>Steps</h3>
      <ol class="steps">${(edit?.steps || []).map((step, i) => html`<li><button type="button" aria-current=${i === edit.index ? 'step' : undefined} data-undone=${i > edit.index} onClick=${() => jump(i)}>${step.label}</button></li>`).reverse()}</ol>
      <h3>Versions</h3>
      <div class="stack">
        <button type="button" class="chip" aria-pressed=${same(recipe, {}) && source === home} onClick=${() => replace({}, 'Original', home)}>Original</button>
        ${info.versions.slice().reverse().map((v) => html`<button type="button" class="chip" aria-pressed=${same(recipe, v.recipe) && source === (v.source || '')} onClick=${() => replace(v.recipe, v.name, v.source || '')}>${v.name}${v.id === info.active ? html`<small>In gallery</small>` : ''}</button>`)}
      </div>
      ${naming === null
        ? html`<button type="button" class="chip" onClick=${() => setNaming('')}>Save a version</button>`
        : html`<form class="row" onSubmit=${(e) => {
            e.preventDefault();
            const name = naming.trim();
            if (!name) return;
            setNaming(null);
            run(async () => {
              await flush();
              setInfo({ ...info, ...(await request('copy', { key, recipe: clean(recipe), source, name })) });
            });
          }}><input type="text" class="text" aria-label="Version name" placeholder="Version name" maxlength="80" value=${naming} ref=${(node) => node && !naming && node.focus()} onInput=${(e) => setNaming(e.target.value)} /><button class="chip primary">Save</button></form>`}
      <h3>Files</h3>
      <div class="stack">
        ${(info.sources || []).map((s) => html`<button type="button" class="chip" aria-pressed=${s.id === source} onClick=${() => replace(recipe, s.name, s.id === source ? '' : s.id)}>${s.name}${s.deep ? ' · 16-bit' : ''}</button>`)}
      </div>
      <div class="row">${upload('Pair RAW or re-export', '.dng,.nef,.cr2,.cr3,.arw,.raf,.rw2,.orf,.pef,.jpg,.jpeg,.png', (f) => run(() => add(f)))}${upload('Read XMP', '.xmp', (f) => run(() => metadata(f)))}</div>
      ${(info.rating || info.label) && html`<button type="button" class="chip" onClick=${() => run(async () => {
        if (labels.includes(info.label)) await colour(info.label);
        if (+info.rating >= 0 && +info.rating <= 5) await actions.rating([key], +info.rating, 'Rated');
      })}>Use embedded rating and label</button>`}`,
    Export: () => html`
      <div class="stack">${[['web', 'Web', 'Up to 2048 px'], ['print', 'Print', 'Up to 6000 px, highest quality'], ['full', 'Full size', 'Every pixel'], ['tiff', '16-bit TIFF', 'Every pixel, for more editing or fine prints']].map(([id, title, note]) => html`<button type="button" class="chip" aria-pressed=${profile === id} onClick=${() => setProfile(id)}>${title}<small>${note}</small></button>`)}</div>
      <p class="hint">${profile === 'tiff' ? 'TIFF' : 'JPEG'}, ${exported.join(' × ')} pixels. Location and camera details are left out.</p>
      <button type="button" class="chip primary wide" disabled=${selecting} onClick=${() => run(async () => {
        const a = document.createElement('a');
        const finished = { key, recipe: clean(recipe), source: source || undefined };
        if (profile !== 'tiff') await paintAhead({ ...finished, use: profile });
        a.href = URL.createObjectURL(await request('export', { ...finished, profile }));
        a.download = photo.name.replace(/\.[^.]+$/, '') + (profile === 'tiff' ? '.tif' : '-' + profile + '.jpg');
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      })}>Download ${profile === 'tiff' ? 'TIFF' : 'JPEG'}</button>`,
  };

  const status = busy ? message || 'Working…' : message || unsaved || (develop && ready ? (saving ? 'Saving…' : dirty ? 'Saved here · not in your gallery yet' : live ? 'Your gallery shows this version' : '') : '');
  return html`<dialog
    class=${'wr' + (develop ? ' editing' : '') + (bare ? ' bare' : '')}
    ref=${dialog}
    aria-label="Photo workspace"
    onCancel=${(e) => {
      e.preventDefault();
      escape();
    }}
  >
    <header>
      ${button('Library', close, { title: 'Back to library' })}
      <nav>${['Edit', 'Compare', 'Survey'].map((m) => button(m, () => setMode(m), { pressed: m === mode, icon: '' }))}</nav>
      <span role="status">${status}</span>
      ${develop
        ? html`${button('Undo', () => jump(edit.index - 1), { disabled: !edit?.index, title: 'Undo (⌘Z)' })}${button('Redo', () => jump(edit.index + 1), { disabled: !edit || edit.index >= edit.steps.length - 1, title: 'Redo (⇧⌘Z)' })}
            ${button('Before', () => setBefore(!before), { pressed: before, title: 'See the photo before your edits (\\)' })}${button('Split', () => setSplit(!split), { pressed: split, title: 'Before and after side by side (Y)' })}${button('Help', () => setHelp(true), { title: 'Keyboard shortcuts (?)' })}`
        : html`${button(pan ? 'Fit' : 'Linked 1:1', () => panTo(pan ? null : { x: 0.5, y: 0.5 }))}${pan && ['x', 'y'].map((k) => html`<input aria-label=${'Pan ' + k} type="range" value=${pan[k] * 100} onInput=${(e) => panTo({ ...pan, [k]: e.target.value / 100 })} />`)}${button('Clipping', () => setClipping(!clipping), { pressed: clipping })}`}
    </header>
    <main class=${'wr-stage ' + mode}>
      ${!scene.filter(Boolean).length && html`<p>${photos.length ? 'No photos match these filters.' : 'Import a RAW file or add photos to the library.'}</p>`}
      ${develop
        ? photo && html`<${Stage}
            photo=${photo} media=${shown} recipe=${recipe} trial=${trial} tool=${tool} mask=${mask} fresh=${fresh} brush=${tip} paints=${mask?.type === 'brush' || touching} tinted=${tinted} dot=${dot} onDot=${pickDot}
            picking=${picking} speed=${speed} names=${NAMES} before=${before} split=${split} clipping=${clipping || peek} busy=${busy} ratio=${keepRatio} preview=${fallback}
            control=${zoom} onMeasure=${(h) => reading.current?.(h)} onFallback=${() => setBasic(true)} onError=${fail} onEnd=${end}
            onChange=${change} onMask=${(patch, label) => updateMask(maskId, patch, label)} onShaped=${() => setFresh(false)} onPick=${pickWhite} onSelect=${needsObjects ? undefined : (point) => addMask('object', { points: [point] })}
          />`
        : scene.filter(Boolean).map((p) => html`<${Frame} key=${p.key + rev} photo=${p} draft=${unapplied(p)} active=${p === photo} choose=${() => focus(p.key)} fail=${fail} clip=${clipping} pan=${pan} move=${(at) => panTo({ x: Math.min(1, Math.max(0, at.x)), y: Math.min(1, Math.max(0, at.y)) })} />`)}
    </main>
    <aside>
      ${develop && html`<div class="readout"><${Histogram} reading=${reading} clipping=${clipping} toggle=${() => setClipping(!clipping)} />
        ${photo && html`<p title=${photo.name}><b>${photo.name}</b>${photo.rating ? html` <span class="rated">${'★'.repeat(photo.rating)}</span>` : ''}${photo.flag ? html` <span class=${'flagged ' + photo.flag}>${photo.flag === 'pick' ? 'Pick' : 'Reject'}</span>` : ''}</p>
        <p>${facts.join(' · ') || (ready ? `${info.width} × ${info.height}` : '')}</p>`}</div>
        <div class="edit-tools" role="group" aria-label="Editing tools">${TOOLS.map((name) => button(name, () => setTool(name), { pressed: name === tool }))}</div>`}
      <fieldset ref=${controls} disabled=${busy}>
        ${photo && (develop
          ? ready && html`<div key=${tool} class=${'tool-panel ' + tool}>${panel[tool]()}</div>`
          : html`<strong>${photo.name}</strong>
            ${scene.length > 1 && button('Suggest sharpest', () => run(rank))}
            ${suggestion?.key === key && html`<p>Suggested · detail ${suggestion.detail.toFixed(1)} · ${(suggestion.clipped * 100).toFixed(1)}% clipped</p>`}
            <p>${facts.join(' · ')}</p>
            <${Curation} photos=${[photo]} actions=${actions} />
            ${select('Colour label', colours[key], labels, (v) => run(() => colour(v)))}`)}
      </fieldset>
      ${develop && photo && html`<div class="wr-save">
        ${button('Reset', reset, { disabled: !ready || !Object.keys(clean(recipe)).length, title: 'Back to the original. You can undo this.' })}
        ${ready && !info.canApply
          ? html`<small>Export only: applying edits needs a local original and the standard pipeline.</small>`
          : drafts.length > 1
            ? button(`Apply all ${drafts.length} edits`, () => run(() => apply(drafts)), { icon: '', disabled: !ready || selecting })
            : button(dirty ? 'Apply to gallery' : live ? 'In your gallery' : 'Apply to gallery', () => run(() => apply([photo])), { icon: '', disabled: !ready || !dirty || selecting })}
      </div>`}
    </aside>
    <footer ref=${film}>
      ${photos.map((p) => html`<div key=${p.key} data-edit=${edits[p.key]} style=${{ '--label': colours[p.key] || 'transparent' }}>
        <button type="button" aria-current=${p.key === key ? 'true' : 'false'} disabled=${busy} title=${p.name + (edits[p.key] === 'draft' ? ' · edited, not in your gallery yet' : '')} onClick=${() => focus(p.key)}>
          <img loading="lazy" src=${p.thumb + (p.thumb.includes('?') ? '&' : '?') + 'v=' + rev} alt=${p.name} />
        </button>
        <input type="checkbox" aria-label=${'Select ' + p.name} checked=${keys.includes(p.key)} onChange=${() => check((now) => (now.includes(p.key) ? now.filter((k) => k !== p.key) : [...now, p.key]))} />
      </div>`)}
      ${keys.length > 0 && html`<button type="button" class="quiet" onClick=${() => check([])}>Clear ${keys.length} checked</button>`}
    </footer>
    ${help && html`<div class="wr-help" onClick=${() => setHelp(false)}><section role="dialog" aria-label="Keyboard shortcuts" onClick=${(e) => e.stopPropagation()}>
      <h2>Work faster</h2><dl>${HELP.map(([k, v]) => html`<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`)}</dl>
      <button type="button" class="chip primary" onClick=${() => setHelp(false)}>Close</button>
    </section></div>`}
  </dialog>`;
}

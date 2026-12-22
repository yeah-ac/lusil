import { html } from './lib.js';
import { useState, useEffect, useRef } from 'preact/hooks';

const labels = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'];
const defaults = { x: 50, y: 50, width: 100, height: 100, mx: 50, my: 50, radius: 50 };
const panels = {
  Light: 'exposure contrast highlights shadows whites blacks',
  Colour: 'temperature tint vibrance saturation hue lightness red green blue',
  'Tone curve': 'curveLow curveMid curveHigh',
  'Crop and geometry': 'width height x y straighten lens',
  Detail: 'noise sharpen texture clarity dehaze',
  Effects: 'grain vignette',
  Mask: 'local mx my radius angle',
};
const names = {
  x: 'Crop across',
  y: 'Crop down',
  mx: 'Centre X',
  my: 'Centre Y',
  local: 'Mask exposure',
  lens: 'Distortion',
  noise: 'Noise reduction',
  curveLow: 'Darks',
  curveMid: 'Midtones',
  curveHigh: 'Lights',
};
const looks = [
  { name: 'Silver', recipe: { mono: true, contrast: 20, grain: 16 } },
  { name: 'Warm print', recipe: { temperature: 16, curveLow: 12, saturation: -12 } },
  { name: 'Clear sky', recipe: { highlights: -24, clarity: 14, vibrance: 18 } },
];
async function request(action, body = {}, file) {
  const url = '/api/develop' + (file ? '/source?' + new URLSearchParams({ ...body, name: file.name }) : '');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'X-Gallery-Admin': '1', 'Content-Type': file ? 'application/octet-stream' : 'application/json' },
    body: file || JSON.stringify({ ...body, action }),
  });
  if (!res.ok) throw Error((await res.json()).error || 'Could not finish the edit');
  return res.headers.get('content-type').includes('image') ? res.blob() : res.json();
}
function useImage(action, body, fail) {
  const [url, set] = useState(null);
  useEffect(() => {
    let stale = false,
      object;
    if (!action) {
      set(null);
      return;
    }
    const timer = setTimeout(
      () =>
        request(action, body)
          .then((blob) => {
            if (!stale) set({ key: body.key, url: (object = URL.createObjectURL(blob)) });
          })
          .catch((e) => {
            if (!stale) {
              set('');
              fail(e);
            }
          }),
      150
    );
    return () => {
      stale = true;
      clearTimeout(timer);
      if (object) URL.revokeObjectURL(object);
    };
  }, [action, JSON.stringify(body)]);
  return url?.key === body.key ? url.url : '';
}
function analyse(img, canvas, overlay, clip) {
  const c = overlay.getContext('2d', { willReadFrequently: true });
  const scale = Math.min(360 / img.naturalWidth, 600 / img.naturalHeight);
  overlay.width = Math.max(1, Math.round(img.naturalWidth * scale));
  overlay.height = Math.max(1, Math.round(img.naturalHeight * scale));
  c.drawImage(img, 0, 0, overlay.width, overlay.height);
  const pixels = c.getImageData(0, 0, overlay.width, overlay.height),
    d = pixels.data;
  const bins = Array.from({ length: 3 }, () => new Uint32Array(256));
  let hi = 0,
    lo = 0,
    detail = 0;
  for (let i = 0; i < d.length; i += 4) {
    for (let j = 0; j < 3; j++) bins[j][d[i + j]]++;
    if (i + 4 < d.length) detail += Math.abs(d[i + 1] - d[i + 5]);
    const bright = Math.min(d[i], d[i + 1], d[i + 2]) >= 250,
      dark = Math.max(d[i], d[i + 1], d[i + 2]) <= 5;
    hi += bright;
    lo += dark;
    d[i] = bright ? 255 : 0;
    d[i + 1] = 0;
    d[i + 2] = dark ? 255 : 0;
    d[i + 3] = clip && (dark || bright) ? 180 : 0;
  }
  c.putImageData(pixels, 0, 0);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 58);
  ctx.globalCompositeOperation = 'screen';
  const peak = Math.max(1, ...bins.flatMap((b) => Array.from(b)));
  bins.forEach((b, j) => {
    ctx.fillStyle = ['#ed655f', '#62c58c', '#658cea'][j];
    b.forEach((n, x) => ctx.fillRect(x, 58, 1, -58 * Math.sqrt(n / peak)));
  });
  const n = d.length / 4;
  return `Detail ${(detail / n).toFixed(1)} · Black ${((100 * lo) / n).toFixed(1)}% · White ${((100 * hi) / n).toFixed(1)}%`;
}
function Frame({ photo, pan, move, clip, preview, fail, choose, active }) {
  const mat = useRef();
  const [size, measure] = useState(null);
  useEffect(() => {
    if (!pan) return;
    const observer = new ResizeObserver(([{ contentRect: r }]) => measure({ width: r.width, height: r.height }));
    observer.observe(mat.current);
    return () => observer.disconnect();
  }, [!!pan]);
  const detail = useImage(pan && size ? 'detail' : null, { key: photo.key, ...pan, ...size }, fail);
  const src = pan ? detail : preview || photo.full;
  const image = useRef(),
    hist = useRef(),
    mask = useRef(),
    drag = useRef();
  const [stats, set] = useState('');
  function draw() {
    if (image.current?.naturalWidth) set(analyse(image.current, hist.current, mask.current, clip));
  }
  useEffect(draw, [clip]);
  return html`<section class="wr-frame" data-selected=${active}>
    <div
      ref=${mat}
      class=${pan ? 'wr-mat wr-detail' : 'wr-mat'}
      onPointerDown=${(e) => {
        if (!pan) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = [e.clientX, e.clientY];
      }}
      onPointerMove=${(e) => {
        if (!drag.current || !pan) return;
        const [x, y] = drag.current;
        move({ x: pan.x + (x - e.clientX) / 1000, y: pan.y + (y - e.clientY) / 900 });
        drag.current = [e.clientX, e.clientY];
      }}
      onLostPointerCapture=${() => (drag.current = null)}
    >
      ${src && html`<img ref=${image} draggable="false" alt=${photo.name} src=${src} onLoad=${draw} />`}
      <canvas ref=${mask} aria-hidden="true" />
    </div>
    <div class="wr-caption">
      <button onClick=${choose} aria-pressed=${active}>
        ${photo.name} ${'★'.repeat(photo.rating || 0)} ${photo.flag}
      </button>
      <canvas width="256" height="58" ref=${hist} aria-label="RGB histogram"></canvas><small>${stats}</small>
    </div>
  </section>`;
}
const select = (label, value, options, change) =>
  html`<label
    >${label}<select value=${value || ''} onChange=${(e) => change(e.target.value)}>
      <option value="">—</option>
      ${options.map((v) => html`<option value=${v}>${v}</option>`)}
    </select></label
  >`;
function upload(label, accept, handle) {
  return html`<label class="wr-file"
    >${label}<input
      type="file"
      accept=${accept}
      onChange=${(e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) handle(f);
      }}
  /></label>`;
}
const matches = (p, f, label) =>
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
export function Workspace({ photos, selected, actions, assets, onClose }) {
  const dialog = useRef(),
    film = useRef(),
    drafts = useRef(new Map());
  const [suggestion, suggest] = useState(null);
  const close = () => {
    if (!drafts.current.size || confirm('Discard unapplied adjustments?')) onClose();
  };
  const [mode, tab] = useState('Develop'),
    [key, focus] = useState((selected[0] || photos[0])?.key);
  const [keys, check] = useState(selected.map((p) => p.key)),
    [filters, filter] = useState({}),
    [data, save] = useState({});
  const [info, inspect] = useState({}),
    [steps, history] = useState([{}]),
    [index, at] = useState(0),
    [source, pair] = useState('');
  const [pan, zoom] = useState(null),
    [clip, clipping] = useState(false),
    [before, original] = useState(false);
  const [clipboard, copy] = useState(null),
    [message, notify] = useState(''),
    [busy, lock] = useState(false),
    [profile, output] = useState('web');
  const [group, restrict] = useState(''),
    [rev, refresh] = useState(0);
  const fail = (e) => notify(e.message);
  const develop = mode === 'Develop',
    recipe = steps[index],
    photo = photos.find((p) => p.key === key);
  const groups = data.groups || [],
    colours = data.labels || {},
    presets = [...looks, ...(data.presets || [])];
  const collection = groups.find((g) => g.name === group);
  const stacks = groups.filter((g) => g.kind === 'Stack');
  const visible = photos.filter(
    (p) =>
      (!collection?.keys || collection.keys.includes(p.key)) &&
      matches(p, filters, colours[p.key]) &&
      (group || Object.values(filters).some(Boolean) || !stacks.some((g) => g.keys.indexOf(p.key) > 0))
  );
  const chosen = photos.filter((p) => keys.includes(p.key));
  const batch = chosen.length ? chosen : photo ? [photo] : [];
  const scene = develop
    ? [photo]
    : (chosen.length >= 2 ? chosen : [...chosen, ...visible.filter((p) => !keys.includes(p.key))]).slice(
        0,
        mode === 'Compare' ? 2 : 6
      );
  if (!develop && scene.length && photo && !scene.includes(photo))
    scene[scene.length ? scene.length - 1 : 0] = photo;
  useEffect(() => {
    if (!develop && visible.length && !visible.includes(photo) && !chosen.includes(photo)) focus(visible[0].key);
  }, [filters, group]);
  const preview = useImage(
    develop && photo && info.key === key ? 'preview' : null,
    { key, source, recipe: before ? {} : recipe },
    fail
  );
  const reset = (r = {}, id = '') => {
    history([r]);
    at(0);
    pair(id || '');
    original(false);
  };
  const change = (patch) => {
    const list = [...steps.slice(0, index + 1), { ...recipe, ...patch }].slice(-100);
    history(list);
    at(list.length - 1);
    original(false);
  };
  const move = (pos) => zoom({ x: Math.min(1, Math.max(0, pos.x)), y: Math.min(1, Math.max(0, pos.y)) });
  const next = (n) => {
    if (visible.length) focus(visible[(visible.indexOf(photo) + n + visible.length) % visible.length].key);
  };
  useEffect(() => {
    dialog.current.showModal();
    request('library').then(save).catch(fail);
  }, []);
  useEffect(() => {
    let stale = false;
    inspect({});
    reset();
    notify('');
    if (key)
      request('info', { key })
        .then((i) => {
          if (stale) return;
          inspect({ ...i, key });
          const v = drafts.current.get(key) || i.versions.find((v) => v.id === i.active);
          reset(v?.recipe, v?.source);
        })
        .catch(fail);
    film.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return () => (stale = true);
  }, [key, rev]);
  useEffect(() => {
    if (!key || info.key !== key) return;
    const active = info.versions.find((v) => v.id === info.active);
    if (JSON.stringify(recipe) === JSON.stringify(active?.recipe || {}) && source === (active?.source || ''))
      drafts.current.delete(key);
    else drafts.current.set(key, { recipe, source });
  }, [recipe, source, info, key]);
  async function rank() {
    const scores = [];
    for (const p of scene) scores.push(await request('quality', { key: p.key }));
    const score = (s) => s.detail * (1 - s.clipped) ** 2;
    scores.sort((a, b) => score(b) - score(a));
    suggest(scores[0]);
    focus(scores[0].key);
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
  async function persist(patch) {
    const value = { ...data, ...patch };
    save(await request('library', { value }));
  }
  function colour(value) {
    return persist({ labels: { ...colours, ...Object.fromEntries(batch.map((p) => [p.key, value])) } });
  }
  function create(kind) {
    const name = prompt(kind + ' name')?.trim();
    if (!name) return;
    if (kind === 'Preset') return persist({ presets: [...(data.presets || []), { name, recipe }] });
    if (groups.some((g) => g.name === name)) throw Error('Choose a different name');
    return persist({
      groups: [
        ...groups,
        { name, kind, ...(kind === 'Smart collection' ? { filters } : { keys: batch.map((p) => p.key) }) },
      ],
    });
  }
  function chooseGroup(name) {
    restrict(name);
    const g = groups.find((g) => g.name === name);
    filter(g?.filters || {});
    check(g?.keys || []);
    const first = photos.find(
      (p) => (!g?.keys || g.keys.includes(p.key)) && matches(p, g?.filters || {}, colours[p.key])
    );
    if (first) focus(first.key);
  }
  async function apply(list, restore = false) {
    if (list.length > 1 && !list.includes(photo)) throw Error('Include the source photo in the selection.');
    if (list.length > 1 && !confirm(`Apply these adjustments to ${list.length} photos?`)) return;
    for (const p of list) {
      const state = p.key === key ? info : await request('info', { key: p.key });
      const id = p.key === key ? source : state.versions.find((v) => v.id === state.active)?.source;
      await request('apply', { key: p.key, recipe, source: id, reset: restore });
      drafts.current.delete(p.key);
    }
    refresh(rev + 1);
  }
  async function add(file, attach) {
    const album = attach ? '' : prompt('Album name', photo?.album || 'Imports');
    if (!attach && !album) return;
    const result = await request(null, attach ? { key } : { album }, file);
    if (!attach) {
      chooseGroup('');
      focus(result.key);
      refresh(rev + 1);
      return;
    }
    inspect({ ...(await request('info', { key })), key });
    reset({}, result.id);
  }
  async function metadata(file) {
    if (file.size > 5e6) throw Error('Sidecar is too large');
    const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (xml.querySelector('parsererror')) throw Error('Invalid XMP');
    const field = (name) => xml.getElementsByTagNameNS('*', name)[0];
    const value = (name) =>
      field(name)?.textContent ||
      Array.from(xml.getElementsByTagNameNS('*', 'Description'))
        .map((el) => el.getAttribute('xmp:' + name))
        .find(Boolean);
    const tags = Array.from(field('subject')?.getElementsByTagNameNS('*', 'li') || [], (el) =>
      el.textContent.trim()
    ).filter(Boolean);
    const rating = value('Rating'),
      label = value('Label');
    if (
      !confirm(
        `${photo.name}\n${tags.join(', ')}\n${rating || '—'} stars · ${label || '—'}\nImport this metadata?`
      )
    )
      return;
    if (tags.length) await actions.edit([key], { type: 'addTags', tags }, 'Added keywords');
    if (/^[0-5]$/.test(rating)) await actions.rating([key], +rating, 'Rated');
    if (labels.includes(label)) await persist({ labels: { ...colours, [key]: label } });
  }
  function keyboard(e) {
    if (busy || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'arrowright') next(k === 'arrowleft' ? -1 : 1);
    else if (k === 'j') clipping(!clip);
    else if (photo && ['p', 'x', 'u'].includes(k))
      actions.flag([key], { p: 'pick', x: 'reject', u: null }[k], 'Flag changed');
    else if (photo && /^[0-5]$/.test(k)) actions.rating([key], +k, 'Rated');
    else return;
    e.preventDefault();
  }
  const button = (label, fn, disabled = false, pressed) =>
    html`<button disabled=${busy || disabled} aria-pressed=${pressed} onClick=${fn}>${label}</button>`;
  const raw = '.dng,.nef,.cr2,.cr3,.arw,.raf,.rw2,.orf,.pef';
  const slider = (k) => {
    const v = Math.round(recipe[k] ?? defaults[k] ?? 0);
    return html`<label class="wr-range"
      >${names[k] || k[0].toUpperCase() + k.slice(1)}<input
        type="range"
        min=${['height', 'width'].includes(k) ? 1 : k in defaults || ['noise', 'sharpen', 'grain', 'texture', 'vignette'].includes(k) ? 0 : -100}
        max="100"
        value=${v}
        onInput=${(e) => change({ [k]: +e.target.value })}
        onDblClick=${() => change({ [k]: defaults[k] ?? 0 })}
      /><output>${k === 'exposure' ? v / 25 : k === 'straighten' ? (v * 0.15).toFixed(1) + '°' : v}</output></label
    >`;
  };
  return html`<dialog
    class="wr"
    ref=${dialog}
    aria-label="Photo workspace"
    onKeyDown=${keyboard}
    onCancel=${(e) => {
      e.preventDefault();
      if (!busy) close();
    }}
  >
    <header>
      <nav>${['Develop', 'Compare', 'Survey'].map((m) => button(m, () => tab(m), false, m === mode))}</nav>
      ${develop ? html`${button('Before', () => original(!before), false, before)}${button('Undo', () => at(index - 1), !index)}${button('Redo', () => at(index + 1), index >= steps.length - 1)}` : html`${button(pan ? 'Fit' : 'Linked 1:1', () => zoom(pan ? null : { x: 0.5, y: 0.5 }))}${pan && ['x', 'y'].map((k) => html`<input aria-label=${'Pan ' + k} type="range" value=${pan[k] * 100} onInput=${(e) => move({ ...pan, [k]: e.target.value / 100 })} />`)}`}
      ${button('Clipping', () => clipping(!clip), false, clip)}<span role="status"
        >${busy ? 'Working…' : message}</span
      >${button('Done', close)}
    </header>
    <main class=${'wr-stage ' + mode}>
      ${!scene.filter(Boolean).length && html`<p>${photos.length ? 'No photos match these filters.' : 'Import a RAW file or add photos to the library.'}</p>`}${scene.filter(Boolean).map((p) => html`<${Frame} key=${p.key + rev} photo=${p} active=${p === photo} choose=${() => focus(p.key)} fail=${fail} clip=${clip} pan=${!develop && pan} move=${move} preview=${develop ? preview : null} />`)}
    </main>
    <aside>
      <fieldset disabled=${busy}>
        ${
          photo &&
          html`<strong>${photo.name}</strong>
            ${!develop && scene.length > 1 && button('Suggest sharpest', () => run(rank))}
            ${!develop && suggestion?.key === key && html`<p>Suggested · detail ${suggestion.detail.toFixed(1)} · ${(suggestion.clipped * 100).toFixed(1)}% clipped</p>`}
            <p>
              ${[photo.camera, info.lens, photo.focal && photo.focal + ' mm', photo.iso && 'ISO ' + photo.iso, photo.fNumber && 'ƒ/' + photo.fNumber, photo.exposure && photo.exposure + ' s'].filter(Boolean).join(' · ')}
            </p>
            <div>
              ${button('Pick', () => actions.flag([key], 'pick', 'Picked'), false, photo.flag === 'pick')}${button('Reject', () => actions.flag([key], 'reject', 'Rejected'), false, photo.flag === 'reject')}${button('Clear', () => actions.flag([key], null, 'Cleared'))}
              ${select('Stars', photo.rating, [1, 2, 3, 4, 5], (v) => actions.rating([key], +v, 'Rated'))}
            </div>
            ${
              develop &&
              info.key === key &&
              html`
                <details>
                  <summary>Sources and versions</summary>
                  ${button('Original', () => reset())}${(info.sources || []).map((s) => button(s.name, () => reset({}, s.id), false, s.id === source))}
                  ${upload('Pair RAW or re-export', raw + ',.jpg,.jpeg,.png', (f) => run(() => add(f, true)))}
                  ${upload('Read XMP', '.xmp', (f) => run(() => metadata(f)))}
                  ${info.versions
                    .slice()
                    .reverse()
                    .map((v) => button(v.name, () => reset(v.recipe, v.source), false, v.id === info.active))}
                  ${
                    (info.rating || info.label) &&
                    button('Use embedded rating and label', () =>
                      run(async () => {
                        if (labels.includes(info.label))
                          await persist({ labels: { ...colours, [key]: info.label } });
                        if (+info.rating >= 0 && +info.rating <= 5)
                          await actions.rating([key], +info.rating, 'Rated');
                      })
                    )
                  }
                  ${button('Virtual copy', () =>
                    run(async () => {
                      const name = prompt('Version name');
                      if (name) inspect({ ...info, ...(await request('copy', { key, recipe, source, name })) });
                    })
                  )}
                  ${button('Restore original', () => run(() => apply([photo], true)), !info.active)}
                </details>
                <details>
                  <summary>Presets and sync</summary>
                  ${presets.map((p) => button(p.name, () => change(p.recipe)))}
                  ${button('Save preset', () => run(() => create('Preset')))}${button('Copy', () => copy(recipe))}${button('Paste', () => change(clipboard), !clipboard)}
                  ${button('Sync ' + batch.length + ' selected', () => run(() => apply(batch)), batch.length < 2 || !info.canApply)}
                </details>
                ${Object.entries(panels).map(
                  ([name, controls]) =>
                    html`<details key=${name} open=${name === 'Light'}>
                      <summary>${name}</summary>
                      ${name === 'Colour' && button('Monochrome', () => change({ mono: !recipe.mono }), false, !!recipe.mono)}
                      ${name === 'Crop and geometry' && html`${button('Rotate 90°', () => change({ turn: ((recipe.turn || 0) + 90) % 360 }))}${button('Flip horizontal', () => change({ flop: !recipe.flop }))}${button('Flip vertical', () => change({ flip: !recipe.flip }))}`}
                      ${name === 'Crop and geometry' && [1, 1.5, 4 / 5, 16 / 9].map((ratio, i) => button(['Square', '3 × 2', '4 × 5', '16 × 9'][i], () => change({ width: Math.min(100, ((ratio * info.height) / info.width) * 100), height: Math.min(100, (info.width / info.height / ratio) * 100) })))}
                      ${name === 'Mask' && !assets.some((a) => a.id === 'portrait' && a.installed) && html`<p>Portrait and background masks are available in Settings → Downloads.</p>`}
                      ${name === 'Mask' && select('Exposure mask', recipe.mask, ['linear', 'radial', ...(assets.some((a) => a.id === 'portrait' && a.installed) ? ['portrait', 'background'] : [])], (mask) => change({ mask }))}
                      ${controls
                        .split(' ')
                        .filter(
                          (k) =>
                            name !== 'Mask' ||
                            (k === 'local'
                              ? recipe.mask && recipe.mask !== 'off'
                              : recipe.mask === 'linear' || (recipe.mask === 'radial' && k !== 'angle'))
                        )
                        .map(slider)}
                    </details>`
                )}
                <div class="wr-save">
                  ${button('Reset', () => {
                    history([...steps.slice(0, index + 1), {}]);
                    at(index + 1);
                    original(false);
                  })}${button('Apply to gallery', () => run(() => apply([photo])), !info.canApply)}
                </div>
                ${select('JPEG', profile, ['web', 'print', 'full'], (v) => output(v || 'web'))}
                ${button('Export', () =>
                  run(async () => {
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(await request('export', { key, recipe, source, profile }));
                    a.download = photo.name.replace(/\.[^.]+$/, '') + '-' + profile + '.jpg';
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                  })
                )}
              `
            }
            ${select('Label · ' + batch.length, colours[batch[0]?.key], labels, (v) => run(() => colour(v)))} `
        }
        <details open=${!develop}>
          <summary>Collections and filters · ${visible.length}</summary>
          ${select(
            'Collection',
            group,
            groups.map((g) => g.name),
            chooseGroup
          )}
          <input
            type="search"
            placeholder="Filename, caption, keyword"
            aria-label="Search photos"
            value=${filters.search || ''}
            onInput=${(e) => filter({ ...filters, search: e.target.value })}
          />
          ${['album', 'camera', 'iso', 'focal', 'fNumber', 'exposure', 'date', 'flag', 'rating', 'label'].map((k) => select(k === 'rating' ? 'Minimum stars' : k, filters[k], k === 'label' ? labels : k === 'rating' ? [1, 2, 3, 4, 5] : [...new Set(photos.map((p) => p[k]).filter(Boolean))], (v) => filter({ ...filters, [k]: v })))}
          ${stacks.map((g) => button(g.name + ' × ' + g.keys.length, () => chooseGroup(g.name)))}
          ${button('Clear filters', () => chooseGroup(''))}${['Stack', 'Collection', 'Smart collection'].map((kind) => button('New ' + kind, () => run(() => create(kind))))}
          ${
            group &&
            button('Remove group', () =>
              run(async () => {
                await persist({ groups: groups.filter((g) => g.name !== group) });
                chooseGroup('');
              })
            )
          }
        </details>
        ${upload('Import RAW', raw, (file) => run(() => add(file, false)))}
      </fieldset>
    </aside>
    <footer ref=${film}>
      ${button('Clear ' + keys.length, () => check([]), !keys.length)}
      ${visible.map(
        (p) =>
          html`<div key=${p.key} style=${{ borderBottomColor: colours[p.key] || 'transparent' }}>
            <button
              aria-current=${p.key === key ? 'true' : 'false'}
              disabled=${busy}
              onClick=${() => focus(p.key)}
            >
              <img loading="lazy" src=${p.thumb + '?v=' + rev} alt=${p.name} />
            </button>
            <input
              type="checkbox"
              aria-label=${'Select ' + p.name}
              checked=${keys.includes(p.key)}
              onChange=${() => check(keys.includes(p.key) ? keys.filter((k) => k !== p.key) : [...keys, p.key])}
            />
          </div>`
      )}
    </footer>
  </dialog>`;
}

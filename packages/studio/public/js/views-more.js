import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as L from 'leaflet';
import { html, Icon, albumLabel, plural, formatBytes, storageGet, storageSet } from './lib.js';
import { api } from './api.js';
import { NameInput } from './tag-input.js';
import { DownloadGroups, AssetRow, Gate, NeedsDownload, needed, missingRecommended } from './downloads.js';

const faceUrl = (f) => `/face?key=${encodeURIComponent(f.key)}&x=${f.box.x}&y=${f.box.y}&w=${f.box.w}&h=${f.box.h}`;

// --- Map ------------------------------------------------------------------------------

/** All located photos on a map; drag photos from the strip (or the selection) onto it to place them. */
export function MapView({ photos, selection, config, actions, onSelect }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const located = photos.filter((p) => p.lat != null);
  const missing = photos.filter((p) => p.lat == null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    map.current = L.map(el.current, { preferCanvas: true });
    L.tileLayer(config.map.tiles, { maxZoom: config.map.maxZoom || 19, attribution: config.map.attribution }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.setView([30, 0], 2);
    const ro = new ResizeObserver(() => map.current?.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      map.current.remove();
    };
  }, []);

  const key = located.map((p) => `${p.key}:${p.lat},${p.lng}`).join('|') + [...selection].join('|');
  const fitted = useRef(false);
  useEffect(() => {
    layer.current.clearLayers();
    for (const p of located) {
      const sel = selection.has(p.key);
      L.circleMarker([p.lat, p.lng], { radius: sel ? 8 : 5, weight: sel ? 3 : 1, color: sel ? '#2f6fde' : '#fff', fillColor: p.colors[0] || '#2f6fde', fillOpacity: 0.95 })
        .bindTooltip(`<img src="${p.thumb}" width="120"><br>${p.name}`, { direction: 'top' })
        .on('click', (e) => onSelect(p.key, e.originalEvent))
        .addTo(layer.current);
    }
    if (!fitted.current && located.length) {
      map.current.fitBounds(L.latLngBounds(located.map((p) => [p.lat, p.lng])), { padding: [30, 30], maxZoom: 12 });
      fitted.current = true;
    }
  }, [key]);

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const keys = JSON.parse(e.dataTransfer.getData('application/x-gallery-keys') || '[]');
    if (!keys.length) return;
    const { lat, lng } = map.current.mouseEventToLatLng(e);
    actions.edit(keys, { type: 'setLocation', lat, lng }, `Placed ${plural(keys.length, 'photo')} on the map`);
  };

  const dragKeys = (p) => (selection.has(p.key) ? [...selection] : [p.key]);

  return html`
    <div class="map-view">
      <div class="map-big ${dragOver ? 'drag-over' : ''}" ref=${el}
        onDragOver=${(e) => { if ([...e.dataTransfer.types].includes('application/x-gallery-keys')) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave=${() => setDragOver(false)}
        onDrop=${onDrop}
      />
      <aside class="map-strip">
        <h3>No location <span class="muted">${missing.length}</span></h3>
        <div class="map-strip-grid">
          ${missing.slice(0, 300).map((p) => html`
            <img key=${p.key} src=${p.thumb} alt="" draggable="true" title=${p.name}
              class=${selection.has(p.key) ? 'selected' : ''}
              onClick=${(e) => onSelect(p.key, e)}
              onDragStart=${(e) => { e.dataTransfer.setData('application/x-gallery-keys', JSON.stringify(dragKeys(p))); e.dataTransfer.effectAllowed = 'copy'; }} />`)}
        </div>
      </aside>
    </div>
  `;
}

// --- People ------------------------------------------------------------------------------

const fkey = (f) => `${f.key}|${f.box.x}|${f.box.y}`;

function FaceTile({ face, selected, cover, onToggle, onOpen }) {
  return html`<div class="face-tile ${selected ? 'selected' : ''}" onClick=${onToggle} onDblClick=${onOpen} role="checkbox" aria-checked=${selected} tabindex="0"
      onKeyDown=${(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle(); } }}>
    <img src=${faceUrl(face)} alt="" loading="lazy" />
    <span class="face-check">${selected && html`<${Icon} name="check" size=${12} />`}</span>
    ${cover && html`<span class="face-cover" title="Cover"><${Icon} name="star" size=${12} /></span>`}
    ${face.confidence && html`<span class="face-meta ${face.confidence}">${face.confidence === 'high' ? 'Likely' : 'Maybe'}</span>`}
    ${onOpen && html`<button type="button" class="face-open" title="Open photo" onClick=${(e) => { e.stopPropagation(); onOpen(); }}><${Icon} name="external" size=${12} /></button>`}
  </div>`;
}

function useSelection() {
  const [sel, setSel] = useState(new Set());
  return {
    sel,
    has: (f) => sel.has(fkey(f)),
    toggle: (f) => setSel((s) => { const n = new Set(s); n.has(fkey(f)) ? n.delete(fkey(f)) : n.add(fkey(f)); return n; }),
    set: (faces) => setSel(new Set(faces.map(fkey))),
    clear: () => setSel(new Set()),
    pick: (faces) => faces.filter((f) => sel.has(fkey(f))),
  };
}

function PersonDetail({ person, people, actions, onBack, onShowTag, reload }) {
  const [tab, setTab] = useState(person.suggested.length ? 'review' : 'confirmed');
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(person.name);
  const [moveTo, setMoveTo] = useState('');
  const sel = useSelection();
  const faces = tab === 'review' ? person.suggested : person.named;
  const chosen = sel.pick(faces);
  const others = people.map((p) => p.name).filter((n) => n !== person.name);
  useEffect(() => sel.clear(), [tab, person.name]);

  const label = async (list, action, name, text) => {
    await actions.labelFaces(list, action, name, text);
    sel.clear();
    reload();
  };
  const isCover = (f) => person.coverChosen && person.cover && person.cover.key === f.key && Math.abs(person.cover.box.x - f.box.x) < 0.002;

  return html`
    <div class="pane-scroll people-detail">
      <button type="button" class="button small" onClick=${onBack}><${Icon} name="chevronL" size=${14} /> People</button>
      <header class="person-head">
        ${person.cover || person.suggested[0] ? html`<img class="avatar-lg" src=${faceUrl(person.cover || person.suggested[0])} alt="" />` : html`<span class="avatar-lg person-blank"><${Icon} name="person" size=${36} /></span>`}
        <div class="person-head-text">
          ${renaming
            ? html`<div class="row-inline">
                <${NameInput} value=${newName} onChange=${setNewName} options=${others} autoFocus onSubmit=${(n) => { setRenaming(false); if (n !== person.name) actions.renameTag(person.name, n).then(reload); }} />
                <button type="button" class="button small primary" disabled=${!newName.trim()} onClick=${() => { setRenaming(false); if (newName.trim() !== person.name) actions.renameTag(person.name, newName.trim()).then(reload); }}>Save</button>
                <button type="button" class="button small" onClick=${() => { setRenaming(false); setNewName(person.name); }}>Cancel</button>
              </div>`
            : html`<h2>${person.name}</h2>`}
          <p class="muted">${plural(person.photos, 'photo')} · ${person.named.length} confirmed · ${person.suggested.length} to review</p>
          <div class="row-inline">
            <button type="button" class="button small" disabled=${!person.photos} onClick=${() => onShowTag(person.name)}><${Icon} name="grid" size=${14} /> Photos</button>
            ${!renaming && html`<button type="button" class="button small" onClick=${() => setRenaming(true)}>Rename</button>`}
            <button type="button" class="button small" onClick=${() => actions.setPerson(person.name, false).then(onBack)}>Not a person</button>
          </div>
        </div>
      </header>

      <div class="segmented tabs">
        <button type="button" class=${tab === 'review' ? 'on' : ''} onClick=${() => setTab('review')}>To review <span class="count">${person.suggested.length}</span></button>
        <button type="button" class=${tab === 'confirmed' ? 'on' : ''} onClick=${() => setTab('confirmed')}>Confirmed <span class="count">${person.named.length}</span></button>
      </div>

      ${faces.length === 0
        ? html`<div class="empty small"><p class="muted">${tab === 'review' ? 'Nothing to review' : 'No confirmed faces'}</p></div>`
        : html`<div class="face-grid">${faces.map((f) => html`<${FaceTile} key=${fkey(f)} face=${tab === 'review' ? f : { ...f, confidence: null }} selected=${sel.has(f)} cover=${tab === 'confirmed' && isCover(f)} onToggle=${() => sel.toggle(f)} onOpen=${() => actions.openPhoto(f.key)} />`)}</div>`}

      ${faces.length > 0 && html`
        <div class="action-bar">
          <span class="muted">${chosen.length ? `${chosen.length} selected` : `${faces.length} faces`}</span>
          <button type="button" class="button small" onClick=${() => (chosen.length === faces.length ? sel.clear() : sel.set(faces))}>${chosen.length === faces.length ? 'Select none' : 'Select all'}</button>
          <span class="spacer" />
          ${tab === 'review' && html`
            <button type="button" class="button small" disabled=${!chosen.length} onClick=${() => label(chosen, 'reject', person.name, `Marked ${plural(chosen.length, 'face')} as not ${person.name}`)}>Not ${person.name}</button>
            <button type="button" class="button small primary" disabled=${!chosen.length} onClick=${() => label(chosen, 'name', person.name, `Confirmed ${plural(chosen.length, 'face')} as ${person.name}`)}><${Icon} name="check" size=${14} /> Confirm${chosen.length ? ` ${chosen.length}` : ''}</button>`}
          ${tab === 'confirmed' && html`
            <button type="button" class="button small" disabled=${chosen.length !== 1} onClick=${() => api.personCover(person.name, chosen[0]).then((r) => { actions.remember(`Cover set for ${person.name}`, r.undo); sel.clear(); reload(); })}><${Icon} name="star" size=${14} /> Set as cover</button>
            <button type="button" class="button small" disabled=${!chosen.length} onClick=${() => label(chosen, 'clear', null, `Removed ${person.name} from ${plural(chosen.length, 'face')}`)}>Remove name</button>
            <span class="move-to">
              <${NameInput} value=${moveTo} onChange=${setMoveTo} options=${others} placeholder="Move to…" />
              <button type="button" class="button small" disabled=${!chosen.length || !moveTo.trim()} onClick=${() => { const to = moveTo.trim(); setMoveTo(''); label(chosen, 'name', to, `Moved ${plural(chosen.length, 'face')} to ${to}`); }}>Move</button>
            </span>`}
        </div>`}
    </div>
  `;
}

function FaceGroup({ group, people, onName, onIgnore, actions }) {
  const sel = useSelection();
  const [name, setName] = useState('');
  useEffect(() => sel.set(group.faces), [group.id, group.faces.length]);
  const chosen = sel.pick(group.faces);
  return html`
    <section class="setting-card face-group">
      <div class="face-grid">
        ${group.faces.map((f) => html`<${FaceTile} key=${fkey(f)} face=${f} selected=${sel.has(f)} onToggle=${() => sel.toggle(f)} onOpen=${() => actions.openPhoto(f.key)} />`)}
      </div>
      <div class="action-bar inline">
        <span class="muted">${chosen.length} of ${group.faces.length}</span>
        <span class="spacer" />
        <button type="button" class="button small" disabled=${!chosen.length} onClick=${() => onIgnore(chosen)}>Not a person</button>
        <${NameInput} value=${name} onChange=${setName} options=${people} placeholder="Name" onSubmit=${(n) => { if (chosen.length) { onName(chosen, n); setName(''); } }} />
        <button type="button" class="button small primary" disabled=${!chosen.length || !name.trim()} onClick=${() => { onName(chosen, name.trim()); setName(''); }}>Save</button>
      </div>
    </section>`;
}

export function PeopleView({ actions, onShowTag, version, ai, assets, person }) {
  const [data, setData] = useState(null);
  // Faces already scanned still show without the model; it's needed for new photos.
  const missingModel = needed(assets, 'people');
  const lock = missingModel && !(ai?.faceStats?.scanned > 0) ? missingModel : null;
  const load = () => api.people().then(setData).catch((e) => actions.toast(e.message, 'error'));
  useEffect(() => {
    if (lock) return undefined;
    const t = setTimeout(load, data ? 400 : 0);
    return () => clearTimeout(t);
  }, [version, Boolean(lock)]);

  // A /people/:name that isn't a person (any more): fall back to the list. Checked on fresh data only,
  // so a just-renamed person isn't dropped before the list reloads.
  useEffect(() => {
    if (data && person && !data.people.some((p) => p.name.toLowerCase() === person.toLowerCase())) actions.clearMissingPerson();
  }, [data]);

  if (lock) return html`<div class="pane-scroll"><div class="view-head"><h2>People</h2></div><${Gate} asset=${lock} title="People" toast=${actions.toast} /></div>`;
  if (!data) return html`<div class="pane-scroll"><span class="spinner" /></div>`;
  const scanning = ai?.job?.action === 'scanFaces' ? ai.job : null;
  const names = data.people.map((p) => p.name);
  const current = person && data.people.find((p) => p.name.toLowerCase() === person.toLowerCase());
  if (current) return html`<${PersonDetail} person=${current} people=${data.people} actions=${actions} onBack=${() => actions.openPerson(null)} onShowTag=${onShowTag} reload=${load} />`;

  const label = async (faces, action, name, text) => {
    await actions.labelFaces(faces, action, name, text);
    load();
  };

  return html`
    <div class="pane-scroll">
      <div class="view-head">
        <h2>People</h2>
        <p class="muted">${plural(data.people.length, 'person', 'people')} · ${plural(data.unnamed, 'unnamed face')}</p>
        ${missingModel && html`<${NeedsDownload} assets=${[missingModel]} lead="New photos need" toast=${actions.toast} />`}
        ${scanning && html`<${Progress} label="Scanning for faces" done=${scanning.done} total=${scanning.total} onCancel=${() => api.cancelAi()} />`}
        ${!scanning && !missingModel && ai?.faceStats && ai.faceStats.scanned < ai.faceStats.total && html`<div class="row-actions">
          <span class="muted">${plural(ai.faceStats.total - ai.faceStats.scanned, 'photo')} not scanned</span>
          <button type="button" class="button small primary" onClick=${() => api.runJob('scanFaces').catch((e) => actions.toast(e.message, 'error'))}>Scan</button>
        </div>`}
      </div>
      <div class="people-grid">
        ${data.people.map((p) => {
          const cover = p.cover || p.suggested[0];
          return html`<a class="person-card" key=${p.name} ...${actions.personLink(p.name)}>
            ${cover ? html`<img src=${faceUrl(cover)} alt="" loading="lazy" />` : html`<span class="person-blank"><${Icon} name="person" size=${28} /></span>`}
            <strong>${p.name}</strong>
            <span class="muted">${plural(p.photos, 'photo')}</span>
            ${p.suggested.length > 0 && html`<span class="pill-new">${p.suggested.length} to review</span>`}
          </a>`;
        })}
      </div>
      ${data.groups.length > 0 && html`
        <h3 class="section-title">Unnamed faces</h3>
        ${data.groups.slice(0, 30).map((g) => html`<${FaceGroup} key=${g.id} group=${g} people=${names} actions=${actions}
          onName=${(faces, name) => label(faces, 'name', name, `Named ${plural(faces.length, 'face')} ${name}`)}
          onIgnore=${(faces) => label(faces, 'ignore', null, `Marked ${plural(faces.length, 'face')} as not a person`)} />`)}`}
    </div>
  `;
}

// --- Similar shots ---------------------------------------------------------------------------

export function BurstsView({ photosByKey, actions, onSelect, ai, assets }) {
  const [groups, setGroups] = useState(null);
  const missingModel = needed(assets, 'similar');
  const lock = missingModel && !(ai?.indexSize > 0) ? missingModel : null;
  const indexing = ai?.job?.action === 'buildContentIndex' ? ai.job : null;
  const version = lock ? 'locked' : indexing ? 'indexing' : `${ai?.indexSize || 0}:${ai?.indexBroken ? 1 : 0}`;
  useEffect(() => {
    if (lock || indexing) return undefined;
    const t = setTimeout(() => api.bursts().then((r) => setGroups(r.groups)).catch((e) => actions.toast(e.message, 'error')), groups ? 600 : 0);
    return () => clearTimeout(t);
  }, [version]);
  if (lock) return html`<div class="pane-scroll"><div class="view-head"><h2>Similar shots</h2></div><${Gate} asset=${lock} title="Similar shots" toast=${actions.toast} /></div>`;
  if (indexing) return html`<div class="pane-scroll"><div class="view-head"><h2>Similar shots</h2><${Progress} label="Indexing photos" done=${indexing.done} total=${indexing.total} onCancel=${() => api.cancelAi()} /></div></div>`;
  if (!groups) return html`<div class="pane-scroll"><p class="muted">Finding similar shots…</p></div>`;
  const live = groups.map((g) => g.map((k) => photosByKey.get(k)).filter(Boolean)).filter((g) => g.length > 1);
  return html`
    <div class="pane-scroll">
      <div class="view-head">
        <h2>Similar shots</h2>
        <p class="muted">${plural(live.length, 'group')}</p>
        ${missingModel && html`<${NeedsDownload} assets=${[missingModel]} lead="New photos need" toast=${actions.toast} />`}
        ${live.length === 0 && html`<div class="empty small"><p class="muted">No similar shots</p></div>`}
      </div>
      ${live.map((g) => html`
        <section class="card burst" key=${g[0].key}>
          <div class="burst-row">
            ${g.map((p) => html`
              <button type="button" class="burst-photo flag-${p.flag || 'none'}" key=${p.key} title="Pick" onClick=${() => actions.flag([p.key], 'pick', 'Picked')} onDblClick=${() => actions.openLightbox(p.key)}>
                <img src=${p.thumb} alt="" loading="lazy" />
                <span class="burst-label">${p.flag === 'pick' ? 'Pick' : p.flag === 'reject' ? 'Reject' : p.name}</span>
              </button>`)}
          </div>
          <div class="row-actions"><span class="muted">${albumLabel(g[0].album)} · ${g[0].date} ${g[0].time}</span><span class="spacer" /><button type="button" class="button small" onClick=${()=>actions.work(g.length>2?'Survey':'Compare',g[0].key,'Adjust',g.map(p=>p.key))}>${g.length>2?'Survey':'Compare'}</button><button class="button small" disabled=${g.filter(p=>p.flag==='pick').length!==1} onClick=${() => actions.keepBest(g.find(p=>p.flag==='pick').key,g.map(p=>p.key))}>Keep only pick</button><button type="button" class="button small" onClick=${() => onSelect(g.map((p) => p.key))}>Select</button></div>
        </section>`)}
    </div>
  `;
}

// --- Settings ------------------------------------------------------------------------------------

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

export function Status({ tone = 'off', children }) {
  return html`<span class="status status-${tone}">${children}</span>`;
}

export function Row({ title, value, children }) {
  return html`<div class="setting-row">
    <div class="setting-text"><span class="setting-title">${title}</span>${value != null && html`<span class="setting-value">${value}</span>`}</div>
    <div class="setting-control">${children}</div>
  </div>`;
}

export function Group({ title, children }) {
  return html`<section class="setting-group">${title && html`<h3>${title}</h3>`}<div class="setting-card">${children}</div></section>`;
}

function Progress({ done, total, onCancel, label }) {
  return html`<span class="progress-inline">
    ${label && html`<span>${label}</span>`}
    <progress max=${total || 1} value=${done || 0} />
    <span class="muted">${done || 0} / ${total || 0}</span>
    ${onCancel && html`<button type="button" class="button small" onClick=${onCancel}>Cancel</button>`}
  </span>`;
}

function Segmented({ value, options, onChange }) {
  return html`<div class="segmented">${options.map(([v, label]) => html`<button type="button" key=${v} class=${value === v ? 'on' : ''} onClick=${() => onChange(v)}>${label}</button>`)}</div>`;
}

function ZonePicker({ zones, onChange, config }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const [draft, setDraft] = useState({ name: 'Home', radiusKm: 0.5, mode: 'hide' });
  const [point, setPoint] = useState(null);
  useEffect(() => {
    map.current = L.map(el.current);
    L.tileLayer(config.map.tiles, { maxZoom: 19, attribution: config.map.attribution }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.setView(zones[0] ? [zones[0].lat, zones[0].lng] : [51.5, -0.12], zones[0] ? 12 : 5);
    map.current.on('click', (e) => setPoint({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }));
    return () => map.current.remove();
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    for (const z of zones) L.circle([z.lat, z.lng], { radius: z.radiusKm * 1000, color: '#c4372b' }).bindTooltip(z.name).addTo(layer.current);
    if (point) L.circle([point.lat, point.lng], { radius: draft.radiusKm * 1000, color: '#2f6fde', dashArray: '4' }).addTo(layer.current);
  }, [JSON.stringify(zones), JSON.stringify(point), draft.radiusKm]);
  return html`
    ${zones.map((z) => html`<${Row} key=${z.id} title=${z.name} value=${`${z.radiusKm} km · ${z.mode === 'coarse' ? 'location rounded' : 'location hidden'}`}>
      <button type="button" class="button small" onClick=${() => onChange(zones.filter((x) => x.id !== z.id))}>Remove</button>
    <//>`)}
    <div class="zone-map" ref=${el} />
    <div class="setting-form">
      <input class="control" value=${draft.name} onInput=${(e) => setDraft({ ...draft, name: e.currentTarget.value })} placeholder="Name" aria-label="Zone name" />
      <label class="inline-label">Radius <input class="control narrow" type="number" min="0.1" max="20" step="0.1" value=${draft.radiusKm} onInput=${(e) => setDraft({ ...draft, radiusKm: Number(e.currentTarget.value) })} /> km</label>
      <${Segmented} value=${draft.mode} options=${[['hide', 'Hide location'], ['coarse', 'Round to 1 km']]} onChange=${(mode) => setDraft({ ...draft, mode })} />
      <button type="button" class="button small primary" disabled=${!point || !draft.name} onClick=${() => { onChange([...zones, { id: Date.now().toString(36), ...draft, ...point }]); setPoint(null); }}>Add zone</button>
    </div>
  `;
}

export const SETTINGS_SECTIONS = [
  ['importing', 'Importing', 'upload'],
  ['privacy', 'Privacy', 'eyeOff'],
  ['backup', 'Backup', 'copy'],
  ['storage', 'Storage', 'layers'],
  ['site', 'Site theme', 'grid'],
  ['recognition', 'Faces & similarity', 'person'],
  ['search', 'Search & places', 'search'],
  ['downloads', 'Downloads', 'download'],
  ['project', 'Project', 'folder'],
];

const count = (n) => Number(n || 0).toLocaleString('en-GB');

/** A small sample of a theme: its wall/paper, title type and a row of your photos framed its way. */
// Load a theme's fonts from the site's public folder (served at /media/) for its sample.
const loadedFonts = new Set();
function useThemeFonts(fonts = []) {
  useEffect(() => {
    if (typeof FontFace === 'undefined') return;
    for (const font of fonts) {
      if (!font.file || loadedFonts.has(font.file)) continue;
      loadedFonts.add(font.file);
      const face = new FontFace(font.family, `url(/media${font.file})`, { style: font.style || 'normal', weight: font.weight || '400' });
      face.load().then((f) => document.fonts.add(f)).catch(() => loadedFonts.delete(font.file));
    }
  }, [fonts]);
}

function ThemeSample({ theme, photos, siteName }) {
  const p = theme.preview || {};
  useThemeFonts(theme.fonts);
  const tone = p.ambient && photos[0]?.colors?.[0];
  const background = tone ? `color-mix(in oklab, ${tone} 26%, ${p.paper})` : p.paper;
  return html`
    <div class="theme-sample frame-${p.frame || 'plain'}" style=${{ background, color: p.ink, fontFamily: p.font }}>
      <div class="theme-sample-head">
        <span>${siteName || 'Your photographs'}</span>
        <span class="theme-sample-nav" style=${{ color: p.accent }}>All · Map</span>
      </div>
      ${p.titleFont && html`<div class="theme-sample-title" style=${{ fontFamily: p.titleFont, fontStyle: p.titleStyle || 'normal' }}>${photos.find((photo) => photo.description)?.description || 'Untitled'}</div>`}
      <div class="theme-sample-row">
        ${photos.slice(0, 4).map((photo) => html`
          <span key=${photo.key} class="theme-sample-print" style=${{ flexGrow: (photo.width || 3) / (photo.height || 2), aspectRatio: `${photo.width || 3} / ${photo.height || 2}` }}>
            <img src=${photo.thumb} alt="" loading="lazy" />
          </span>`)}
      </div>
    </div>`;
}

/** Settings → Site theme: the owner picks how the public site looks. */
function ThemesView({ themes, current, photos, siteUrl, siteName, actions }) {
  const chosen = current || themes[0]?.id;
  const sample = useMemo(() => {
    const picked = photos.filter((p) => p.flag === 'pick');
    return (picked.length >= 4 ? picked : [...picked, ...photos.filter((p) => p.flag !== 'pick')]).slice(0, 4);
  }, [photos]);
  const choose = (theme) => api.setSiteTheme(theme.id)
    .then((r) => {
      actions.remember(`Site theme: ${theme.name}`, r.undo);
      actions.toast(`The site now uses ${theme.name}. Publish to put it live.`);
    })
    .catch((e) => actions.toast(e.message, 'error'));
  if (!themes.length) {
    return html`<p class="muted">This site doesn't list any themes. Add them as <code>site.themes</code> in lusil.config.mjs.</p>`;
  }
  return html`
    <p class="muted theme-intro">Every page of the site is built in the theme chosen here. It's saved with your other Studio data, so Publish puts it live.</p>
    <div class="theme-grid">
      ${themes.map((theme) => html`
        <section key=${theme.id} class="theme-card ${theme.id === chosen ? 'chosen' : ''}">
          <${ThemeSample} theme=${theme} photos=${sample} siteName=${siteName} />
          <div class="theme-text">
            <h3>${theme.name}${theme.id === chosen && html` <${Status} tone="on">In use<//>`}</h3>
            <p>${theme.description}</p>
          </div>
          <div class="theme-actions">
            ${theme.id !== chosen && html`<button type="button" class="button small primary" onClick=${() => choose(theme)}>Use this theme</button>`}
            ${siteUrl && html`<a class="button small" href=${`${siteUrl.replace(/\/$/, '')}/?theme=${encodeURIComponent(theme.id)}`} target="_blank" rel="noreferrer" title="Opens your dev server (npm run dev) in this theme">Preview on site</a>`}
          </div>
        </section>`)}
    </div>`;
}

function backupSummary(backup) {
  const { running, configured, folderError, lastRun, pending } = backup;
  if (running) return 'Backup in progress…';
  if (!configured) return 'No backup destination set in Studio.';
  if (folderError) return folderError;
  if (!lastRun) return 'Destination saved. Run your first backup when you’re ready.';
  if (!lastRun.ok) return `Backup failed on ${when(lastRun.at)}. ${lastRun.error || 'Check the backup log.'}`;
  if (pending?.count) return `${plural(pending.count, 'file')} to copy (${formatBytes(pending.bytes)}). Last backup ${when(lastRun.at)}.`;
  if (backup.type === 'command') return `Command finished on ${when(lastRun.at)}. Check the copies at your destination.`;
  return `Last backup ${when(lastRun.at)}. No changes detected.`;
}

function BackupView({ backup, draft, setDraft, actions, xmp, save }) {
  const folder = draft.type === 'folder';
  const dirty = draft.type !== backup.type || (folder
    ? draft.target.trim() !== backup.target || draft.includeData !== backup.includeData
    : draft.command.trim() !== backup.command);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const update = (patch) => { setError(''); setDraft({ ...draft, ...patch }); };
  async function submit(event) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.saveSettings('backup', draft);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  return html`
    <h2>Backup</h2>
    <p class="settings-intro">Keep a second copy of your original photos. Publishing your gallery only shares the web versions. Run a backup after importing photos or editing their details.</p>
    <${Group} title="Where to save your backup">
      <form class="backup-form" onSubmit=${submit}>
        <fieldset disabled=${saving || backup.running}>
          <${Segmented} value=${draft.type} options=${[['folder', 'Folder'], ['command', 'Command (advanced)']]} onChange=${(type) => update({ type })} />
          ${folder ? html`
            <label class="backup-field">Backup folder
              <span class="setting-value">Create a private folder on an external drive or in a synced cloud folder. Paste its full path here.</span>
              <input class="control" required value=${draft.target} placeholder="/Volumes/Photos/Lusil Backup" onInput=${(e) => update({ target: e.currentTarget.value })} />
            </label>
            <label class="backup-choice">
              <input type="checkbox" checked=${draft.includeData} onChange=${(e) => update({ includeData: e.currentTarget.checked })} />
              <span>Include gallery edits and tags<span class="setting-value">Also copies ratings and face labels, if present. Keep these files private.</span></span>
            </label>
            <span class="setting-value">Studio copies new and changed files. Removing a photo from your gallery leaves its backup in place.</span>`
          : html`
            <label class="backup-field">Backup command
              <span class="setting-value">Use this only if you already run a backup tool. Studio runs your shell command exactly as entered. Include the data folder yourself if you want to copy edits.</span>
              <input required class="control mono" value=${draft.command} placeholder='rclone copy "{originals}" remote:photos' onInput=${(e) => update({ command: e.currentTarget.value })} />
            </label>
            <span class="setting-value">Available paths: <code>{originals}</code>, <code>{data}</code> and <code>{root}</code>. Quote paths that may contain spaces.</span>`}
          ${error && html`<span class="error-text" role="alert">${error}</span>`}
          ${(dirty || !backup.configured || backup.folderError) && html`<button class="button primary" type="submit" disabled=${!(folder ? draft.target : draft.command).trim()}>Save destination</button>`}
        </fieldset>
      </form>
      ${backup.configured && !dirty && html`
        <${Row} title=${backup.running ? 'Backing up…' : 'Manual backup'} value=${backupSummary(backup)}>
          ${!backup.folderError && html`<button type="button" class="button primary" disabled=${backup.running} onClick=${() => api.runBackup().catch((e) => setError(e.message))}>Back up now</button>`}
        <//>
        ${backup.log.length > 0 && html`<details class="settings-details"><summary>Backup log</summary><pre class="log">${backup.log.join('\n')}</pre></details>`}`}
    <//>
    <details class="setting-group settings-details">
      <summary>Use photo details in other apps (XMP)</summary>
      <p class="setting-value">Optional. Studio writes a separate .xmp file beside each original. These files can contain captions, ratings, names and locations. Folder backups include them even if you leave gallery edits unchecked.</p>
      <${Row} title="Update XMP files when I edit photos">
        <label class="switch"><input type="checkbox" aria-label="Update XMP files automatically" checked=${xmp.auto} onChange=${(e) => save('xmp', { auto: e.currentTarget.checked })} /><span /></label>
      <//>
      <button type="button" class="button small" onClick=${async () => {
        try {
          const r = await api.writeXmp({ all: true });
          actions.toast(`Wrote ${plural(r.written, 'sidecar')}`);
        } catch (e) { actions.toast(e.message, 'error'); }
      }}>Write XMP files for all photos</button>
    </details>`;
}

function StorageView({ storage, onRefresh, backupLink, backup }) {
  const { deploy, repo, published, originals } = storage;
  const types = Object.entries(published.byType).sort((a, b) => b[1].bytes - a[1].bytes);
  const nearLimit = deploy.used >= deploy.limit * 0.85;
  return html`
    <p class="settings-intro">See how much space your photos use and whether your gallery is approaching its hosting limits. These estimates use your project settings. Studio doesn’t check your hosting account.</p>
    <${Group} title="On this computer">
      <${Row} title="Originals folder" value=${`${formatBytes(originals.bytes)} across ${plural(originals.files, 'file')}. ${originals.files ? backupSummary(backup) : 'Import photos to start your library.'}`}>
        ${(originals.files > 0 || backup.configured) && html`<a class="button small" ...${backupLink}>${backup.configured ? 'Review backup' : 'Set up backup'}</a>`}
      <//>
      <${Row} title="Web images" value=${`${formatBytes(published.bytes)} across ${plural(published.files, 'file')} for ${plural(storage.photos, 'photo')}. Each photo can have several sizes and formats.`} />
      ${types.length > 0 && html`<details class="settings-details"><summary>Show image formats</summary>
        ${types.map(([type, t]) => html`<${Row} key=${type} title=${type.toUpperCase()} value=${`${plural(t.files, 'file')} · ${formatBytes(t.bytes)}`} />`)}
      </details>`}
    <//>
    <${Group} title="Website capacity">
      <${Row} title=${deploy.used >= deploy.limit ? 'Estimated file limit reached' : storage.photos ? `Room for about ${count(deploy.photosLeft)} more photos` : 'Estimated website files'}
        value=${`${count(deploy.used)} of ${count(deploy.limit)} files. ${nearLimit ? 'Check your host’s file limit before publishing more photos.' : 'No action needed.'}`}>
        <meter min="0" max=${deploy.limit} value=${deploy.used} low=${deploy.limit * 0.7} high=${deploy.limit * 0.85} optimum="0" aria-label="Estimated website files" />
      <//>
      <details class="settings-details"><summary>How Studio estimates capacity</summary>
        <p class="setting-value">Studio counts website images and photo pages, plus about ${count(deploy.otherFiles)} other files such as tag pages and stylesheets. ${storage.photos ? `The estimate allows ${plural(deploy.filesPerPhoto, 'file')} per additional photo.` : 'Add a photo to estimate how many more will fit.'} Adjust the limits in lusil.config.mjs if your hosting plan differs.</p>
      </details>
      ${repo.bytes != null && html`<${Row} title="Git history" value=${`${formatBytes(repo.bytes)} of a ${formatBytes(repo.limit)} project guideline. ${repo.bytes >= repo.limit * 0.8 ? 'Review large files before your next push.' : 'This includes previous versions of tracked files.'}`}>
        <meter min="0" max=${repo.limit} value=${repo.bytes} low=${repo.limit * 0.6} high=${repo.limit * 0.8} optimum="0" aria-label="Git history size" />
      <//>`}
    <//>
    <div class="storage-refresh setting-value">Measured at ${new Date(storage.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}<button type="button" class="button small" onClick=${onRefresh}>Refresh</button></div>
  `;
}

export function SettingsView({ section: routeSection, services, ai, photos, config, actions, photosByKey, siteTheme }) {
  // /settings/:section, or the last section opened.
  const section = routeSection || storageGet('settingsSection', 'importing');
  useEffect(() => storageSet('settingsSection', section), [section]);
  const save = (key, value) => api.saveSettings(key, value).catch((e) => actions.toast(e.message, 'error'));
  const run = (action) => api.runJob(action).catch((e) => actions.toast(e.message, 'error'));
  const { privacy, watch, watchSettings, backup, xmp, phone, places, clip, assets = [] } = services;
  const lockFaces = needed(assets, 'faces');
  const lockSimilar = needed(assets, 'similar');
  const lockClip = needed(assets, 'describe');
  const lockPlaces = needed(assets, 'places');
  const missing = missingRecommended(assets);
  const [audit, setAudit] = useState(null);
  const [folder, setFolder] = useState({ path: '', album: 'auto', after: 'leave', importExisting: false });
  const [backupDraft, setBackupDraft] = useState({ type: backup.type, target: backup.target || '', command: backup.command || '', includeData: backup.includeData });
  const stats = ai.faceStats || { scanned: 0, total: photos.length, faces: 0, named: 0, people: 0 };
  const job = ai.job;
  const unanalysed = photos.filter((p) => !p.analysed).length;
  const [storage, setStorage] = useState(null);
  const measureStorage = () => api.storage().then(setStorage).catch((e) => actions.toast(e.message, 'error'));
  useEffect(() => { measureStorage(); }, [photos.length, section === 'storage']);
  const storageWarn = storage && (
    storage.deploy.used / storage.deploy.limit >= 0.85 ||
    (storage.repo.bytes || 0) / storage.repo.limit >= 0.8
  );

  const badge = {
    importing: watch.folders.length || phone.running ? ['on', 'On'] : null,
    privacy: privacy.zones.length ? ['on', `${privacy.zones.length}`] : null,
    backup: backup.running ? ['on', 'Busy'] : backup.folderError || backup.lastRun?.ok === false ? ['warn', 'Check']
      : backup.pending?.count ? ['warn', count(backup.pending.count)] : null,
    recognition: !lockFaces && !lockSimilar && (ai.indexBroken || stats.scanned < stats.total) ? ['warn', '!'] : null,
    search: clip.state === 'ready' ? ['on', 'On'] : null,
    downloads: missing.length ? ['warn', `${missing.length}`] : null,
    storage: storageWarn ? ['warn', '!'] : null,
  };

  return html`
    <div class="settings-layout">
      <label class="section-picker">Settings
        <select class="control" value=${section} onChange=${(e) => actions.selectSettings(e.currentTarget.value)}>
          ${SETTINGS_SECTIONS.map(([id, label]) => html`<option value=${id}>${label}${badge[id] ? ' · ' + badge[id][1] : ''}</option>`)}
        </select>
      </label>
      <nav class="settings-nav">
        <h2>Settings</h2>
        ${SETTINGS_SECTIONS.map(([id, label, icon]) => html`
          <a key=${id} class="nav ${section === id ? 'active' : ''}" aria-current=${section === id ? 'page' : undefined} ...${actions.settingsLink(id)}>
            <span class="nav-label"><${Icon} name=${icon} size=${15} />${label}</span>
            ${badge[id] && html`<${Status} tone=${badge[id][0]}>${badge[id][1]}<//>`}
          </a>`)}
      </nav>
      <div class="settings-main" key=${section}>
        ${section === 'importing' && html`
          <h2>Importing</h2>
          <${Group} title="Watch folders">
            ${watch.folders.map((f) => html`<${Row} key=${f.id} title=${f.path} value=${f.error ? html`<span class="error-text">${f.error}</span>` : `${f.album === 'auto' ? 'New album per batch' : f.album === '@folder' ? 'Use folder name' : albumLabel(f.album)} · ${f.counts.imported || 0} imported${f.counts.duplicate ? ` · ${f.counts.duplicate} duplicates` : ''}`}>
              <${Status} tone=${f.error ? 'warn' : 'on'}>${f.error ? 'Missing' : 'Watching'}<//>
              <button type="button" class="button small" onClick=${() => save('watch', { folders: watchSettings.folders.filter((x) => x.id !== f.id) })}>Remove</button>
            <//>`)}
            <div class="setting-form">
              <input class="control grow" value=${folder.path} placeholder="Folder path" onInput=${(e) => setFolder({ ...folder, path: e.currentTarget.value })} aria-label="Folder path" />
              <select class="control" value=${folder.album} onChange=${(e) => setFolder({ ...folder, album: e.currentTarget.value })} aria-label="Album">
                <option value="auto">New album per batch</option><option value="@folder">Use folder name</option>
                ${services.albums?.map((a) => html`<option value=${a.id}>${a.title || albumLabel(a.id)}</option>`)}
              </select>
              <select class="control" value=${folder.after} onChange=${(e) => setFolder({ ...folder, after: e.currentTarget.value })} aria-label="After import">
                <option value="leave">Leave files</option>
                <option value="move">Move to “Imported”</option>
              </select>
              <label class="check"><input type="checkbox" checked=${folder.importExisting} onChange=${(e) => setFolder({ ...folder, importExisting: e.currentTarget.checked })} /> Include existing photos</label>
              <button type="button" class="button small primary" disabled=${!folder.path.trim()} onClick=${() => { save('watch', { folders: [...watchSettings.folders, { id: Date.now().toString(36), enabled: true, ...folder, path: folder.path.trim() }] }); setFolder({ path: '', album: 'auto', after: 'leave', importExisting: false }); }}>Add folder</button>
            </div>
          <//>
          <${Group} title="Phone upload">
            <${Row} title="Status" value=${phone.running ? `${plural(phone.uploads, 'photo')} received · until ${new Date(phone.expiresAt).toLocaleTimeString()}` : null}>
              <${Status} tone=${phone.running ? 'on' : 'off'}>${phone.running ? 'On' : 'Off'}<//>
              ${phone.running
                ? html`<button type="button" class="button small" onClick=${() => api.stopPhone()}>Turn off</button>`
                : html`<button type="button" class="button small primary" onClick=${() => api.startPhone().catch((e) => actions.toast(e.message, 'error'))}>Turn on</button>`}
            <//>
            ${phone.running && html`<div class="phone-box"><span class="qr" dangerouslySetInnerHTML=${{ __html: phone.qr }} /><code class="mono">${phone.url}</code></div>`}
          <//>`}

        ${section === 'privacy' && html`
          <h2>Privacy</h2>
          <${Group} title="Privacy zones">
            <${ZonePicker} zones=${privacy.zones} config=${config} onChange=${(zones) => save('privacy', { zones })} />
          <//>
          <${Group} title="GPS in published images">
            <${Row} title="Remove GPS">
              <${Segmented} value=${privacy.stripGpsFromFiles} options=${[['zones', 'Inside zones'], ['all', 'Always'], ['off', 'Never']]} onChange=${(v) => save('privacy', { stripGpsFromFiles: v })} />
            <//>
            <${Row} title="Published photos" value=${audit == null ? null : audit.length ? plural(audit.length, 'photo') + ' to fix' : 'All good'}>
              <button type="button" class="button small" onClick=${async () => setAudit((await api.privacyAudit()).issues)}>Check</button>
              ${audit?.length > 0 && html`<button type="button" class="button small primary" onClick=${async () => { const r = await api.privacyApply(audit.map((a) => a.key)); actions.toast(`Fixed ${plural(r.fixed, 'photo')}`); setAudit(null); }}>Fix ${audit.length}</button>`}
            <//>
            ${audit?.length > 0 && html`<div class="thumb-strip">${audit.slice(0, 60).map((a) => photosByKey.get(a.key) && html`<img key=${a.key} src=${photosByKey.get(a.key).thumb} alt="" title=${a.reasons.join(', ')} />`)}</div>`}
          <//>`}

        ${section === 'backup' && html`
          <${BackupView} backup=${backup} draft=${backupDraft} setDraft=${setBackupDraft} actions=${actions} xmp=${xmp} save=${save} />`}

        ${section === 'recognition' && html`
          <h2>Faces & similarity</h2>
          ${ai.message && html`<p class="error-text">${ai.message}</p>`}
          <${Group} title="Faces">
            ${lockFaces
              ? html`<${AssetRow} asset=${lockFaces} toast=${actions.toast} />`
              : html`
                <${Row} title="Scanned" value=${`${stats.scanned} of ${stats.total} photos · ${plural(stats.faces, 'face')} · ${stats.named} named`}>
                  ${job?.action === 'scanFaces'
                    ? html`<${Progress} done=${job.done} total=${job.total} onCancel=${() => api.cancelAi()} />`
                    : html`<${Status} tone=${stats.scanned < stats.total ? 'warn' : 'on'}>${stats.scanned < stats.total ? `${stats.total - stats.scanned} to scan` : 'Up to date'}<//>
                      <button type="button" class="button small ${stats.scanned < stats.total ? 'primary' : ''}" disabled=${Boolean(job) || stats.scanned >= stats.total} onClick=${() => run('scanFaces')}>Scan</button>`}
                <//>
                <${Row} title="People recognised" value=${String(stats.people)} />`}
          <//>
          <${Group} title="Similar photos">
            ${lockSimilar ? html`<${AssetRow} asset=${lockSimilar} toast=${actions.toast} />` : html`
            <${Row} title="Index" value=${`${plural(ai.indexSize || 0, 'photo')} · ${when(ai.files?.contentIndex)}`}>
              ${job?.action === 'buildContentIndex'
                ? html`<${Progress} done=${job.done} total=${job.total} onCancel=${() => api.cancelAi()} />`
                : html`${ai.indexBroken && html`<${Status} tone="warn">Needs re-index<//>`}
                  <button type="button" class="button small ${ai.indexBroken ? 'primary' : ''}" disabled=${Boolean(job)} onClick=${() => run('buildContentIndex')}>Re-index</button>`}
            <//>
            ${unanalysed > 0 && !job && html`<${Row} title="Not analysed" value=${plural(unanalysed, 'photo')}>
              <button type="button" class="button small" onClick=${() => actions.suggest(photos.filter((p) => !p.analysed).map((p) => p.key))}>Analyse</button>
            <//>`}
            <${Row} title="Workers" value=${`${ai.workers || 0} running`}>
              <${Status} tone=${ai.state === 'ready' ? 'on' : ai.state === 'error' ? 'warn' : 'off'}>${{ ready: 'Ready', starting: 'Starting', stopped: 'Stopped', error: 'Error' }[ai.state] || ai.state}<//>
              ${(ai.state === 'stopped' || ai.state === 'error') && html`<button type="button" class="button small" onClick=${() => api.startAi()}>Start</button>`}
            <//>
            ${ai.jobs?.[0] && !job && html`<p class="muted small">Last: ${ai.jobs[0].label.toLowerCase()} · ${ai.jobs[0].state}${ai.jobs[0].seconds != null ? ` in ${ai.jobs[0].seconds}s` : ''}${ai.jobs[0].failed ? html` · <span class="error-text" title=${ai.jobs[0].lastError || ''}>${ai.jobs[0].failed} failed</span>` : ''}</p>`}`}
          <//>`}

        ${section === 'search' && html`
          <h2>Search & places</h2>
          <${Group} title="Describe to search">
            ${lockClip ? html`<${AssetRow} asset=${lockClip} toast=${actions.toast} />` : html`<${Row} title="Image understanding" value=${clip.model}>
              <${Status} tone=${clip.state === 'ready' ? 'on' : clip.state === 'error' ? 'warn' : 'off'}>${{ 'not-installed': 'Not downloaded', stopped: 'Off', loading: 'Loading', ready: 'On', error: 'Error' }[clip.state] || clip.state}<//>
              ${(clip.state === 'stopped' || clip.state === 'error') && html`<button type="button" class="button small" onClick=${() => api.startClip()}>Turn on</button>`}
            <//>`}
            ${clip.state === 'ready' && html`<${Row} title="Indexed" value=${`${clip.indexed} of ${clip.total} photos`}>
              ${clip.queue
                ? html`<${Progress} done=${clip.indexed} total=${clip.total} onCancel=${() => api.cancelClip()} />`
                : clip.indexed < clip.total && html`<button type="button" class="button small primary" onClick=${() => api.indexClip()}>Index</button>`}
            <//>`}
            ${clip.message && html`<p class="error-text">${clip.message}</p>`}
          <//>
          ${(lockPlaces || places.installed) && html`<${Group} title="Place names">
            ${lockPlaces ? html`<${AssetRow} asset=${lockPlaces} toast=${actions.toast} />` : html`<${Row} title="GeoNames" value=${`${places.cities ? `${places.cities.toLocaleString()} places · ` : ''}CC BY 4.0`}>
              <${Status} tone="on">Downloaded<//>
            <//>`}
          <//>`}`}

        ${section === 'site' && html`
          <h2>Site theme</h2>
          <${ThemesView} themes=${config.site?.themes || []} current=${siteTheme} photos=${photos} siteUrl=${config.site?.url} siteName=${config.site?.name} actions=${actions} />`}
        ${section === 'storage' && html`
          <h2>Storage</h2>
          ${!storage ? html`<p class="muted">Measuring…</p>` : html`
            <${StorageView} backup=${backup} storage=${storage} onRefresh=${measureStorage} backupLink=${actions.settingsLink('backup')} />`}`}
        ${section === 'downloads' && html`
          <h2>Downloads</h2>
          <${Group}>
            <${DownloadGroups} assets=${assets} toast=${actions.toast} />
            <details><summary>Individual downloads</summary>${assets.map((a) => html`<${AssetRow} key=${a.id} asset=${a} toast=${actions.toast} />`)}</details>
          <//>`}

        ${section === 'project' && html`
          <h2>Project</h2>
          <${Group}>
            <${Row} title="Pipeline" value=${config.pipeline} />
            <${Row} title="Originals" value=${config.originalsDir} />
            <${Row} title="Site" value=${config.site?.url || '—'} />
            <${Row} title="Albums" value=${config.albums?.naming === 'month' ? 'Named by month' : 'Numbered'} />
          <//>`}
      </div>
    </div>
  `;
}

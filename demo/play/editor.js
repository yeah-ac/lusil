import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Icon, FILTERS, matchesSearch, sortPhotos } from './lib.js';
import { SingleEditor, shortcutSuggestions } from './inspector.js';
import { THEMES } from '../utils/site-themes.mjs';
import { describe } from './search.js';
import { People, sampleFaces, syncSuggestions, label } from './people.js';
import { MapView, place } from './location.js';
import { destinations, resolveBookmark } from './destinations.mjs';
import samples from './samples.json';

const draftKey = 'lusil:play:1';
const publication = 'lusil:preview:1';
function sample(p, i) {
  const coffee = p.slug === 'coffee';
  const paris = p.id.startsWith('paris/');
  const photo = {
    key: p.slug, id: p.id, name: p.slug + '.jpg', album: p.id.split('/')[0],
    small: p.smallFile, full: p.file, colors: p.colors, status: 'published', overridden: [],
    description: p.ImageDescription.split(/ — | · /)[0], keywords: coffee ? ['friends'] : p.Keywords.filter(t => t !== 'Finn'),
    date: p.date, time: p.time, createdAt: p.CreateDate, lat: p.latitude, lng: p.longitude,
    flag: i === 0 ? 'pick' : null, rating: i === 0 ? 5 : 0, analysed: true,
    faces: sampleFaces(p.slug),
    suggestions: {
      content: coffee ? [
        { tag: 'Paris', score: 1, reasons: ['placename'] },
        { tag: 'France', score: 1, reasons: ['placename'] },
        { tag: 'autumn', score: .82, reasons: ['time', 'place'] },
      ] : [],
    },
    ideas: [{ tag: paris ? (coffee ? 'coffee' : 'river') : 'landscape', score: .8, isNew: true }],
  };
  syncSuggestions(photo);
  return photo;
}
// Pairs and sets curated from the eight sample frames.
const similarGroups = [[7,6],[0,3,5],[1,4,2]];
const initialAlbums = [{id:'paris', title:'A weekend in Paris'}, {id:'field-notes', title:'Field Notes'}];
const fresh = () => ({
  title: 'Field Notes', theme: 'original', captions: true, tags: true, pins: false,
  albums: initialAlbums, picks: false, cover: 'coffee', photos: samples.map(sample),
});
function restore() {
  try {
    const draft = { ...fresh(), ...JSON.parse(sessionStorage.getItem(draftKey)) };
    for (const p of draft.photos) {
      if (!['coffee','seine'].includes(p.key) || p.faces.length === 4) continue;
      const previous = p.faces[0];
      p.faces = sampleFaces(p.key);
      if (previous) Object.assign(p.faces[0],{person:previous.person,state:previous.state});
      if (p.key === 'seine' && p.keywords.includes('Finn')) label(p,p.faces[3],'name','Finn');
      syncSuggestions(p);
    }
    return draft;
  }
  catch { return fresh(); }
}

const entryUrl = new URL(location.href);
if (resolveBookmark(entryUrl)) history.replaceState(history.state, '', entryUrl);
const route = entryUrl.searchParams.get('view');
const entry = Object.hasOwn(destinations, route) ? destinations[route] : {};

function App() {
  const [data, set] = useState(restore);
  const [key, select] = useState(() => {
    const album = data.photos.filter(p => p.album === entry.album);
    return entry.photo || album.find(p => p.flag === 'pick')?.key || album[0]?.key || data.cover;
  });
  const [query, search] = useState(entry.query || '');
  const [view, go] = useState(entry.view || 'library');
  const [smart, toggleSmart] = useState(Boolean(entry.query));
  const [sort, sortBy] = useState('newest');
  const [size, resize] = useState(150);
  const [filter, filterBy] = useState('all');
  const [albumId, scope] = useState(entry.album || '');
  const [initialPerson, setInitialPerson] = useState(entry.person);
  useEffect(() => {
    if (!entry.target) return;
    const target = document.querySelector(entry.target);
    if (!target) return;
    const frame = requestAnimationFrame(() => target.scrollIntoView({block:'start'}));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [editing, editAlbum] = useState(null);
  const albumDialog = useRef();
  const settings = view === 'settings';
  const currentAlbum = data.albums.find(a => a.id === albumId);
  function navigate(next, album = '') {
    setInitialPerson(null);
    go(next); scope(album); search(''); filterBy('all');
    document.querySelector('.library')?.scrollTo(0,0);
  }
  function albumForm(album) {
    editAlbum(album || { id: '', title: '' });
    albumDialog.current.showModal();
  }
  function saveAlbum(e) {
    e.preventDefault();
    const title = editing.title.trim();
    if (!title) return;
    const id = editing.id || crypto.randomUUID();
    change(d => {
      if (editing.id) d.albums.find(a => a.id === id).title = title;
      else d.albums.push({ id, title });
    });
    albumDialog.current.close();
    navigate('library', id);
  }
  function reorder(delta) {
    change(d => {
      const i = d.albums.findIndex(a => a.id === albumId);
      d.albums.splice(i + delta, 0, ...d.albums.splice(i, 1));
    });
  }
  const [warning, warn] = useState('');
  const previous = useRef([]);
  const large = useRef();
  const panel = useRef();
  const refs = { tags: useRef(), caption: useRef(), location: useRef() };
  const photos = data.photos;
  const photo = photos.find(p => p.key === key);
  const tags = [...new Set(photos.flatMap(p => p.keywords))].map(name =>
    ({ name, count: photos.filter(p => p.keywords.includes(name)).length, person: photos.some(p=>p.faces.some(f=>f.person===name)) }));
  const visible = photos.filter(p => !p.hidden && (!data.picks || p.flag === 'pick'));
  const cover = visible.find(p => p.key === data.cover) || visible[0];
  const scoped = photos.filter(p => !currentAlbum || p.album === currentAlbum.id);
  const filtered = scoped.filter(FILTERS.find(f => f.id === filter).test);
  const ranked = smart && query.trim();
  const results = ranked ? describe(filtered, query) :
    sortPhotos(filtered.filter(p => matchesSearch(p, query)), sort);
  const groups = ranked || currentAlbum || sort !== 'newest' ? [{ title:'', items:results }] :
    data.albums.map(a => ({ title:a.title, items:results.filter(p => p.album === a.id) }));
  const albumIndex = data.albums.indexOf(currentAlbum);
  const nav = (id, icon, title, count) => html`<button class=${'nav '+(view === id && !currentAlbum ? 'active' : '')}
    onClick=${() => navigate(id)}><span class="nav-label"><${Icon} name=${icon} size=${15}/>${title}</span>
    <span class="count">${count}</span></button>`;
  function keepBest(group, winner) {
    update(group.map(p => p.key), p => { p.flag = p.key === winner.key ? 'pick' : 'reject'; });
    select(winner.key);
  }

  useEffect(() => {
    try { sessionStorage.setItem(draftKey, JSON.stringify(data)); }
    catch { warn('Enable tab storage to save and preview your gallery.'); }
  }, [data]);

  function change(fn) {
    set(old => {
      previous.current = [...previous.current.slice(-29), old];
      const next = structuredClone(old);
      fn(next);
      return next;
    });
  }
  function update(keys, fn) {
    change(d => d.photos.filter(p => keys.includes(p.key)).forEach(p => {
      fn(p);
      p.status = 'modified';
    }));
  }
  function removeIdeas(p, names) {
    for (const kind of ['face', 'content']) {
      p.suggestions[kind] = p.suggestions[kind].filter(i => !names.includes(i.tag));
    }
    p.ideas = p.ideas.filter(i => !names.includes(i.tag));
  }
  function applyFaces(list,action,name) {
    change(d => {
      for (const p of d.photos) {
        for (const f of list) {
          const face = p.faces[f.group];
          if (!face) continue;
          if (p.key === f.key) {
            label(p,face,action,name);
            p.status = 'modified';
          } else if (action === 'name' && f.state === 'unknown' && face.state === 'unknown' && !face.reviewed) {
            // Use only paired sample crops. Never reinstate a declined match.
            face.person = name.trim();
            face.state = 'suggested';
            syncSuggestions(p);
          }
        }
      }
    });
  }
  function choose(id) {
    select(id);
    go('library');
    panel.current.scrollTop = 0;
    if (matchMedia('(max-width: 760px)').matches) panel.current.scrollIntoView();
  }
  const actions = {
    edit: (keys, op) => update(keys, p => {
      switch (op.type) {
        case 'setDescription': p.description = op.value.trim(); break;
        case 'setHidden': p.hidden = op.value; break;
        case 'addTags':
          for (const f of p.faces) if (f.state === 'suggested' && op.tags.includes(f.person)) label(p,f,'name',f.person);
          p.keywords = [...new Set([...p.keywords, ...op.tags])];
          removeIdeas(p, op.tags);
          break;
        case 'removeTags':
          for (const f of p.faces) if (op.tags.includes(f.person)) label(p,f,'clear');
          p.keywords = p.keywords.filter(t => !op.tags.includes(t));
          break;
        case 'clearLocation':
          p.lat = p.lng = null;
          p.suggestions.content = [];
          break;
        case 'setLocation':
          p.lat = op.lat; p.lng = op.lng;
          p.suggestions.content = place(p.lat,p.lng).split(', ').filter(tag => /^[A-Z]/.test(tag) && !p.keywords.includes(tag))
            .map(tag => ({ tag, score: 1, reasons: ['placename'] }));
          break;
      }
    }),
    labelFace: (id, box, action, person) => {
      const face = photos.find(p=>p.key===id).faces.find(f=>f.box.x===box.x);
      applyFaces([{...face,key:id}],action,person);
    },
    dismiss: (keys, names) => update(keys, p => {
      for (const f of p.faces) if (f.state === 'suggested' && names.includes(f.person)) label(p,f,'reject');
      removeIdeas(p, names);
    }),
    flag: (keys, flag) => update(keys, p => { p.flag = flag; }),
    rating: (keys, rating) => update(keys, p => { p.rating = rating; }),
    step: n => {
      const sequence = view === 'library' ? groups.flatMap(g => g.items) : photos;
      if (!sequence.length) return;
      const i = sequence.indexOf(photo);
      choose(sequence[i < 0 ? 0 : (i + n + sequence.length) % sequence.length].key);
    },
    openLightbox: () => large.current.showModal(),
  };
  useEffect(() => {
    function keyboard(e) {
      if (e.target.closest('input,textarea,select,.leaflet-container') || e.ctrlKey || e.metaKey || e.altKey || settings || albumDialog.current.open) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowright' || k === 'arrowleft') actions.step(k === 'arrowright' ? 1 : -1);
      if (large.current.open) return;
      if (k === ' ' && !e.target.closest('button,a')) { e.preventDefault(); actions.openLightbox(); }
      const flag = { p: 'pick', x: 'reject' }[k];
      if (flag) actions.flag([key], photo.flag === flag ? null : flag);
      const tag = shortcutSuggestions(photo)[Number(k) - 1];
      if (tag) actions.edit([key], { type: 'addTags', tags: [tag] });
    }
    document.addEventListener('keydown', keyboard);
    return () => document.removeEventListener('keydown', keyboard);
  });

  function publish() {
    try {
      // Only carry the fields shown to the visitor into the preview.
      const items = visible.map(p => ({
        key: p.key, album:p.album, caption: data.captions ? p.description : '', tags: data.tags ? p.keywords : [],
        pin: data.pins ? place(p.lat,p.lng) : '',
      }));
      const albums = data.albums.filter(a => items.some(item => item.album === a.id));
      const order = album => albums.findIndex(a => a.id === album);
      items.sort((a,b) => Number(b.key === cover?.key) - Number(a.key === cover?.key) || order(a.album) - order(b.album));
      sessionStorage.setItem(publication, JSON.stringify({ items, albums, title: data.title.trim() || 'Field Notes', theme: data.theme }));
      sessionStorage.setItem(draftKey, JSON.stringify(data));
      location.assign('/preview/');
    } catch { warn('Enable tab storage to preview your gallery.'); }
  }
  function reset() {
    if (!confirm('Clear your edits and preview, and restore the eight samples?')) return;
    try { sessionStorage.removeItem(publication); sessionStorage.removeItem(draftKey); } catch {}
    previous.current = [];
    navigate('library'); toggleSmart(false); sortBy('newest'); choose('coffee'); set(fresh());
  }
  const toggle = (id, label) => html`<label><input type="checkbox" checked=${data[id]}
    onChange=${() => change(d => { d[id] = !d[id]; })}/> ${label}</label>`;
  return html`
    <header>
      <h1><a href="/" class="word">Lusil Studio</a></h1>
      <div class="search">
        <${Icon} name="search" size=${16}/>
        <input type="search" aria-label="Search photos" placeholder=${smart ? 'Describe a photo' : 'Search'} value=${query}
          onInput=${e => {search(e.target.value); go('library');}} />
        <button class=${'smart-toggle '+(smart ? 'on' : '')} aria-pressed=${smart}
          onClick=${() => { toggleSmart(!smart); go('library'); }}><${Icon} name="spark" size=${13}/> Describe</button>
      </div>
      <button class="link" disabled=${!previous.current.length} onClick=${() => set(previous.current.pop())}>Undo</button>
      <button class="link" onClick=${reset}>Reset</button>
      <button class="button primary" disabled=${!visible.length} onClick=${publish}>Publish preview (${visible.length})</button>
    </header>
    <main>
      <nav aria-label="Studio">
        ${nav('library','grid','Photos',photos.length)}
        ${nav('people','person','People',new Set(photos.flatMap(p=>p.faces.map(f=>f.person)).filter(Boolean)).size)}
        ${nav('map','map','Map')}
        ${nav('similar','layers','Similar shots')}
        ${nav('tags','tag','Tags',tags.length)}
        ${nav('settings','settings','Settings')}
        <div class="album-head"><strong>Albums</strong><button class="icon-button" aria-label="New album" title="New album" onClick=${() => albumForm()}>+</button></div>
        ${data.albums.map(a => html`<button class=${'nav album '+(a === currentAlbum ? 'active' : '')} onClick=${() => navigate('library',a.id)}>
          <span>${a.title}</span><span class="count">${photos.filter(p => p.album === a.id).length}</span></button>`)}
      </nav>
      <section class="library" aria-label="Library">
        ${warning && html`<p role="alert">${warning}</p>`}
        ${view === 'people' && html`<${People} initialPerson=${initialPerson} photos=${photos} apply=${applyFaces} select=${select}
          show=${name=>{navigate('library');toggleSmart(false);search(name);}}/>`}
        ${view === 'map' && html`<${MapView} photos=${photos} photo=${photo} select=${select} actions=${actions}/>`}
        ${view === 'tags' && html`<h2>Tags</h2><div class="taglist">${tags.map(t => html`<button class="chip" onClick=${() => {
          navigate('library'); toggleSmart(false); search(t.name);
        }}>${t.name} · ${t.count}</button>`)}</div>`}
        ${view === 'similar' && html`<h2>Similar shots</h2>
          ${similarGroups.map(indices => {
            const group = indices.map(i => photos[i]);
            return html`<section class="card burst"><div class="burst-row">
              ${group.map(p => html`<button class=${'burst-photo flag-'+p.flag} aria-pressed=${p.flag === 'pick'}
                title="Keep" onClick=${() => keepBest(group,p)}>
                <img src=${p.small} alt=${p.description || p.name}/>
                <span class="burst-label">${p.flag === 'pick' ? 'Keep' : p.flag === 'reject' ? 'Reject' : p.description || p.name}</span>
              </button>`)}
            </div></section>`;
          })}`}
        ${settings && html`<section class="options">
          <h2>Gallery settings</h2>
          <label>Gallery name <input value=${data.title} maxlength="70" onInput=${e => change(d => { d.title = e.target.value; })}/></label>
          ${toggle('picks','Only publish picks')}
          ${toggle('captions','Show captions')}
          ${toggle('tags','Show tags')}
          ${toggle('pins','Show place names')}
          <h2>Site theme</h2>
          <div class="looks">${THEMES.map(t => html`
            <button aria-pressed=${data.theme === t.id} style=${{background:t.preview.paper,color:t.preview.ink,fontFamily:t.preview.font}}
              onClick=${() => change(d => { d.theme = t.id; })}>
              ${t.name}<img src=${(cover || photo).small} alt=""/>
            </button>`)}</div>
        </section>`}
        ${view === 'library' && html`
          <div class="tools">
            <h2>${currentAlbum?.title || 'Photos'}</h2>
            ${currentAlbum && html`
              <button class="icon-button" title="Rename album" onClick=${() => albumForm(currentAlbum)}><${Icon} name="pencil" size=${15}/></button>
              <button class="button small" aria-label="Move album up" disabled=${albumIndex === 0} onClick=${() => reorder(-1)}>↑</button>
              <button class="button small" aria-label="Move album down" disabled=${albumIndex === data.albums.length-1} onClick=${() => reorder(1)}>↓</button>`}
            <span class="muted">${results.length} / ${photos.length}</span>
            <span class="spacer"/>
            ${!ranked && html`<select class="control" aria-label="Sort" value=${sort} onChange=${e => sortBy(e.target.value)}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
              <option value="name">File name</option><option value="rating">Rating</option>
            </select>`}
            <input type="range" min="90" max="260" step="10" value=${size} aria-label="Thumbnail size" onInput=${e => resize(+e.target.value)}/>
          </div>
          <div class="filter-bar">${['all','picks','rejects','hidden','unpublished'].map(id => {
            const f = FILTERS.find(x => x.id === id);
            return html`<button class=${'filter-chip '+(filter === id ? 'on':'')} aria-pressed=${filter === id} onClick=${() => filterBy(id)}>${f.label} ${scoped.filter(f.test).length}</button>`;
          })}</div>
          ${smart && !query && html`<div class="taglist">${['Friends drinking coffee','Snowy mountains','Pine forest','Lake reflections'].map(q => html`<button class="chip" onClick=${() => search(q)}>${q}</button>`)}</div>`}
          ${!results.length && html`<p>No photos</p>`}
          ${groups.map(({title,items:group}) => {
            return group.length ? html`${title && html`<h2>${title}</h2>`}<div class="grid" style=${{'--size':size+'px'}}>${group.map(p => html`
              <button class=${'tile '+(p.key === key ? 'selected ' : '')+(p.hidden ? 'is-hidden' : '')}
                aria-label=${[p.description || p.name, p.hidden ? 'Hidden' : p.key === cover?.key ? 'Cover' : '', p.rating ? '★'+p.rating : ''].join(' ')} aria-pressed=${p.key === key} onClick=${() => choose(p.key)}>
                <img src=${p.small} alt=""/>
                <span class="tile-meta">${p.hidden ? 'Hidden' : p.key === cover?.key ? 'Cover' : ''}
                  ${p.flag === 'pick' ? ' ⚑' : p.flag === 'reject' ? ' ×' : ''} ${p.rating ? '★'+p.rating : ''}</span>
              </button>`)}</div>` : null;
          })}
        `}
        ${!visible.length && html`<p role="alert">Pick a visible photo or change your gallery settings to include more photos.</p>`}
      </section>
      <aside ref=${panel}>
        <div class="cover">
          <button class="link" onClick=${() => window.scrollTo(0,0)}>↑ Photos</button>
          <select class="control" aria-label="Move photo to album" value=${photo.album}
            onChange=${e => { const album = e.target.value; update([key], p => { p.album = album; }); }}>
            ${data.albums.map(a => html`<option value=${a.id}>${a.title}</option>`)}
          </select>
          <button class="button small" disabled=${cover?.key === key || !visible.includes(photo)} onClick=${() => change(d => { d.cover = key; })}>
            ${cover?.key === key ? 'Gallery cover' : visible.includes(photo) ? 'Set as cover' : 'Excluded from preview'}
          </button>
        </div>
        <${SingleEditor} key=${key} photo=${{...photo, album:data.albums.find(a => a.id === photo.album)?.title}} allPhotos=${photos} tags=${tags} actions=${actions} refs=${refs} presets=${[]} />
      </aside>
    </main>
    <dialog ref=${albumDialog} aria-label="Album" class="album-dialog">
      <form onSubmit=${saveAlbum}>
        <h2>${editing?.id ? 'Rename album' : 'New album'}</h2>
        <input aria-label="Album title" autofocus required maxlength="54" value=${editing?.title || ''} onInput=${e => editAlbum({...editing,title:e.target.value})}/>
        <div class="row-actions"><button type="button" class="button" onClick=${() => albumDialog.current.close()}>Cancel</button>
        <button type="submit" class="button primary" disabled=${!editing?.title.trim()}>Save</button></div>
      </form>
    </dialog>
    <dialog aria-label="Selected photograph"  ref=${large}><button class="button" onClick=${() => large.current.close()}>Close</button>
      <img src=${photo.small} alt=${photo.description}/>
    </dialog>`;
}
render(html`<${App}/>`, document.querySelector('#play'));

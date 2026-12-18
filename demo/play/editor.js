import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, matchesSearch } from './lib.js';
import { SingleEditor, shortcutSuggestions } from './inspector.js';
import { THEMES } from '../utils/site-themes.mjs';
import samples from './samples.json';

const draftKey = 'lusil:play:1';
const publication = 'lusil:preview:1';
const june = { x: .535, y: .372, w: .105, h: .17 };
function sample(p, i) {
  const coffee = p.slug === 'coffee';
  const paris = p.id.startsWith('paris/');
  return {
    key: p.slug, id: p.id, name: p.slug + '.jpg', album: p.id.split('/')[0],
    small: p.smallFile, full: p.file, colors: p.colors, status: 'published', overridden: [],
    description: p.ImageDescription.split(/ — | · /)[0], keywords: coffee ? ['friends'] : p.Keywords,
    date: p.date, time: p.time, createdAt: p.CreateDate, lat: p.latitude, lng: p.longitude,
    flag: i === 0 ? 'pick' : null, rating: i === 0 ? 5 : 0, analysed: true,
    faces: coffee ? [{ person: 'June', state: 'suggested', box: june, confidence: 'high' }] : [],
    suggestions: {
      face: coffee ? [{ tag: 'June', confidence: 'high', box: june }] : [],
      content: coffee ? [
        { tag: 'Paris', score: 1, reasons: ['placename'] },
        { tag: 'France', score: 1, reasons: ['placename'] },
        { tag: 'autumn', score: .82, reasons: ['time', 'place'] },
      ] : [],
    },
    ideas: [{ tag: paris ? (coffee ? 'coffee' : 'river') : 'landscape', score: .8, isNew: true }],
  };
}
const fresh = () => ({
  title: 'Field Notes', theme: 'original', captions: true, tags: true, pins: false,
  picks: false, cover: 'coffee', photos: samples.map(sample),
});
function restore() {
  try { return JSON.parse(sessionStorage.getItem(draftKey)) || fresh(); }
  catch { return fresh(); }
}

function App() {
  const [data, set] = useState(restore);
  const [key, select] = useState(data.cover);
  const [query, search] = useState('');
  const [settings, configure] = useState(false);
  const [warning, warn] = useState('');
  const previous = useRef([]);
  const large = useRef();
  const panel = useRef();
  const refs = { tags: useRef(), caption: useRef(), location: useRef() };
  const photos = data.photos;
  const photo = photos.find(p => p.key === key);
  const tags = [...new Set(photos.flatMap(p => p.keywords))].map(name =>
    ({ name, count: photos.filter(p => p.keywords.includes(name)).length, person: name === 'June' }));
  const visible = photos.filter(p => !p.hidden && (!data.picks || p.flag === 'pick'));
  const cover = visible.find(p => p.key === data.cover) || visible[0];
  const results = photos.filter(p => matchesSearch(p, query));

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
  function nameFace(p, name) {
    const face = p.faces[0];
    if (face.state === 'named') p.keywords = p.keywords.filter(t => t !== face.person);
    face.state = name ? 'named' : 'ignored';
    face.person = name;
    if (name && !p.keywords.includes(name)) p.keywords.push(name);
    removeIdeas(p, ['June']);
  }
  function choose(id) {
    select(id);
    configure(false);
    panel.current.scrollTop = 0;
    if (matchMedia('(max-width: 760px)').matches) panel.current.scrollIntoView();
  }
  const actions = {
    edit: (keys, op) => update(keys, p => {
      switch (op.type) {
        case 'setDescription': p.description = op.value.trim(); break;
        case 'setHidden': p.hidden = op.value; break;
        case 'addTags':
          if (p.faces.length && op.tags.includes('June')) nameFace(p, 'June');
          p.keywords = [...new Set([...p.keywords, ...op.tags])];
          removeIdeas(p, op.tags);
          break;
        case 'removeTags':
          if (p.faces.length && op.tags.includes(p.faces[0].person)) nameFace(p, null);
          p.keywords = p.keywords.filter(t => !op.tags.includes(t));
          break;
        case 'clearLocation':
          p.lat = p.lng = null;
          p.suggestions.content = [];
          break;
        case 'setLocation':
          p.lat = op.lat; p.lng = op.lng;
          p.suggestions.content = ['Paris', 'France'].filter(tag => !p.keywords.includes(tag))
            .map(tag => ({ tag, score: 1, reasons: ['placename'] }));
          break;
      }
    }),
    labelFace: (id, box, action, person) => update([id], p => nameFace(p, action === 'name' ? person : null)),
    dismiss: (keys, names) => update(keys, p => {
      if (p.faces[0]?.state === 'suggested' && names.includes('June')) nameFace(p, null);
      removeIdeas(p, names);
    }),
    flag: (keys, flag) => update(keys, p => { p.flag = flag; }),
    rating: (keys, rating) => update(keys, p => { p.rating = rating; }),
    step: n => choose(photos[(photos.indexOf(photo) + n + photos.length) % photos.length].key),
    openLightbox: () => large.current.showModal(),
  };
  useEffect(() => {
    function keyboard(e) {
      if (e.target.closest('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey || settings) return;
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
        key: p.key, caption: data.captions ? p.description : '', tags: data.tags ? p.keywords : [],
        pin: data.pins && p.lat != null ? 'Paris, France' : '',
      }));
      items.sort((a,b) => Number(b.key === cover?.key) - Number(a.key === cover?.key));
      sessionStorage.setItem(publication, JSON.stringify({ items, title: data.title.trim() || 'Field Notes', theme: data.theme }));
      sessionStorage.setItem(draftKey, JSON.stringify(data));
      location.assign('/preview/');
    } catch { warn('Enable tab storage to preview your gallery.'); }
  }
  function reset() {
    if (!confirm('Clear your edits and preview, and restore the eight samples?')) return;
    try { sessionStorage.removeItem(publication); sessionStorage.removeItem(draftKey); } catch {}
    previous.current = [];
    search(''); choose('coffee'); set(fresh());
  }
  const toggle = (id, label) => html`<label><input type="checkbox" checked=${data[id]}
    onChange=${() => change(d => { d[id] = !d[id]; })}/> ${label}</label>`;
  return html`
    <header>
      <h1><a href="/" class="word">Lusil Studio</a></h1>
      <a href="/studio/">Tour</a>
      <span class="spacer"/>
      <button class="link" disabled=${!previous.current.length} onClick=${() => set(previous.current.pop())}>Undo</button>
      <button class="link" onClick=${reset}>Reset</button>
      <button class="button primary" disabled=${!visible.length} onClick=${publish}>Publish preview (${visible.length})</button>
    </header>
    <main>
      <section class="library">
        <p class="note">Playground · Your edits stay in this tab. Try a face match or a tag suggestion. Both use prepared examples, so there’s no model to download.</p>
        ${warning && html`<p role="alert">${warning}</p>`}
        <div class="tools">
          <button class="button" aria-pressed=${!settings} onClick=${() => configure(false)}>Library</button>
          <button class="button" aria-pressed=${settings} onClick=${() => configure(true)}>Settings</button>
          ${!settings && html`<input type="search" aria-label="Search photos" placeholder="Search captions and tags" value=${query} onInput=${e => search(e.target.value)}/>`}
        </div>
        ${settings ? html`<section class="options">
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
          <p>${THEMES.find(t => t.id === data.theme).description}</p>
        </section>` : html`
          ${!results.length && html`<p>No matches. Try “lake” or “June”.</p>`}
          ${[['paris','A weekend in Paris'],['field-notes','Field Notes']].map(([album,title]) => {
            const group = results.filter(p => p.album === album);
            return group.length ? html`<h2>${title}</h2><div class="grid">${group.map(p => html`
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
          <button class="link" onClick=${() => window.scrollTo(0,0)}>↑ Library</button>
          <button class="button small" disabled=${cover?.key === key || !visible.includes(photo)} onClick=${() => change(d => { d.cover = key; })}>
            ${cover?.key === key ? 'Gallery cover' : visible.includes(photo) ? 'Set as cover' : 'Excluded from preview'}
          </button>
        </div>
        <${SingleEditor} key=${key} photo=${photo} allPhotos=${photos} tags=${tags} actions=${actions} refs=${refs} presets=${[]} />
      </aside>
    </main>
    <dialog aria-label="Selected photograph" ref=${large}><button class="button" onClick=${() => large.current.close()}>Close</button>
      <img src=${photo.small} alt=${photo.description}/>
    </dialog>`;
}
render(html`<${App}/>`, document.querySelector('#play'));

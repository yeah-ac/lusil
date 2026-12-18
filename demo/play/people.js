import { useState } from 'preact/hooks';
import { html, Icon } from './lib.js';
import { NameInput } from './tag-input.js';

// Hand-positioned crops of the two fictional portraits, in matching order.
const frames = {
  seine: [[.604,.537,.132],[.252,.39,.135],[.444,.39,.13],[.79,.366,.138]],
  coffee: [[.587,.457,.105],[.419,.429,.106],[.277,.383,.103],[.741,.379,.102]],
};
export function sampleFaces(key) {
  return (frames[key] || []).map(([cx,cy,w],group) => {
    const person = ['June','Maya','Leo',null][group];
    const state = !person ? 'unknown' : key === 'coffee' ? 'suggested' : 'named';
    return {group, person, state, confidence:'high', box:{x:cx-w/2,y:cy-w*.8,w,h:w*1.6}};
  });
}

export function syncSuggestions(p) {
  p.suggestions.face = p.faces.filter(f => f.state === 'suggested')
    .map(f => ({tag:f.person, box:f.box, confidence:f.confidence}));
}

export function label(p, face, action, name) {
  const previous = face.state === 'named' && face.person;
  face.reviewed = true;
  face.state = action === 'name' ? 'named' : action === 'ignore' ? 'ignored' : 'unknown';
  face.person = action === 'name' ? name.trim() : null;
  if (previous && !p.faces.some(f => f.state === 'named' && f.person === previous))
    p.keywords = p.keywords.filter(t => t !== previous);
  if (face.person && !p.keywords.includes(face.person)) p.keywords.push(face.person);
  syncSuggestions(p);
}

function Crop({ face }) {
  const {x,y,w,h} = face.box;
  const scale = 1/(w*1.65);
  return html`<span class="portrait"><img alt="" src=${face.src} style=${{
    width:scale*100+'%', left:50-(x+w/2)*scale*100+'%', top:50-(y+h/2)*scale*100/1.5+'%',
  }}/></span>`;
}

function Group({ faces, names, apply, select, review, confirmed }) {
  const [picked, pick] = useState(faces.map(f => f.id));
  const [name, type] = useState('');
  const chosen = faces.filter(f => picked.includes(f.id));
  const save = value => { if (chosen.length && value.trim()) apply(chosen,'name',value.trim()); };
  return html`<section class="setting-card matches">
    <div class="face-grid">
      ${faces.map(f => html`<button class=${'face-tile '+(picked.includes(f.id)?'selected':'')}
        aria-pressed=${picked.includes(f.id)} aria-label=${f.caption} onClick=${() => {
          select(f.key);
          pick(picked.includes(f.id) ? picked.filter(id => id !== f.id) : [...picked,f.id]);
        }}>
        <${Crop} face=${f}/>
        <span class="face-check">${picked.includes(f.id) && html`<${Icon} name="check" size=${12}/>`}</span>
      </button>`)}
    </div>
    <div class="row-inline">
      ${review ? html`
        <button class="button small primary" disabled=${!chosen.length} onClick=${() => save(review)}>Confirm ${chosen.length}</button>
        <button class="button small" disabled=${!chosen.length} onClick=${() => apply(chosen,'reject')}>Not ${review}</button>
      ` : html`
        <${NameInput} options=${names} value=${name} onChange=${type} onSubmit=${save} placeholder=${confirmed ? 'Move to…' : 'Name'}/>
        <button class="button small primary" disabled=${!chosen.length || !name.trim()} onClick=${() => save(name)}>${confirmed ? 'Move' : 'Save'}</button>
        <button class="button small" disabled=${!chosen.length} onClick=${() => apply(chosen,confirmed ? 'clear':'ignore')}>${confirmed ? 'Remove name':'Not a person'}</button>
      `}
    </div>
  </section>`;
}

export function People({initialPerson,photos,apply,select,show}) {
  const [current,open] = useState(initialPerson || '');
  const faces = photos.flatMap(p => p.faces.map(f => ({...f, key:p.key, src:p.small,
    caption:p.description || p.name, id:p.key+':'+f.group})));
  const names = [...new Set(faces.map(f => f.person).filter(Boolean))];
  const unknown = faces.filter(f => f.state === 'unknown');
  const groups = [...new Set(unknown.map(f => f.group))];
  const section = (list, options={}) => html`<${Group} key=${JSON.stringify([current,list.map(f=>[f.id,f.state])])}
    faces=${list} apply=${apply} names=${names.filter(n=>n!==current)} select=${select} ...${options}/>`;
  if (names.includes(current)) {
    const pending = faces.filter(f => f.person === current && f.state === 'suggested');
    const named = faces.filter(f => f.person === current && f.state === 'named');
    return html`<button class="button small" onClick=${()=>open('')}>← People</button>
      <div class="row-inline person-title"><h2>${current}</h2>
      <button class="button small" disabled=${!named.length} onClick=${()=>show(current)}>Photos</button></div>
      ${!!pending.length && html`<h3>To review · ${pending.length}</h3>${section(pending,{review:current})}`}
      ${!!named.length && html`<h3>Confirmed · ${named.length}</h3>${section(named,{confirmed:true})}`}`;
  }
  return html`<h2>People</h2><div class="people-grid">
    ${names.map(name => {
      const group = faces.filter(f=>f.person===name);
      const pending = group.filter(f=>f.state==='suggested');
      const cover = group.find(f=>f.state==='named') || group[0];
      return html`<button class="person-card" onClick=${()=>{open(name);select((pending[0]||cover).key);}}>
        <${Crop} face=${cover}/><strong>${name}</strong>
        ${pending.length ? html`<span class="pill-new">${pending.length} to review</span>` : html`<span>${group.length} confirmed</span>`}
      </button>`;
    })}
    </div>
    ${!!groups.length && html`<h3>Unnamed faces</h3>${groups.map(id=>section(unknown.filter(f=>f.group===id)))}`}
    ${!groups.length && !names.length && html`<p>No faces</p>`}`;
}

import { useState, useRef, useEffect } from 'preact/hooks';
import { html, Icon } from './lib.js';

const places = [
  ['Paris','France',48.8566,2.3522],['Eiffel Tower, Paris','France',48.8584,2.2945],
  ['Seine, Paris','France',48.861,2.315],['Louvre, Paris','France',48.8606,2.3376],
  ['Montmartre, Paris','France',48.8865,2.3431],['Annecy','France',45.8992,6.1294],
  ['Chamonix','France',45.9237,6.8694],['Lake Como','Italy',45.986,9.257],
  ['London','United Kingdom',51.5074,-.1278],['Edinburgh','United Kingdom',55.9533,-3.1883],
  ['New York','United States',40.7128,-74.006],['Tokyo','Japan',35.6762,139.6503],
  ['Berlin','Germany',52.52,13.405],['Rome','Italy',41.9028,12.4964],
  ['Sydney','Australia',-33.8688,151.2093],['Zurich','Switzerland',47.3769,8.5417],
];
export function place(lat,lng) {
  if (lat == null) return '';
  const hit = places.find(([, ,x,y]) => Math.hypot(lat-x,lng-y)<.003);
  if (hit) return hit[0]+', '+hit[1];
  if (lat>48.82 && lat<48.9 && lng>2.26 && lng<2.41) return 'Paris, France';
  return lat.toFixed(5)+', '+lng.toFixed(5);
}
function Search({set,focusRef}) {
  const [query,type] = useState('');
  const [error,warn] = useState('');
  const q = query.trim().toLowerCase();
  const matches = q ? places.filter(([city,country])=>(city+', '+country).toLowerCase().includes(q)) : [];
  function use(lat,lng) {
    set({lat,lng}); type(''); warn('');
  }
  function submit(e) {
    e.preventDefault();
    const pair = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/);
    if (pair && Math.abs(+pair[1])<=85 && Math.abs(+pair[2])<=180) use(+pair[1],+pair[2]);
    else if (matches.length) use(matches[0][2],matches[0][3]);
    else warn(pair ? 'Invalid coordinates' : 'No places found');
  }
  return html`<form class="location-search" onSubmit=${submit}>
    <input ref=${focusRef} value=${query} aria-label="Search places or coordinates" placeholder="Search places or coordinates"
      onInput=${e=>{type(e.target.value);warn('');}} onKeyDown=${e=>{if(e.key==='Escape')type('');}}/>
    <button class="icon-button" aria-label="Set location"><${Icon} name="search" size=${16}/></button>
  </form>
  ${error && html`<p role="alert">${error}</p>`}
  ${!!matches.length && html`<ul class="place-results">${matches.map(([city,country,x,y]) =>
    html`<li><button type="button" onClick=${()=>use(x,y)}>${city}, ${country}</button></li>`)}</ul>`}`;
}

function Atlas({points,selected,choose,move,big=false}) {
  const node = useRef();
  const atlas = useRef();
  const latest = useRef();
  latest.current = {points, selected, choose, move};
  function draw() {
    const {points,selected,choose,move} = latest.current;
    atlas.current?.draw(points,selected,choose,move,big);
  }
  useEffect(()=>{
    let disposed = false;
    const observer = new IntersectionObserver(async ([entry])=>{
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const {createMap} = await import('./atlas.js');
      if (disposed) return;
      atlas.current = createMap(node.current,pos=>latest.current.move(latest.current.selected,pos));
      draw();
    });
    observer.observe(node.current);
    return ()=>{disposed=true;observer.disconnect();atlas.current?.destroy();atlas.current=null;};
  },[]);
  useEffect(draw,[selected,JSON.stringify(points.map(p=>[p.lat,p.lng,p.description]))]);
  return html`<div ref=${node} class=${big?'map atlas':'map'} role="region" aria-label=${big ? 'Photo locations':'Selected photo location'}
    onDragOver=${e=>e.preventDefault()} onDrop=${e=>{
      e.preventDefault();
      const id=e.dataTransfer.getData('application/x-lusil-photo');
      if (atlas.current && points.some(p=>p.key===id)) move(id,atlas.current.point(e));
    }}/>${big && html`<button class="link fit" onClick=${()=>atlas.current?.fit(points)}>Fit all</button>`}`;
}

function Location({points,selected,choose,move,clear,big,focusRef}) {
  const point=points.find(p=>p.key===selected);
  return html`<div class="location">
    <${Search} key=${selected} set=${pos=>move(selected,pos)} focusRef=${focusRef}/>
    <${Atlas} points=${points} selected=${selected} choose=${choose} move=${move} big=${big}/>
    <div class="location-meta">
      ${point.lat == null ? 'No location' : html`<span>${place(point.lat,point.lng)}<br/>
        ${place(point.lat,point.lng).match(/^[A-Z]/) && html`<small class="mono">${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}</small>`}</span>
        <button class="link danger" onClick=${clear}>Clear</button>`}
    </div>
  </div>`;
}

export function LocationEditor({points,onSet,onClear,focusRef}) {
  return html`<${Location} points=${points} choose=${()=>{}} move=${(_,pos)=>onSet(pos.lat,pos.lng)} clear=${onClear} focusRef=${focusRef}/>`;
}

export function MapView({photos,photo,select,actions}) {
  const move=(id,{lat,lng})=>{
    if (!Number.isFinite(lat) || Math.abs(lat)>85 || !Number.isFinite(lng) || Math.abs(lng)>180) return;
    select(id); actions.edit([id],{type:'setLocation',lat,lng});
  };
  return html`<h2>Map · ${photos.filter(p=>p.lat!=null).length} / ${photos.length}</h2>
    <${Location} points=${photos} selected=${photo.key} choose=${select} move=${move} big
      clear=${()=>actions.edit([photo.key],{type:'clearLocation'})}/>
    <div class="map-photos">${photos.map(p=>html`<button aria-pressed=${p===photo} onClick=${()=>select(p.key)}
      title=${place(p.lat,p.lng)||'No location'} draggable="true"
      onDragStart=${e=>e.dataTransfer.setData('application/x-lusil-photo',p.key)}>
      <img src=${p.small} alt=${p.description||p.name} draggable="false"/>
      ${p.lat!=null && html`<${Icon} name="pin" size=${14}/>`}
    </button>`)}</div>`;
}

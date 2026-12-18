import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export function createMap(el, click) {
  const map = L.map(el,{scrollWheelZoom:false, minZoom:2, maxZoom:19});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom:19,
  }).addTo(map);
  const pins = L.layerGroup().addTo(map);
  map.on('click', e => click(e.latlng.wrap()));
  const observer = new ResizeObserver(()=>map.invalidateSize());
  observer.observe(el);
  return {
    destroy() { observer.disconnect(); map.remove(); },
    point(e) { return map.mouseEventToLatLng(e).wrap(); },
    draw(points, selected, choose, move, big) {
      pins.clearLayers();
      const bounds = [];
      for (const p of points) {
        if (p.lat == null) continue;
        const pos = [p.lat,p.lng];
        bounds.push(pos);
        const active = selected === p.key;
        const icon = L.divIcon({className:'sample-pin'+(active?' active':''),iconSize:[24,24]});
        const marker = L.marker(pos,{icon,draggable:true,title:p.description || p.name || 'Location',
          zIndexOffset:active ? 1000 : 0}).addTo(pins);
        marker.on('click',()=>choose(p.key));
        marker.on('dragend',()=>move(p.key,marker.getLatLng().wrap()));
      }
      const focus = points.find(p=>p.key===selected && p.lat!=null);
      if (bounds.length && !map.getZoom()) map.fitBounds(bounds,{maxZoom:17,padding:[26,26]});
      else if (focus) map.setView([focus.lat,focus.lng],Math.max(map.getZoom() || 0,big?15:14),{animate:false});
      else if (!map.getZoom()) map.setView([48.861,2.315],13);
    },
    fit(points) {
      const pins = points.filter(p=>p.lat!=null).map(p=>[p.lat,p.lng]);
      if (pins.length) map.fitBounds(pins,{maxZoom:17,padding:[26,26]});
    },
  };
}

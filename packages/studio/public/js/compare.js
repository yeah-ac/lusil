/** One photo in Compare or Survey, with its histogram and linked 1:1 view. */
import { html } from './lib.js';
import { useEffect, useRef, useState } from 'preact/hooks';

export async function post(path, body, type = 'application/octet-stream') {
  const res = await fetch('/api/develop' + path, { method: 'POST', headers: { 'X-Gallery-Admin': '1', 'Content-Type': type }, body });
  if (!res.ok) throw Error((await res.json()).error || 'Could not finish the edit');
  return res;
}
const isJson = (res) => res.headers.get('content-type').includes('json');
export async function request(action, body = {}, file) {
  const res = file ? await post('/source?' + new URLSearchParams({ ...body, name: file.name }), file) : await post('', JSON.stringify({ ...body, action }), 'application/json');
  return isJson(res) ? res.json() : res.blob();
}
export function useImage(action, body, fail) {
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
export function Frame({ photo, draft, pan, move, clip, fail, choose, active }) {
  const mat = useRef();
  const [size, measure] = useState(null);
  useEffect(() => {
    if (!pan) return;
    const observer = new ResizeObserver(([{ contentRect: r }]) => measure({ width: r.width, height: r.height }));
    observer.observe(mat.current);
    return () => observer.disconnect();
  }, [!!pan]);
  const detail = useImage(pan && size ? 'detail' : null, { key: photo.key, ...pan, ...size }, fail);
  // An edit you haven't applied yet is rendered here, so you compare what you'd publish.
  const edited = useImage(draft && !pan ? 'preview' : null, { key: photo.key, ...draft }, fail);
  const src = pan ? detail : (draft && edited) || photo.full;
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
      onClick=${choose}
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

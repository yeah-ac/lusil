import { useState } from 'preact/hooks';
import { html, Icon, storageGet, storageSet } from './lib.js';
import { api } from './api.js';
import { Modal } from './dialogs.js';

/**
 * Optional downloads (services.assets from the server): the first-run setup
 * dialog, the Settings rows, and the gates shown where a feature needs one.
 */

const mb = (bytes) => (bytes >= 1e7 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** The download a feature needs, or null when it's installed (or the server doesn't know the feature). */
export function needed(assets, feature) {
  const asset = (assets || []).find((a) => a.features.includes(feature));
  return asset && !asset.installed ? asset : null;
}

export const missingRecommended = (assets) => (assets || []).filter((a) => a.recommended && !a.installed);
export const busy = (assets) => (assets || []).filter((a) => a.state === 'downloading' || a.state === 'queued');

export async function download(ids, toast) {
  try {
    return await api.downloadAssets(ids);
  } catch (error) {
    toast?.(error.message, 'error');
  }
}

/** Offer optional downloads on a project's first open while something recommended is missing. */
export function shouldOfferSetup(assets, project) {
  return missingRecommended(assets).length > 0 && !storageGet(`setupSeen:${project}`, false);
}
const markSetupSeen = (project) => storageSet(`setupSeen:${project}`, true);

function AssetProgress({ asset }) {
  if (asset.state === 'queued') return html`<span class="muted small">Waiting</span>`;
  const pct = Math.round((asset.progress || 0) * 100);
  return html`<span class="progress-inline"><progress max="1" value=${asset.progress || 0} /><span class="muted">${pct}%</span></span>`;
}

/** Status + action for one download (Settings rows and gates). */
function AssetAction({ asset, toast, primary = true }) {
  if (asset.installed && asset.state !== 'downloading') return html`<span class="status status-on">Downloaded</span>`;
  if (asset.state === 'downloading' || asset.state === 'queued') return html`<${AssetProgress} asset=${asset} />`;
  return html`<button type="button" class="button small ${primary ? 'primary' : ''}" onClick=${() => download([asset.id], toast)}>
    <${Icon} name="download" size=${14} /> ${asset.state === 'error' ? 'Retry' : 'Download'}
  </button>`;
}

/** A Settings row for one download. */
export function AssetRow({ asset, toast }) {
  return html`<div class="setting-row">
    <div class="setting-text">
      <span class="setting-title">${asset.label}</span>
      <span class="setting-value">${mb(asset.size)} · ${asset.uses.join(', ')}</span>
      ${asset.state === 'error' && html`<span class="error-text small">${asset.message}</span>`}
    </div>
    <div class="setting-control"><${AssetAction} asset=${asset} toast=${toast} /></div>
  </div>`;
}

/** Full-view gate: the feature can't run until its download is in. */
export function Gate({ asset, title, toast }) {
  return html`
    <div class="gate">
      <span class="gate-icon"><${Icon} name="download" size=${22} /></span>
      <h3>${title} needs ${asset.label.toLowerCase()}</h3>
      <p class="muted">${mb(asset.size)} one-time download · runs on this computer</p>
      ${asset.state === 'error' && html`<p class="error-text small">${asset.message}</p>`}
      <div class="gate-action"><${AssetAction} asset=${asset} toast=${toast} /></div>
    </div>`;
}

/** Inline gate: what's missing, its size, and a download button. */
export function NeedsDownload({ assets, toast, lead = 'Needs' }) {
  const list = (assets || []).filter(Boolean);
  if (list.length === 0) return null;
  const running = list.find((a) => a.state === 'downloading' || a.state === 'queued');
  const size = list.reduce((s, a) => s + a.size, 0);
  return html`
    <div class="needs-download">
      <${Icon} name="download" size=${13} />
      <span class="grow">${lead} ${list.map((a) => a.label.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')}</span>
      ${running
        ? html`<${AssetProgress} asset=${running} />`
        : html`<button type="button" class="link" onClick=${() => download(list.map((a) => a.id), toast)}>Download ${mb(size)}</button>`}
    </div>`;
}

/** First-run (and later) setup: pick downloads, see sizes and progress. */
export function SetupDialog({ assets, focus, project, onClose, toast }) {
  const [picked, setPicked] = useState(() => new Set(assets.filter((a) => !a.installed && (focus ? a.id === focus || (a.recommended && assets.some(item=>item.id===focus&&item.recommended)) : a.recommended)).map((a) => a.id)));
  const close = () => {
    markSetupSeen(project);
    onClose();
  };
  const toGet = assets.filter((a) => picked.has(a.id) && !a.installed && a.state !== 'downloading' && a.state !== 'queued');
  const total = toGet.reduce((s, a) => s + a.size, 0);
  const running = busy(assets).length > 0;
  const allDone = assets.every((a) => a.installed);
  return html`
    <${Modal}
      title="Optional tools"
      onClose=${close}
      footer=${html`
        <span class="spacer" />
        <button type="button" class="button" onClick=${close}>${running || allDone || missingRecommended(assets).length === 0 ? 'Close' : 'Not now'}</button>
        ${!allDone && (toGet.length > 0 || !running) && html`<button type="button" class="button primary" disabled=${toGet.length === 0} onClick=${() => download(toGet.map((a) => a.id), toast)}>
          <${Icon} name="download" size=${15} /> Download${total ? ` ${mb(total)}` : ''}
        </button>`}`}
    >
      <p class="setup-lead">You can edit, compare and publish photos without downloading anything. These extra tools run on your computer.</p>
      <${DownloadGroups} assets=${assets} picked=${picked} setPicked=${setPicked} toast=${toast} />
    <//>`;
}

export function DownloadGroups({assets,picked,setPicked,toast}) {
  const groups = [['Library and portrait tools',assets.filter(a=>a.recommended)],['Click to select',assets.filter(a=>a.id==='objects')],['Visual search and suggestions',assets.filter(a=>!a.recommended&&!['portrait','objects'].includes(a.id))]];
  return html`<ul class="setup-list">${groups.map(([label,items])=>{
    if(!items.length) return null;
    const pending=items.filter(a=>!a.installed&&!busy([a]).length);
    const ids=pending.map(a=>a.id);
    const checked=ids.every(id=>picked?.has(id));
    const size=mb(pending.reduce((sum,a)=>sum+a.size,0));
    return html`<li class="setup-item" key=${label}><label class="setup-pick">
      ${picked&&ids.length>0&&html`<input type="checkbox" checked=${checked} onChange=${()=>setPicked(new Set(checked?[...picked].filter(id=>!ids.includes(id)):[...picked,...ids]))} />`}
      <span class="setup-text"><strong>${label}</strong><span class="muted small">${items.filter(a=>!a.installed).map(a=>({faces:'Recognise faces',similarity:'Find similar shots',places:'Suggest place names',portrait:'Mask portraits and backgrounds',objects:'Click anything in a photo to edit just that',clip:'Search by description and suggest tags'})[a.id]||a.label).join(' · ')}</span>
      ${items.filter(a=>a.state==='error').map(a=>html`<span class="error-text">${a.message}</span>`)}
      ${busy(items).map(a=>html`<${AssetProgress} asset=${a} />`)}</span></label>
      <span class="setup-side">${!ids.length?busy(items).length?'':'Downloaded':picked?size:html`<button class="button small" onClick=${()=>download(ids,toast)}>Download ${size}</button>`}</span></li>`;
  })}</ul>`;
}

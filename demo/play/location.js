import { html } from './lib.js';

export function LocationEditor({ points: [point], onSet, onClear }) {
  return html`<div class="row-actions">
    ${point.lat != null
      ? html`<span>Seine · Paris, France</span><button class="link" onClick=${onClear}>Remove pin</button>`
      : html`<button class="button small" onClick=${() => onSet(48.861, 2.315)}>Use sample Paris pin</button>`}
  </div>`;
}

/** Paints finished files on the graphics chip and hands them to Studio, which saves them. */
import { post } from './compare.js';
import { Renderer, unpack } from './renderer.js';

let renderer;
let rest;
let unable = false;
function dismiss() {
  renderer?.dispose();
  renderer = null;
}

/**
 * Call just before 'apply' or 'export' with the same photo, edit and source. `use` is 'gallery' or an export
 * profile. Never fails: Studio paints whatever doesn't arrive, on the processor.
 */
export async function paintAhead({ key, recipe, source, use }) {
  if (unable) return false;
  clearTimeout(rest);
  try {
    if (!renderer) {
      try {
        renderer = new Renderer(new OffscreenCanvas(1, 1), { exact: true });
      } catch (error) {
        unable = true;
        throw error;
      }
    }
    const res = await post('', JSON.stringify({ action: 'frame', key, recipe, source, use }), 'application/json');
    if (res.headers.get('content-type').includes('json')) return false; // Nothing to paint.
    const { ticket, maps, guide, medium, subject, objects, ...framed } = unpack(await res.arrayBuffer());
    const selected = new Map(objects.map((name, i) => [name, framed['object' + i]]));
    const strips = await renderer.finish({ ...framed, maps: { ...maps, guide, medium, subject, objects: selected } }, recipe);
    const { match, difference } = await (await post('/painted?ticket=' + ticket, new Blob(strips))).json();
    if (!match) {
      unable = true;
      throw Error('The graphics chip drew something different (' + difference + ')');
    }
    return true;
  } catch (error) {
    console.warn('Studio will paint this photo instead:', error.message);
    dismiss();
    return false;
  } finally {
    rest = setTimeout(dismiss, 30000);
  }
}

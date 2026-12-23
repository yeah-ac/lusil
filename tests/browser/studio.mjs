/** What every test starts with: Studio on its own copy of the gallery, and a hand on the photo editor. */
import { test as base, expect } from '@playwright/test';
import { sharp, startStudio } from './gallery.mjs';

export { expect };
export const test = base.extend({
  studio: async ({}, use) => {
    const studio = await startStudio(process.env.LUSIL_TEST_GALLERY);
    await use(studio);
    await studio.stop();
  },
  /** Fails the test if the page throws, or asks another computer for anything. */
  page: async ({ page, studio }, use) => {
    const trouble = [];
    page.warnings = [];
    page.on('pageerror', (error) => trouble.push(String(error.stack || error)));
    page.on('console', (line) => line.type() === 'warning' && page.warnings.push(line.text()));
    page.on('request', (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith(studio.url)) trouble.push('Asked for ' + request.url());
    });
    await use(page);
    expect(trouble).toEqual([]);
  },
  editor: async ({ page, studio }, use) => use(new Editor(page, studio)),
});

/** Makes Studio slow to save edits, by this many milliseconds. Call before opening the editor. */
export function slowSaves(page, delay) {
  return page.addInitScript((ms) => {
    const send = window.fetch;
    window.fetch = async (url, options) => {
      // An edit sent while the page closes can't be held up.
      if (/"action":"draft"/.test(options?.body) && !options.keepalive) await new Promise((done) => setTimeout(done, ms));
      return send(url, options);
    };
  }, delay);
}

class Editor {
  constructor(page, studio) {
    this.page = page;
    this.studio = studio;
    this.dialog = page.getByRole('dialog', { name: 'Photo workspace' });
    this.canvas = this.dialog.locator('.stage canvas');
    this.status = this.dialog.getByRole('status');
    this.undo = this.button('Undo');
  }
  button(name) {
    return this.dialog.getByRole('button', { name, exact: true });
  }
  /** Edit, Crop, Mask, Presets, History or Export. */
  tool(name) {
    return this.dialog.locator('.edit-tools').getByRole('button', { name, exact: true });
  }
  /** A photo in the filmstrip. */
  photo(name) {
    return this.dialog.locator('footer').getByRole('button', { name: name + '.jpg', exact: true });
  }
  slider(name) {
    return this.dialog.getByRole('slider', { name, exact: true });
  }
  /** The number beside a slider, which can be typed over. */
  value(name) {
    return this.dialog.getByRole('textbox', { name: name + ' value', exact: true });
  }
  async open(name, tool = 'Adjust', { drawn = true } = {}) {
    await this.page.goto(`${this.studio.url}/?photo=small/demo/${name}.jpg`);
    await this.page.locator('.selection-tools').getByRole('button', { name: tool, exact: true }).click();
    if (drawn) await expect(this.canvas).toBeVisible();
  }
  async set(name, value) {
    await this.value(name).fill(String(value));
    await this.value(name).press('Enter');
  }
  /** The edit Studio has saved for a photo, or undefined. */
  async saved(name) {
    const { draft } = await this.studio.develop('info', { key: this.studio.key(name) });
    if (!draft) return undefined;
    const { v, ...recipe } = draft.recipe;
    return recipe;
  }
  expectSaved(name) {
    return expect.poll(() => this.saved(name), { message: `the saved edit of ${name}` });
  }
  async #read() {
    const { url, box } = await this.canvas.evaluate((node) => {
      const { left, top, width } = node.getBoundingClientRect();
      return { url: node.toDataURL(), box: { left, top, scale: width / node.width } };
    });
    const image = sharp(Buffer.from(url.split(',')[1], 'base64')).ensureAlpha();
    const { data, info } = await image.clone().raw().toBuffer({ resolveWithObject: true });
    let [left, top, right, bottom] = [info.width, info.height, -1, -1];
    for (let y = 0, i = 3; y < info.height; y++)
      for (let x = 0; x < info.width; x++, i += 4) {
        if (!data[i]) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    if (right < 0) return null; // Nothing drawn yet.
    return { image, frame: { left, top, width: right - left + 1, height: bottom - top + 1 }, box };
  }
  /** The picture on the canvas as it looks now, without the space around it. */
  async picture() {
    let read;
    await expect.poll(async () => Boolean((read = await this.#read())), { message: 'a picture on the canvas' }).toBe(true);
    return read.image.extract(read.frame).png().toBuffer();
  }
  /** What an <img> shows, as a file. */
  async imageOf(image) {
    const url = await image.evaluate((node) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: node.naturalWidth || 1, height: node.naturalHeight || 1 });
      canvas.getContext('2d').drawImage(node, 0, 0);
      return canvas.toDataURL();
    });
    return Buffer.from(url.split(',')[1], 'base64');
  }
  /** Where a spot on the picture (0–1) is on the page. */
  async spot(x, y) {
    await this.picture();
    const { frame, box } = await this.#read();
    return [box.left + (frame.left + x * frame.width) * box.scale, box.top + (frame.top + y * frame.height) * box.scale];
  }
  /** Drags over the picture with the mouse, through spots given in 0–1. */
  async drag(...spots) {
    const path = [];
    for (const [x, y] of spots) path.push(await this.spot(x, y));
    await this.page.mouse.move(...path[0]);
    await this.page.mouse.down();
    for (const at of path.slice(1)) await this.page.mouse.move(...at, { steps: 8 });
    await this.page.mouse.up();
  }
}

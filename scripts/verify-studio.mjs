import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

// Test the extracted npm package independently of any starter markup.
export async function verifyStudio(archive, root) {
  const { default: studio } = await import(pathToFileURL(archive));
  const other = createServer((req, res) => res.end(JSON.stringify({ root: process.cwd(), services: {} })));
  await new Promise((resolve, reject) => other.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const port = other.address().port;
    const scripts = [];
    const context = {
      config: { root: pathToFileURL(root) },
      addDevToolbarApp() {},
      injectScript(stage, source) {
        assert.equal(stage, 'head-inline');
        scripts.push(source);
      },
    };
    for (const command of ['build', 'preview', 'sync']) {
      await studio({ port, start: true }).hooks['astro:config:setup']({ ...context, command });
    }
    await studio({ port, start: false }).hooks['astro:config:setup']({ ...context, command: 'dev' });
    assert.equal(scripts.length, 0);
    await studio({ port, start: true }).hooks['astro:config:setup']({ ...context, command: 'dev' });
    assert.equal(scripts.length, 1);

    const links = [];
    const legacy = {};
    const events = {};
    const document = {
      readyState: 'loading',
      addEventListener(name, fn) { events[name] = fn; },
      createElement(tag) {
        assert.equal(tag, 'a');
        return { style: {}, setAttribute() {} };
      },
      querySelectorAll: () => [legacy],
      querySelector(selector) {
        if (selector === '.site-nav') return { append: link => links.push(link) };
        if (selector === 'a.open-studio') return links[0];
      },
    };
    runInNewContext(scripts[0], { document });
    events.DOMContentLoaded();
    events['astro:page-load']();
    assert.equal(links.length, 1);
    const [button] = links;
    assert.match(button.textContent, /Open Studio/);
    assert.equal(button.target, '_blank');
    assert.match(button.rel, /noopener/);
    assert.match(button.href, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.notEqual(new URL(button.href).port, String(port));
    assert.equal(legacy.href, button.href);
    console.log('Verified the packaged development link, port conflict and production exclusion.');
  } finally {
    other.close();
  }
}

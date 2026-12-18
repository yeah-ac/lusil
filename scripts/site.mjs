import { cpSync, rmSync } from 'node:fs';

// Keep the static deployment identical to the directly served website.
const out = 'dist/site';
rmSync(out, { recursive: true, force: true });
for (const path of ['index.html', 'docs/index.html', 'docs/guide.js', 'screenshots.js', 'viewer.css', 'style.css', 'studio.png', 'studio', '_headers', 'fonts', 'favicon.svg', 'robots.txt', 'sitemap.xml', '404.html']) {
  cpSync('website/' + path, out + '/' + path, { recursive: true });
}

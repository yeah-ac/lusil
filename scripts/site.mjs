import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const out = 'dist/site';
rmSync(out, { recursive: true, force: true });
for (const path of ['index.html', 'docs/index.html', 'docs/guide.js', 'screenshots.js', 'viewer.css', 'studio.png', 'studio', '_headers']) cpSync('website/' + path, out + '/' + path, { recursive: true });
for (const name of ['favicon.svg','fonts/libre-caslon-text','fonts/libre-franklin']) {
  cpSync('starter/public/' + name, out + '/' + name, { recursive: true });
}
// Keep typography available on hosts that return 404 for standalone WOFF2 assets.
const css = readFileSync('website/style.css', 'utf8').replace(/url\((\/fonts\/[^)]+\.woff2)\)/g, (_, path) => {
  const font = readFileSync('starter/public' + path);
  return 'url(data:font/woff2;base64,' + font.toString('base64') + ')';
});
writeFileSync(out + '/style.css', css);
writeFileSync(out + '/robots.txt', 'User-agent: *\nAllow: /\nSitemap: https://lusil.yeah.ac/sitemap.xml\n');
writeFileSync(out + '/sitemap.xml', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://lusil.yeah.ac/</loc></url><url><loc>https://lusil.yeah.ac/docs/</loc></url></urlset>');
writeFileSync(out + '/404.html', `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<title>Page not found · Lusil</title><link rel="stylesheet" href="/style.css">
<main class="guide"><h1>Page not found</h1><p><a href="/">Lusil home</a> · <a href="/docs/">Documentation</a></p></main></html>`);

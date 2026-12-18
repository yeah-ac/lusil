// Build only the public samples. Never include a local library or the Studio server.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { build, preview } from 'astro';
import { addPlayground } from '../../demo/build.mjs';
import sharp from 'sharp';

const examples = [
  ['2HFe1VFPlyQ', '1632335479115-1e3db2cdd262', 'Philip Ho', 'Snow above the lake', ['mountains', 'water']],
  ['5EZC6WCaxnI', '1770380683226-1a72998f01f4', 'Sergei Gussev', 'Pines on rolling hills', ['forest', 'hills']],
  ['1RGXbyZJkqo', '1622298522852-1433fa950fe8', 'Neil Xia', 'Lakeside meadow', ['water', 'hills']],
  ['Mu3AITJoswM', '1652673014312-db623059baec', 'Geoffrey Meyer', 'Clouds over the lake', ['water', 'mountains']],
  ['A6zEkm3Xne0', '1641282359484-d95b6590a6a2', 'Benaja Germann', 'Wooded hillside', ['forest', 'hills']],
  ['qEDFQSOwo7o', '1689628918978-6fd2ea8d81c1', 'Adam Davis', 'Mountain reflections', ['mountains', 'water']],
];

const source = fileURLToPath(new URL('../', import.meta.url));
const demo = join(source, '../demo');
const cache = join(source, '.lusil');
mkdirSync(cache, { recursive: true });
const root = mkdtempSync(join(cache, 'demo-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
for (const path of ['src', 'public/fonts', 'public/favicon.svg', 'public/_headers', 'astro.config.mjs', 'package.json']) {
  cpSync(join(source, path), join(root, path), {
    recursive: true,
    filter: file => file !== join(source, 'src/data'),
  });
}
const site = {
  name: 'Field Notes',
  description: 'Explore six landscapes and a weekend in Paris, then try the Studio decisions behind both albums.',
  url: 'https://demo.lusil.yeah.ac',
  showLocations: true,
  about: 'Field Notes is the sample gallery from the Lusil Studio guide. The six landscape photographs link to their creators on Unsplash. The Paris portraits are AI-generated. The names, dates and map pins are illustrative.\n\nTry Studio uses example results from the local editor. Edits stay in your tab and never affect the public albums.',
  nav: [
    { label: 'All', href: '/all/' }, { label: 'Albums', href: '/albums/' },
    { label: 'Map', href: '/map/' }, { label: 'Themes', href: '/themes/original/' },
    { label: 'Try Studio', href: '/play/' },
  ],
  links: [{ label: 'About', href: '/about/' }, { label: 'Made with Lusil', href: 'https://lusil.yeah.ac/' }],
  footer: 'Landscapes via Unsplash · Fictional Paris portraits',
};
writeFileSync(join(root, 'site.config.mjs'), `export default ${JSON.stringify(site)};\n`);
const photos = examples.map(([id, image, author, caption, Keywords]) => {
  const url = w => `https://images.unsplash.com/photo-${image}?fit=crop&w=${w}&h=${w * 2 / 3}&q=85&fm=jpg`;
  return {
    id: `field-notes/${id}`, slug: id, file: url(2400), smallFile: url(900), fileWidth: 2400, smallWidth: 900,
    ExifImageWidth: 2400, ExifImageHeight: 1600, colors: [], Keywords,
    ImageDescription: `${caption} — ${author} / Unsplash`,
    unsplashId: id,
  };
});
// Prefer local images. A proxy or an offline terminal may block the CDN
// even when the browser can access it.
if (!process.argv.includes('--check') && !process.argv.includes('--export')) {
  mkdirSync(join(root, 'public/demo'));
  await Promise.all(photos.map(async photo => {
    try {
      const response = await fetch(photo.file, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      for (const [field, width] of [['file', 2400], ['smallFile', 900]]) {
        const path = `/demo/${photo.slug}-${width}.jpg`;
        await sharp(bytes).resize(width, width * 2 / 3).jpeg({ quality: 88 }).toFile(join(root, 'public', path));
        photo[field] = path;
      }
    } catch (error) {
      console.warn(`${photo.id}: ${error.message}. Loading from Unsplash in the browser.`);
    }
  }));
}
// The two generated portraits used to capture the real Studio walkthrough.
// Only the published JPEGs are included, never face boxes, embeddings or originals.
mkdirSync(join(root, 'public/paris'));
for (const [slug, caption, minute, latitude, longitude] of [
  ['seine', 'Four friends beside the Seine', '00', 48.861, 2.315],
  ['coffee', 'Friends drinking coffee by the river', '01', 48.8612, 2.3151],
]) {
  const file = `/paris/${slug}.jpg`;
  const smallFile = `/paris/${slug}-900.jpg`;
  const input = join(demo, 'photos', slug + '.jpg');
  cpSync(input, join(root, 'public', file));
  await sharp(input).resize(900).jpeg({ quality: 87 }).toFile(join(root, 'public', smallFile));
  photos.push({
    id: 'paris/' + slug, slug, file, smallFile, fileWidth: 1536, smallWidth: 900,
    ExifImageWidth: 1536, ExifImageHeight: 1024, colors: ['#795039', '#dcb968', '#394452'],
    ImageDescription: caption + ' · AI-generated portrait',
    Keywords: ['friends', 'autumn', 'Seine', 'France', 'Paris', 'June', 'Maya', 'Leo', 'Finn'],
    date: '15 Oct 2026', time: '13:' + minute, CreateDate: `2026-10-15T13:${minute}:00`,
    latitude, longitude,
  });
}
mkdirSync(join(root, 'src/data'));
writeFileSync(join(root, 'src/data/studio.json'), JSON.stringify({
  albums: {
    'field-notes': { title: 'Field Notes', notes: 'Six landscapes from the first import. Snow above the lake was the first pick.' },
    paris: { title: 'A weekend in Paris', notes: 'June, Maya, Leo and Finn by the Seine, one minute apart. These portraits are AI-generated. The names, date and locations are fictional examples.' },
  },
  flags: { [photos[0].smallFile]: 'pick', [photos.at(-1).smallFile]: 'pick' },
  ratings: { [photos[0].smallFile]: 5, [photos.at(-1).smallFile]: 4 },
}));
for (const page of ['studio.astro', 'themes/[theme].astro']) {
  cpSync(join(demo, page), join(root, 'src/pages', page));
}
const website = join(source, '../website');
cpSync(join(website, 'studio'), join(root, 'public/studio/images'), { recursive: true });
cpSync(join(website, 'screenshots.js'), join(root, 'public/studio/screenshots.js'));
cpSync(join(website, 'viewer.css'), join(root, 'public/studio/viewer.css'));

writeFileSync(join(root, 'src/data/photos.json'), JSON.stringify(photos));
// Customise only the disposable Field Notes layout. Its social images all
// use the same 900 × 600 crop, including the fallback for the home page.
const layout = join(root, 'src/layouts/Layout.astro');
const fieldNotes = readFileSync(layout, 'utf8')
  .replace('const theme = siteTheme(studio);', 'const theme = siteTheme(Astro.params.theme ? { site: { theme: Astro.params.theme } } : studio);')
  .replace('function openSearch(prefill) {', `const demoQuery = new URLSearchParams(location.search).get('q');
        if (demoQuery) openSearch(demoQuery);
        function openSearch(prefill) {`)
  .replace('<title>{title}</title>', `<title>{title}</title>
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />`)
  .replace('  ogImage,', `  ogImage = ${JSON.stringify(photos[0].smallFile)},`)
  .replace('content={String(ogWidth)}', 'content="900"')
  .replace('content={String(ogHeight)}', 'content="600"')
  .replace('</head>', `<style is:global>
      .site-nav a { opacity: 1 }
      .leaflet-container .photo-popup a.popup-link { color:var(--ink) }
      .photo-popup .popup-date { opacity:.9 }
      .site-nav a[href="/play/"] { text-decoration: underline; text-underline-offset: .3em }
      @media (max-width: 700px) {
        .site-header { position:relative }
        .site-nav { width: 100%; gap: .55rem; align-items: center; justify-content:space-between }
        .site-nav .search-btn { position:absolute; top:.75rem; right:0 }
        .site-nav a { font-size:clamp(.6875rem,3vw,.8125rem) }
        .site-nav a { padding-block: .4rem }
      }
      .footer { opacity: 1; gap: 1em; flex-wrap: wrap }
      .footer .profile-link { opacity: 1 }
    </style>
  </head>`);
writeFileSync(layout, fieldNotes);
// Give all four theme previews the same metadata as Studio's development preview.
const previewTile = join(root, 'src/components/Preview.astro');
writeFileSync(previewTile, readFileSync(previewTile, 'utf8').replace(
  "const theme = import.meta.env.DEV ?", "const theme = Astro.params.theme ?"
));
const tagPage = join(root, 'src/pages/tags/[id].astro');
writeFileSync(tagPage, readFileSync(tagPage, 'utf8').replace('<h2 ', '<h1 ').replace('</h2>', '</h1>'));
const home = join(root, 'src/pages/index.astro');
writeFileSync(home, readFileSync(home, 'utf8')
  .replace('.slice(0, 10)', '.slice(0, 5)')
  .replace('<h2>', '<h1>').replace('</h2>', '</h1>')
  .replace('{photos.length > 0 && <ul', `<nav class="demo-albums" aria-label="Featured albums">
    <a href="/albums/field-notes/">Field Notes · 6</a>
    <a href="/albums/paris/">A weekend in Paris · 2</a>
  </nav>
  <style>.demo-albums { display:flex; flex-wrap:wrap; gap:1rem 2rem; margin-bottom:1.75rem; text-underline-offset:.35em }</style>
  {photos.length > 0 && <ul`));

addPlayground(root, photos);
const options = { root, logLevel: 'warn' };
await build(options);
const landing = readFileSync(join(root, 'dist/index.html'), 'utf8');
assert.match(landing, /<h1[ >]/);
for (const property of ['og:title', 'og:description', 'og:image']) {
  assert.ok(landing.includes(`property="${property}"`), property);
}
const index = JSON.parse(readFileSync(join(root, 'dist/search-index.json'), 'utf8'));
assert.deepEqual(index.map(entry => entry.slug), photos.map(photo => photo.slug));
for (const photo of photos) {
  const page = readFileSync(join(root, 'dist/photo', photo.slug, 'index.html'), 'utf8');
  if (photo.unsplashId) assert.ok(page.includes(`https://unsplash.com/photos/${photo.unsplashId}`));
  else assert.ok(page.includes('AI-generated portrait'));
}
console.log(`Built ${photos.length} photos in two demo albums.`);
if (process.argv.includes('--export')) {
  const output = join(source, 'dist-demo');
  rmSync(output, { recursive: true, force: true });
  cpSync(join(root, 'dist'), output, { recursive: true });
} else if (!process.argv.includes('--check')) {
  const server = await preview(options);
  console.log(`Demo at http://localhost:${server.port}/ — press Ctrl+C to stop.`);
  process.once('SIGINT', () => process.exit(0));
  process.once('SIGTERM', () => process.exit(0));
}

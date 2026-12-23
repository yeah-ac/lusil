import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { demoPhotos, demoStudio, site } from '../demo/catalog.mjs';
import { template } from './template.mjs';
import { writeJsonAtomic } from '../packages/studio/lib/files.mjs';

const starter = resolve('starter');
const root = join(starter, '.lusil/dev');
const data = join(root, 'src/data');
const ready = join(root, '.seeded');
const require = createRequire(join(starter, 'package.json'));
if (!existsSync(join(starter, 'node_modules/astro')) || !existsSync('packages/studio/node_modules/sharp')) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'bootstrap'], { stdio: 'inherit' });
}

// Reserve Studio's preferred port when another project already occupies 4321.
async function available(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    probe.listen(port, 'localhost', () => probe.close(() => resolve(true)));
  });
}
let port = 4321;
while (port === Number(process.env.ADMIN_PORT || 4322) || !(await available(port))) port++;
const url = 'http://localhost:' + port;

// Refresh the starter code without copying any gallery data from the checkout.
for (let [name, content] of Object.entries(template())) {
  if (name === 'site.config.mjs') continue;
  if (name === 'lusil.config.mjs') content = Buffer.from(content.toString().replace('http://localhost:4321', url));
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file) || !readFileSync(file).equals(content)) writeFileSync(file, content);
}
const localSite = {
  ...site, url, locale: 'en-GB',
  nav: site.nav.filter(item => ['/all/', '/albums/', '/map/'].includes(item.href)),
  about: site.about.split('\n\n')[0],
};
writeFileSync(join(root, 'site.config.mjs'), 'export default ' + JSON.stringify(localSite) + ';\n');

// Keep Studio from treating the parent Lusil repository as a publishing target.
process.env.GIT_CEILING_DIRECTORIES = dirname(root);
if (!existsSync(ready)) {
  const sharp = require('sharp');
  const photos = demoPhotos();
  console.log('Preparing ' + photos.length + ' editable demo originals…');
  await Promise.all(photos.map(async photo => {
    const file = join(root, 'public/original', photo.id + '.jpg');
    photo.smallFile = '/small/' + photo.id + '.jpg';
    if (existsSync(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    let bytes;
    if (photo.unsplashId) {
      try {
        const response = await fetch(photo.file, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw Error('HTTP ' + response.status);
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw Error('Could not download ' + photo.id + '. Check internet access and retry npm run dev.', { cause: error });
      }
    } else bytes = readFileSync(join('demo/photos', photo.slug + '.jpg'));
    if ((await sharp(bytes).metadata()).format !== 'jpeg') throw Error('Invalid JPEG for ' + photo.id);
    writeFileSync(file, bytes);
  }));
  const overrides = photos.map(({ id, Keywords, ImageDescription, date, time, CreateDate, latitude, longitude }) =>
    [id, { Keywords, ImageDescription, date, time, CreateDate, latitude, longitude }]);
  writeJsonAtomic(join(data, 'photo-overrides.json'), Object.fromEntries(overrides));
  writeJsonAtomic(join(data, 'studio.json'), demoStudio(photos));
  execFileSync(process.execPath, ['packages/studio/build.mjs', '--root', root], { stdio: 'inherit' });
  writeFileSync(ready, 'Demo gallery initialised\n');
}

const astro = await import(pathToFileURL(require.resolve('astro')));
process.chdir(root);
await astro.dev({ root, server: { port, host: 'localhost' } });

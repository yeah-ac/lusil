import { cpSync, rmSync, writeFileSync } from 'node:fs';
const out = 'dist/site';
rmSync(out, { recursive: true, force: true });
cpSync('website', out, { recursive: true });
for (const name of ['favicon.svg','fonts/libre-caslon-text','fonts/libre-franklin']) {
  cpSync('starter/public/' + name, out + '/' + name, { recursive: true });
}
writeFileSync(out + '/robots.txt', 'User-agent: *\nAllow: /\nSitemap: https://lusil.yeah.ac/sitemap.xml\n');
writeFileSync(out + '/sitemap.xml', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://lusil.yeah.ac/</loc></url><url><loc>https://lusil.yeah.ac/docs/</loc></url></urlset>');

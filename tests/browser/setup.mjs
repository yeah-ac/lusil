import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seed } from './gallery.mjs';

/** Makes the demo gallery once for the whole run, and clears it away afterwards. */
export default async function () {
  const root = mkdtempSync(join(tmpdir(), 'lusil-browser-seed-'));
  process.env.LUSIL_TEST_GALLERY = root;
  await seed(root);
  return () => rmSync(root, { recursive: true, force: true });
}

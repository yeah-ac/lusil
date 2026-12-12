// Extract the exact CLI payload without Git history or build artefacts.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
if (process.argv.length !== 3) throw new Error('Provide an empty destination directory.');
execFileSync(process.execPath, ['dist/packages/create-lusil/index.mjs', resolve(process.argv[2])], { stdio: 'inherit' });

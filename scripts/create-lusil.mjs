#!/usr/bin/env node
import { chmodSync, mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import files from './template.json' with { type: 'json' };

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm create lusil@latest [directory]');
  process.exit(0);
}
if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Provide one directory name.');
let name = args[0];
if (!name && process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { name = (await rl.question('Where should your gallery live? [my-photos] ')).trim(); }
  finally { rl.close(); }
}
const target = resolve(name || 'my-photos');
if (existsSync(target) && readdirSync(target).length) throw new Error('Choose an empty directory. Nothing was changed.');
for (const [path, content] of Object.entries(files)) {
  if (path.includes('\\') || path.split('/').some(part => !part || part === '..' || part === '.')) throw new Error('Invalid template entry');
  const to = join(target, path);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, Buffer.from(content, 'base64'), { flag: 'wx' });
  if (process.platform !== 'win32' && /^admin\/(build|server|start)\.mjs$/.test(path)) chmodSync(to, 0o755);
}
console.log('Your Lusil gallery is ready in ' + target);
console.log('Open the folder, then run npm ci, npm run setup and npm run dev.');

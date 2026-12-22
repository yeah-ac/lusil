import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, realpathSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep, isAbsolute } from 'node:path';

const expand = (p) => resolve(String(p || '').replace(/^~(?=$|\/)/, homedir()));

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.upload-')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/**
 * Backs up originals (and their XMP sidecars), plus the curated data files,
 * to a folder or with a command. A folder can be an external disk or any
 * cloud-drive sync folder (Proton Drive, Dropbox, iCloud, OneDrive, Google
 * Drive). A command can be anything, e.g. `rclone copy "{originals}" remote:photos`.
 * Folder backups only ever add or update files; nothing is deleted there.
 */
export class Backup extends EventEmitter {
  constructor({ config, settings }) {
    super();
    this.config = config;
    this.settings = settings;
    this.running = false;
    this.log = [];
  }

  get options() {
    return this.settings.get('backup');
  }

  folder(target) {
    if (!target) throw new Error('Choose a backup folder first.');
    const path = expand(target);
    if (!existsSync(path) || !statSync(path).isDirectory()) {
      throw new Error('Folder unavailable. Connect the drive or create the folder and check its path.');
    }
    const rel = relative(realpathSync(this.config.root), realpathSync(path));
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) {
      throw new Error('Choose a folder outside this gallery so backup files stay out of the website.');
    }
    return path;
  }

  configure(value) {
    if (this.running) throw new Error('Wait for the current backup to finish.');
    const type = value.type;
    const target = String(value.target || '').trim();
    const command = String(value.command || '').trim();
    const includeData = Boolean(value.includeData);
    if (type === 'folder') this.folder(target);
    else if (type !== 'command' || !command) throw new Error('Enter a backup command.');
    const old = this.options;
    const changed = old.type !== type || (type === 'folder'
      ? old.target !== target || old.includeData !== includeData
      : old.command !== command);
    this.settings.replace('backup', { type, target, command, includeData, lastRun: changed ? null : old.lastRun });
    if (changed) this.log = [];
  }

  dataFiles() {
    const { overrides, taxonomy, studio, faceLabels } = this.config.data;
    return [overrides, taxonomy, studio, faceLabels].filter((p) => existsSync(p));
  }

  /** Files that are new or changed since they were last copied (folder mode). */
  pending() {
    const opts = this.options;
    if (opts.type !== 'folder' || !opts.target) return null;
    const target = this.folder(opts.target);
    let count = 0;
    let bytes = 0;
    for (const [source, dest] of this.pairs(target)) {
      const s = statSync(source);
      if (!existsSync(dest) || statSync(dest).size !== s.size || statSync(dest).mtimeMs < s.mtimeMs - 1000) {
        count += 1;
        bytes += s.size;
      }
    }
    return { count, bytes };
  }

  *pairs(target) {
    const originals = this.config.originalsDir;
    for (const file of walk(originals)) yield [file, join(target, 'originals', relative(originals, file))];
    const localDir = this.config.localDir || join(this.config.root, '.lusil');
    for(const dir of ['sources','develop']) {
      const path=join(localDir,dir);
      if(existsSync(path))for(const file of walk(path))if(!file.endsWith('.bak'))yield [file,join(target,'workspace',dir,relative(path,file))];
    }
    const collections=join(localDir,'collections.json');
    if(existsSync(collections))yield [collections,join(target,'workspace','collections.json')];
    if (this.options.includeData) for (const file of this.dataFiles()) yield [file, join(target, 'data', relative(this.config.root, file))];
  }

  status() {
    const opts = this.options;
    let pending = null;
    let folderError = null;
    try {
      pending = this.pending();
    } catch (error) { folderError = error.message; }
    return {
      type: opts.type,
      configured: opts.type === 'folder' ? Boolean(opts.target) : Boolean(opts.command),
      target: opts.target,
      command: opts.command,
      includeData: opts.includeData,
      folderError,
      lastRun: opts.lastRun,
      running: this.running,
      pending,
      log: this.log.slice(-30),
    };
  }

  append(line) {
    this.log.push(line);
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    this.emit('status', this.status());
  }

  async run() {
    if (this.running) throw new Error('A backup is already running.');
    const opts = this.options;
    this.running = true;
    this.log = [];
    this.emit('status', this.status());
    try {
      if (opts.type === 'command') await this.runCommand(opts.command);
      else await this.runFolder(opts.target);
      this.settings.update('backup', { lastRun: { at: new Date().toISOString(), ok: true } });
    } catch (error) {
      this.append(`Failed: ${error.message}`);
      this.settings.update('backup', { lastRun: { at: new Date().toISOString(), ok: false, error: error.message } });
    } finally {
      this.running = false;
      this.emit('status', this.status());
    }
  }

  async runFolder(targetPath) {
    const target = this.folder(targetPath);
    let copied = 0;
    let skipped = 0;
    for (const [source, dest] of this.pairs(target)) {
      const s = statSync(source);
      if (existsSync(dest) && statSync(dest).size === s.size && statSync(dest).mtimeMs >= s.mtimeMs - 1000) {
        skipped += 1;
        continue;
      }
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(source, dest);
      utimesSync(dest, s.atime, s.mtime);
      copied += 1;
      if (copied % 25 === 0) this.append(`${copied} files copied…`);
      await new Promise((r) => setImmediate(r));
    }
    this.append(`Done: ${copied} copied, ${skipped} already up to date → ${target}`);
  }

  runCommand(template) {
    if (!template) throw new Error('Set a backup command first.');
    const command = template
      .replaceAll('{originals}', this.config.originalsDir)
      .replaceAll('{root}', this.config.root)
      .replaceAll('{data}', dirname(this.config.data.overrides));
    this.append(`$ ${command}`);
    return new Promise((resolve, reject) => {
      const child = process.platform === 'win32'
        ? spawn('cmd', ['/c', command], { cwd: this.config.root })
        : spawn('sh', ['-c', command], { cwd: this.config.root });
      const onData = (chunk) => String(chunk).split(/\r?\n/).filter(Boolean).forEach((l) => this.append(l));
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Command exited with code ${code}`))));
    });
  }
}

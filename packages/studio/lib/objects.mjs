/** Click to select: finds the outline of whatever was clicked, using SAM 2.1 on this computer. */
import { fork } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchChecked } from './models.mjs';

const FROM = 'https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/b9034919d2d898944252ac8984061e0efa48ed21/onnx/';
/** name: [bytes, SHA-256]. The .onnx files look for their _data by name, so the names must stay. */
const FILES = {
  'vision_encoder_fp16.onnx': [314925, '7773e79d589dada8e1e630cc7eb18b17b2c5b4faeb1eaab5ebf9df618ecbd50a'],
  'vision_encoder_fp16.onnx_data': [67005504, 'a4dd3759e9b6a476d991fb3493787992e78777e51462695e1bede71ae258103e'],
  'prompt_encoder_mask_decoder_fp16.onnx': [229799, '00ac7200451f246e8307aa1a1648113f47dc45625738406403a0e6b86c69fc55'],
  'prompt_encoder_mask_decoder_fp16.onnx_data': [10454016, '027b457a53f5bd76bb401c59555448451d04b4eab6d2f6a6758406b40133ee2c'],
};
export const objectsSize = Object.values(FILES).reduce((sum, [bytes]) => sum + bytes, 0);
export const objectsPath = (dir) => join(dir, 'models', 'objects', 'sam2.1-tiny');
export const objectsInstalled = (dir) => Object.keys(FILES).every((name) => existsSync(join(objectsPath(dir), name)));

export async function installObjects(dir, progress) {
  const folder = objectsPath(dir);
  mkdirSync(folder, { recursive: true });
  let done = 0;
  for (const [name, [bytes, digest]] of Object.entries(FILES)) {
    const target = join(folder, name);
    if (!existsSync(target)) await fetchChecked(FROM + name, target, digest, 'Object mask model', (n) => progress((done + n) / objectsSize));
    done += bytes;
    progress(done / objectsSize);
  }
}

/**
 * Runs the model in a process of its own, so a graphics driver that crashes can't take Studio with it.
 * The process starts when it is first needed and goes after five quiet minutes.
 */
export class Objects {
  constructor(dir) {
    this.dir = dir;
    this.jobs = new Map();
    this.count = 0;
    this.processor = false;
  }
  get installed() {
    return objectsInstalled(this.dir);
  }
  start() {
    const child = fork(fileURLToPath(new URL('./object-worker.mjs', import.meta.url)), [objectsPath(this.dir), this.processor ? 'cpu' : 'webgpu'], {
      serialization: 'advanced',
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child.on('message', ({ id, error, ...result }) => {
      const job = this.jobs.get(id);
      this.jobs.delete(id);
      if (error) job?.reject(Error(error));
      else job?.resolve(result);
      this.rest();
    });
    child.on('error', () => {});
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      if (!this.jobs.size) return;
      if (this.processor) {
        for (const job of this.jobs.values()) job.reject(Error('Could not select that. Try again.'));
        return this.jobs.clear();
      }
      // The graphics chip let us down: do the same work on the processor from now on.
      this.processor = true;
      this.start();
      for (const [id, job] of this.jobs) this.child.send({ id, ...job.message });
    });
    this.child = child;
    this.hold();
  }
  /** An idle model never keeps Studio from closing, but one at work is waited for. */
  hold() {
    const way = this.jobs.size ? 'ref' : 'unref';
    this.child?.[way]();
    this.child?.channel?.[way]();
  }
  rest() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.dismiss(), 5 * 60000);
    this.timer.unref();
  }
  dismiss() {
    clearTimeout(this.timer);
    const { child } = this;
    this.child = null;
    child?.kill('SIGKILL'); // Some graphics drivers crash on the way out, so don't let it tidy up.
  }
  async ask(message) {
    if (!this.installed) throw Error('Download Object masks in Settings → Downloads first.');
    if (!this.child) this.start();
    const id = ++this.count;
    clearTimeout(this.timer);
    try {
      return await new Promise((resolve, reject) => {
        this.jobs.set(id, { message, resolve, reject });
        this.hold();
        this.child.send({ id, ...message }, (error) => error && this.child?.connected && reject(error));
      });
    } finally {
      this.hold();
    }
  }
  /** Studies a photo ahead of the first click. This is the slow part. */
  look(photo, file) {
    return this.ask({ photo, file });
  }
  /**
   * What the clicks select, as an 8-bit map of rasterSize(). `points` are [x, y, 1 to add or 0 to take away] in
   * percentages, and may say how much to take: 0 the whole object, 1 a detail, 2 a part. Without that the
   * likeliest is used, and the points come back with it written in. `quick` gives a rough outline sooner.
   */
  async find(photo, file, points, quick = false) {
    const { map, ...rest } = await this.ask({ photo, file, points, quick });
    return { ...rest, data: Buffer.from(map.buffer, map.byteOffset, map.byteLength) };
  }
}

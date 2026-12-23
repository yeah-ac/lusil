import { parentPort } from 'node:worker_threads';
import { work } from './painting.mjs';

parentPort.on('message', (task) => {
  work(task);
  parentPort.postMessage('done');
});

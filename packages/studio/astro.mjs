/**
 * Lusil Studio for Astro sites.
 *
 *   // astro.config.mjs
 *   import lusilStudio from '@lusil/studio/astro';
 *   export default defineConfig({ integrations: [lusilStudio()] });
 *
 * During `astro dev` it starts Studio next to the site (unless one is already
 * running on the port) and adds a "Lusil Studio" app to Astro's dev toolbar:
 * open the photo or tag you're looking at in Studio, see the chosen site theme
 * and preview the others. Under `astro build` it does nothing, and Astro never
 * ships the dev toolbar, so a production site contains no Studio at all.
 *
 * Options: port (4322), start (false to only add the toolbar app; the
 * LUSIL_STUDIO=off environment variable does the same).
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 15-4.5-4.5L8 19"/></svg>';

const CONFIG_FILES = ['lusil.config.mjs', 'lusil.config.js', 'lusil.config.json'];

const host = '127.0.0.1';

function availablePort(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error) => error.code === 'EADDRINUSE' ? resolve(null) : reject(error));
    probe.listen(port, host, () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
  });
}

async function studioPort(root, preferred) {
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535) {
    throw new Error('ADMIN_PORT must be a port number between 1 and 65535.');
  }
  if (await availablePort(preferred)) return preferred;
  // A standalone Studio for this gallery may already be running.
  try {
    const response = await fetch(`http://${host}:${preferred}/api/state`, {
      redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    const state = await response.json();
    if (response.ok && state.services && realpathSync(state.root) === realpathSync(root)) return preferred;
  } catch {
    // An unrelated server owns this port. Keep the two projects separate.
  }
  return availablePort(0);
}

/** The site's themes and the chosen one, read fresh so Studio edits show up. */
async function siteInfo(root) {
  let user = {};
  for (const name of CONFIG_FILES) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    try {
      user = name.endsWith('.json')
        ? JSON.parse(readFileSync(path, 'utf-8'))
        : (await import(`${pathToFileURL(path).href}?t=${Date.now()}`)).default || {};
    } catch {
      user = {};
    }
    break;
  }
  const studioPath = join(root, user.data?.studio || 'src/data/studio.json');
  let chosen = null;
  try {
    chosen = JSON.parse(readFileSync(studioPath, 'utf-8')).site?.theme || null;
  } catch {
    // No studio.json yet.
  }
  const themes = (user.site?.themes || []).map(({ id, name }) => ({ id, name }));
  return { themes, chosen: chosen || themes[0]?.id || null };
}

export default function lusilStudio({ port = Number(process.env.ADMIN_PORT || 4322), start = process.env.LUSIL_STUDIO !== 'off' } = {}) {
  const preferred = port;
  let root = null;
  let child = null;

  const stop = () => {
    if (child && child.exitCode === null) child.kill();
    child = null;
  };

  return {
    name: 'lusil-studio',
    hooks: {
      'astro:config:setup': async ({ command, config, addDevToolbarApp, injectScript }) => {
        if (command !== 'dev') return;
        root = fileURLToPath(config.root);
        if (start) {
          port = await studioPort(root, preferred);
          const script = readFileSync(new URL('./lib/gallery-link.js', import.meta.url), 'utf8');
          injectScript('head-inline', script.replace('__STUDIO_URL__', `http://${host}:${port}/`));
        }
        addDevToolbarApp({
          id: 'lusil-studio',
          name: 'Lusil Studio',
          icon: ICON,
          entrypoint: fileURLToPath(new URL('./toolbar-app.mjs', import.meta.url)),
        });
      },

      'astro:server:setup': async ({ toolbar, logger }) => {
        if (!root) return;
        const url = `http://127.0.0.1:${port}`;

        if (start && !child && (await availablePort(port))) {
          // start.mjs installs Studio's packages first if they're missing (first run in a checkout).
          child = spawn(process.execPath, [fileURLToPath(new URL('./start.mjs', import.meta.url)), '--port', String(port), '--root', root], {
            cwd: root,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          // Hold back errors until Studio is up: losing the port to another dev
          // server started at the same moment is reported in one line, not a stack.
          let started = false;
          let early = '';
          const lines = (chunk) => String(chunk).split('\n').map((l) => l.trim()).filter(Boolean);
          child.stdout.on('data', (chunk) => {
            if (String(chunk).includes('Lusil Studio →')) started = true;
            for (const line of lines(chunk)) logger.info(line);
          });
          child.stderr.on('data', (chunk) => {
            if (!started) early += chunk;
            else for (const line of lines(chunk)) logger.warn(line);
          });
          child.once('exit', (code) => {
            if (/EADDRINUSE/.test(early)) logger.info(`Studio is already running at ${url}`);
            else if (code) {
              for (const line of lines(early)) logger.warn(line);
              logger.warn(`Studio stopped (exit ${code}). Run npm run admin to start it on its own.`);
            }
            child = null;
          });
          process.once('exit', stop);
        } else if (start && !child) {
          logger.info(`Studio is already running at ${url}`);
        }

        const send = async () => {
          const running = Boolean(child) || !(await availablePort(port));
          toolbar.send('lusil-studio:info', { url, running, ...(await siteInfo(root)) });
        };
        toolbar.onAppInitialized('lusil-studio', send);
        toolbar.on('lusil-studio:refresh', send);
      },

      'astro:server:done': stop,
    },
  };
}

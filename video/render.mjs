import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSoundtrack } from './audio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SCENE_FILE = path.join(__dirname, 'scene.html');
const OUTPUT_DIR = path.join(REPO_ROOT, 'media');
const OUTPUT_VIDEO = path.join(OUTPUT_DIR, 'vesper-launch.mp4');

const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/google-chrome-stable';
const FFMPEG_BIN = process.env.FFMPEG_BIN || '/usr/bin/ffmpeg';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 60;
const TOTAL_FRAMES = 2880; // 48.0 seconds at 60fps
const SOUNDTRACK_WAV = '/tmp/vesper-soundtrack.wav';

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) {
          for (const handler of handlers) {
            handler(msg.params);
          }
        }
      }
    });

    ws.addEventListener('close', () => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error(`CDP WebSocket closed while waiting for ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  static async connect(wsUrl) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const onOpen = () => {
        ws.removeEventListener('error', onError);
        resolve(new CdpClient(ws));
      };
      const onError = (err) => {
        ws.removeEventListener('open', onOpen);
        reject(new Error(`Failed to connect CDP WebSocket (${wsUrl}): ${err.message ?? err}`));
      };
      ws.addEventListener('open', onOpen, { once: true });
      ws.addEventListener('error', onError, { once: true });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method) {
    return new Promise((resolve) => {
      const set = this.listeners.get(method) ?? new Set();
      const wrapped = (params) => {
        set.delete(wrapped);
        resolve(params);
      };
      set.add(wrapped);
      this.listeners.set(method, set);
    });
  }

  close() {
    this.ws.close();
  }
}

const FONT_DIR = path.join(
  REPO_ROOT,
  'node_modules',
  'next',
  'dist',
  'next-devtools',
  'server',
  'font',
);

const FONT_ROUTES = new Map([
  ['/fonts/geist-latin.woff2', path.join(FONT_DIR, 'geist-latin.woff2')],
  ['/fonts/geist-mono-latin.woff2', path.join(FONT_DIR, 'geist-mono-latin.woff2')],
]);

const ASSETS_DIR = path.join(__dirname, 'assets');

const ASSET_ROUTES = new Map([
  [
    '/assets/factory-desktop-shell.png',
    {
      filePath: path.join(ASSETS_DIR, 'factory-desktop-shell.png'),
      contentType: 'image/png',
    },
  ],
  [
    '/assets/factory-logo.svg',
    {
      filePath: path.join(ASSETS_DIR, 'factory-logo.svg'),
      contentType: 'image/svg+xml',
    },
  ],
  [
    '/assets/demo-1-paused.png',
    {
      filePath: path.join(ASSETS_DIR, 'demo-1-paused.png'),
      contentType: 'image/png',
    },
  ],
  [
    '/assets/demo-2-channels.png',
    {
      filePath: path.join(ASSETS_DIR, 'demo-2-channels.png'),
      contentType: 'image/png',
    },
  ],
  [
    '/assets/demo-3-approved.png',
    {
      filePath: path.join(ASSETS_DIR, 'demo-3-approved.png'),
      contentType: 'image/png',
    },
  ],
  [
    '/assets/demo-4-trace.png',
    {
      filePath: path.join(ASSETS_DIR, 'demo-4-trace.png'),
      contentType: 'image/png',
    },
  ],
  [
    '/assets/site-home.png',
    {
      filePath: path.join(ASSETS_DIR, 'site-home.png'),
      contentType: 'image/png',
    },
  ],
]);

async function startStaticServer(sceneHtml) {
  const fontBuffers = new Map();
  for (const [route, filePath] of FONT_ROUTES) {
    try {
      fontBuffers.set(route, await fs.readFile(filePath));
    } catch {
      // Fall back to system/web fonts if local woff2 is unavailable
    }
  }

  const assetBuffers = new Map();
  for (const [route, { filePath, contentType }] of ASSET_ROUTES) {
    assetBuffers.set(route, {
      buffer: await fs.readFile(filePath),
      contentType,
    });
  }

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/' || pathname === '/scene.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(sceneHtml);
      return;
    }
    const fontBuf = fontBuffers.get(pathname);
    if (fontBuf) {
      res.writeHead(200, {
        'Content-Type': 'font/woff2',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(fontBuf);
      return;
    }
    const asset = assetBuffers.get(pathname);
    if (asset) {
      res.writeHead(200, {
        'Content-Type': asset.contentType,
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(asset.buffer);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    url: `http://127.0.0.1:${address.port}/scene.html`,
  };
}

async function launchChrome() {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--window-size=${WIDTH},${HEIGHT}`,
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-ipc-flooding-protection',
    '--disable-extensions',
    '--font-render-hinting=none',
    'about:blank',
  ];

  const chrome = spawn(CHROME_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsEndpoint = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timeout = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools endpoint.\n${stderrBuf}`));
    }, 15000);

    chrome.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });

    chrome.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited prematurely with code ${code}.\n${stderrBuf}`));
    });
  });

  const debugPort = new URL(wsEndpoint).port;
  const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget) {
    chrome.kill('SIGKILL');
    throw new Error('No inspectable Chrome page target found.');
  }

  return { chrome, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

function writeFrame(stream, buffer) {
  if (stream.write(buffer)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => stream.once('drain', resolve));
}

async function main() {
  const startedAt = Date.now();
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const sceneHtml = await fs.readFile(SCENE_FILE, 'utf8');

  const { server, url } = await startStaticServer(sceneHtml);
  const { chrome, pageWsUrl } = await launchChrome();
  let cdp = null;

  const audioStartedAt = Date.now();
  await generateSoundtrack(SOUNDTRACK_WAV, TOTAL_FRAMES / FPS);
  const audioSec = ((Date.now() - audioStartedAt) / 1000).toFixed(2);
  console.log(
    `Synthesized ${(TOTAL_FRAMES / FPS).toFixed(1)}s stereo soundtrack -> ${SOUNDTRACK_WAV} (${audioSec}s)`,
  );

  const ffmpeg = spawn(
    FFMPEG_BIN,
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-framerate',
      String(FPS),
      '-i',
      '-',
      '-i',
      SOUNDTRACK_WAV,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '16',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      OUTPUT_VIDEO,
    ],
    { stdio: ['pipe', 'inherit', 'pipe'] },
  );

  let ffmpegStderr = '';
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegStderr += chunk.toString('utf8');
  });

  try {
    cdp = await CdpClient.connect(pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 0, g: 0, b: 0, a: 1 },
    });

    const loadFired = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url });
    await loadFired;

    // Wait for web fonts (Geist / Geist Mono) with graceful timeout fallback
    await cdp.send('Runtime.evaluate', {
      expression:
        'Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 4000))]).then(() => typeof window.__renderFrame)',
      awaitPromise: true,
      returnByValue: true,
    });

    // Wait for all <img> elements to finish loading and decoding before frame 0
    const imgCheck = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const imgs = Array.from(document.images);
        const deadline = Date.now() + 10000;

        await Promise.all(
          imgs.map(async (img) => {
            if (!img.complete) {
              await new Promise((resolve, reject) => {
                const remaining = Math.max(1, deadline - Date.now());
                const timer = setTimeout(
                  () => reject(new Error('Timed out loading image: ' + img.src)),
                  remaining,
                );
                img.addEventListener(
                  'load',
                  () => {
                    clearTimeout(timer);
                    resolve();
                  },
                  { once: true },
                );
                img.addEventListener(
                  'error',
                  () => {
                    clearTimeout(timer);
                    reject(new Error('Failed to load image: ' + img.src));
                  },
                  { once: true },
                );
              });
            }
            if (!img.complete || img.naturalWidth <= 0) {
              throw new Error('Image failed to load: ' + img.src);
            }
            if (typeof img.decode === 'function') {
              const remaining = Math.max(1, deadline - Date.now());
              await Promise.race([
                img.decode(),
                new Promise((_, reject) =>
                  setTimeout(
                    () => reject(new Error('Timed out decoding image: ' + img.src)),
                    remaining,
                  ),
                ),
              ]);
            }
          }),
        );

        const allReady = imgs.every((img) => img.complete && img.naturalWidth > 0);
        if (!allReady) {
          throw new Error('One or more images failed to load cleanly.');
        }
        return { count: imgs.length, ready: allReady };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (imgCheck.exceptionDetails) {
      const msg =
        imgCheck.exceptionDetails.exception?.description ||
        imgCheck.exceptionDetails.text ||
        'Unknown image load error';
      throw new Error(`Scene image readiness failed: ${msg}`);
    }
    if (!imgCheck.result?.value?.ready) {
      throw new Error('Scene images did not finish loading and decoding.');
    }

    const check = await cdp.send('Runtime.evaluate', {
      expression: 'typeof window.__renderFrame === "function"',
      returnByValue: true,
    });
    if (!check.result?.value) {
      throw new Error('scene.html did not expose window.__renderFrame(frame, total, fps).');
    }

    console.log(
      `Rendering ${TOTAL_FRAMES} frames (${WIDTH}x${HEIGHT} @ ${FPS}fps) -> ${path.relative(REPO_ROOT, OUTPUT_VIDEO)}`,
    );

    for (let frame = 0; frame < TOTAL_FRAMES; frame++) {
      await cdp.send('Runtime.evaluate', {
        expression: `window.__renderFrame(${frame}, ${TOTAL_FRAMES}, ${FPS});`,
        returnByValue: false,
      });

      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });

      await writeFrame(ffmpeg.stdin, Buffer.from(data, 'base64'));

      if ((frame + 1) % 150 === 0 || frame === TOTAL_FRAMES - 1) {
        const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        console.log(`  [${frame + 1}/${TOTAL_FRAMES}] frames rendered (${elapsedSec}s elapsed)`);
      }
    }

    ffmpeg.stdin.end();
    const exitCode = await new Promise((resolve) => ffmpeg.once('close', resolve));
    if (exitCode !== 0) {
      throw new Error(`ffmpeg exited with code ${exitCode}:\n${ffmpegStderr}`);
    }

    const stat = await fs.stat(OUTPUT_VIDEO);
    const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `Done: ${OUTPUT_VIDEO} (${(stat.size / (1024 * 1024)).toFixed(2)} MB) in ${totalSec}s`,
    );
  } finally {
    if (cdp) cdp.close();
    chrome.kill('SIGTERM');
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

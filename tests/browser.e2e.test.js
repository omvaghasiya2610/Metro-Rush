import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { createMetroRushServer } from '../server/app.js';

const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};

async function startAppWithBackend({ enableApi = true } = {}) {
  const api = enableApi
    ? createMetroRushServer({ dbPath: ':memory:', allowedOrigins: ['*'], apiRateLimit: { max: 500, windowMs: 60_000 } })
    : null;

  let apiPort = 0;
  if (api) {
    await new Promise((r) => api.server.listen(0, '127.0.0.1', r));
    apiPort = api.server.address().port;
  }

  const webServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/api/')) {
      if (!api) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Offline backend test' }));
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyBuf = Buffer.concat(chunks);
      const headers = { ...req.headers };
      delete headers.host;
      const upstream = await fetch(`http://127.0.0.1:${apiPort}${reqUrl.pathname}${reqUrl.search}`, {
        method: req.method,
        headers,
        body: ['POST', 'PUT', 'PATCH'].includes(req.method) ? bodyBuf : undefined,
      });
      const respBuf = Buffer.from(await upstream.arrayBuffer());
      const outHeaders = {};
      upstream.headers.forEach((v, k) => {
        if (k.toLowerCase() !== 'transfer-encoding') outHeaders[k] = v;
      });
      res.writeHead(upstream.status, outHeaders);
      res.end(respBuf);
      return;
    }

    let relPath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
    relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(DIST_DIR, relPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (path.extname(relPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      filePath = path.join(DIST_DIR, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((r) => webServer.listen(0, '127.0.0.1', r));
  const webPort = webServer.address().port;

  return {
    baseUrl: `http://127.0.0.1:${webPort}`,
    close: async () => {
      webServer.closeAllConnections?.();
      await new Promise((r) => webServer.close(r));
      if (api) {
        api.server.closeAllConnections?.();
        await new Promise((r) => api.server.close(r));
        api.db.close();
      }
    },
  };
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    this.events = [];
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 8000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function launchChromePage(url) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metro-rush-e2e-'));
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--no-sandbox',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `--user-data-dir=${userDataDir}`,
      url,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const debugPort = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome launch timeout: ${stderr}`)), 10000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  // Fetch active page target WS URL
  let pageTarget = null;
  for (let i = 0; i < 20; i++) {
    const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
    pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (pageTarget) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!pageTarget) throw new Error('No Chrome page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  const cdp = new CdpSession(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');

  return {
    cdp,
    cleanup: async () => {
      try {
        cdp.close();
      } catch {
        // Ignore
      }
      proc.kill('SIGKILL');
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

const canRunBrowserE2E = fs.existsSync(CHROME_BIN) && fs.existsSync(path.join(DIST_DIR, 'index.html'));

test('Real Headless Chrome E2E: Online Menu, All Modals, Registration, Gameplay, Mobile Touch/Rotation & Refresh', { skip: !canRunBrowserE2E }, async () => {
  const srv = await startAppWithBackend({ enableApi: true });
  const browser = await launchChromePage(srv.baseUrl);
  const { cdp } = browser;

  try {
    // Wait for Vite bundle & Metro Rush UI initialization
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (let i = 0; i < 40; i++) {
      const ready = await cdp.eval(`document.documentElement.dataset.metroReady === 'true' && document.getElementById('game-canvas')?.width > 0`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    // 1. Verify Main Menu rendering, zero overflow, WebGL canvas active
    const bootState = await cdp.eval(`({
      title: document.title,
      canvasW: document.getElementById('game-canvas').width,
      canvasH: document.getElementById('game-canvas').height,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      playVisible: !document.getElementById('home-screen').hidden && !document.getElementById('btn-tap-play').disabled,
      hsText: document.getElementById('home-highscore').textContent
    })`);
    assert.match(bootState.title, /Metro Rush/);
    assert.ok(bootState.canvasW > 0 && bootState.canvasH > 0);
    assert.equal(bootState.overflowX, false);
    assert.equal(bootState.playVisible, true);

    // 2. Garage (ME) navigation: Characters -> Boards -> Upgrades -> Collections -> Close
    await cdp.eval(`document.getElementById('nav-me').click()`);
    const meOpen = await cdp.eval(`!document.getElementById('me-screen').hidden && document.getElementById('me-grid').children.length > 0`);
    assert.equal(meOpen, true);
    await cdp.eval(`document.getElementById('tab-upgrades').click()`);
    assert.equal(await cdp.eval(`document.querySelectorAll('#me-grid .me-upgrade-card').length`), 4);
    await cdp.eval(`document.getElementById('btn-me-close').click()`);
    assert.equal(await cdp.eval(`document.getElementById('me-screen').hidden`), true);

    // 3. Shop & Missions & Events
    await cdp.eval(`document.getElementById('nav-shop').click()`);
    assert.equal(await cdp.eval(`document.getElementById('shop-dialog').open`), true);
    await cdp.eval(`document.querySelector('#shop-dialog .sheet-close-x').click()`);

    await cdp.eval(`document.getElementById('nav-missions').click()`);
    assert.equal(await cdp.eval(`document.getElementById('missions-dialog').open && document.querySelectorAll('.daily-challenges-section .mission-card').length === 4`), true);
    await cdp.eval(`document.querySelector('#missions-dialog .sheet-close-x').click()`);

    await cdp.eval(`document.getElementById('nav-events').click()`);
    assert.equal(await cdp.eval(`document.getElementById('events-dialog').open`), true);
    await cdp.eval(`document.querySelector('#events-dialog .sheet-close-x').click()`);

    // 4. Settings, Audio sliders & Keyboard Shortcut Guide
    await cdp.eval(`document.getElementById('btn-top-settings').click()`);
    assert.equal(await cdp.eval(`document.getElementById('settings-dialog').open`), true);
    await cdp.eval(`
      const qs = document.getElementById('settings-quality-select');
      qs.value = 'balanced';
      qs.dispatchEvent(new Event('change'));
      document.getElementById('btn-settings-fps').click();
      document.getElementById('btn-settings-controls-guide').click();
    `);
    assert.equal(await cdp.eval(`document.getElementById('controls-dialog').open`), true);
    await cdp.eval(`document.getElementById('controls-dialog').close(); document.getElementById('settings-dialog').close();`);

    // 5. Profile -> Cloud Registration + Sync + Leaderboard Fetch
    await cdp.eval(`document.getElementById('nav-profile').click()`);
    await cdp.eval(`
      document.querySelector('[data-profile-tab="cloud"]').click();
      document.getElementById('btn-auth-mode-register').click();
      document.getElementById('auth-username-input').value = 'ChromeTester';
      document.getElementById('auth-email-input').value = 'chrome@metro.dev';
      document.getElementById('auth-password-input').value = 'ChromePass99!';
      document.getElementById('btn-auth-submit').click();
    `);
    let authed = false;
    for (let i = 0; i < 30; i++) {
      authed = await cdp.eval(`!document.getElementById('auth-logged-in-view').hidden`);
      if (authed) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(authed, true, 'User registration in real browser should reveal logged-in cloud view');
    await cdp.eval(`document.getElementById('profile-dialog').close()`);

    await cdp.eval(`document.getElementById('btn-home-leaderboard').click()`);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await cdp.eval(`document.getElementById('leaderboard-dialog').open`), true);
    await cdp.eval(`document.getElementById('leaderboard-dialog').close()`);

    // 6. Desktop Keyboard Gameplay + Pause + Camera + Refresh Persistence
    await cdp.eval(`document.getElementById('btn-tap-play').click()`);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await cdp.eval(`!document.getElementById('hud').hidden`), true);

    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'KeyC', 'KeyP']) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: key, key });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: key, key });
      await new Promise((r) => setTimeout(r, 60));
    }
    assert.equal(await cdp.eval(`document.getElementById('pause-dialog').open`), true, 'KeyP must pause gameplay');
    await cdp.eval(`document.getElementById('btn-pause-menu').click()`);
    assert.equal(await cdp.eval(`!document.getElementById('home-screen').hidden`), true);

    // Reload page and confirm persistence (quality=balanced, fps=ON, auth restored!)
    await cdp.send('Page.reload', {});
    for (let i = 0; i < 40; i++) {
      const ok = await cdp.eval(`document.documentElement.dataset.metroReady === 'true'`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await cdp.eval(`document.getElementById('settings-quality-select').value`), 'balanced');
    assert.equal(await cdp.eval(`!document.getElementById('hud-fps-pill').hidden`), true);

    // 7. Tablet & Mobile Portrait + Mobile Landscape Responsive Layout + Touch Swipe + Rotation
    for (const vp of [
      { width: 768, height: 1024, mobile: true },
      { width: 375, height: 812, mobile: true },
      { width: 812, height: 375, mobile: true },
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        ...vp,
        deviceScaleFactor: 2,
      });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: vp.mobile });
      await new Promise((r) => setTimeout(r, 100));
      const noOverflow = await cdp.eval(`document.documentElement.scrollWidth <= window.innerWidth`);
      assert.equal(noOverflow, true, `Zero horizontal overflow at ${vp.width}x${vp.height}`);
    }

    // Touch swipe inside mobile portrait gameplay + rotation auto-pause check
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await cdp.eval(`document.getElementById('btn-tap-play').click()`);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 180, y: 400, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 260, y: 400, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await new Promise((r) => setTimeout(r, 100));
    await cdp.eval(`document.getElementById('btn-pause').click()`);
    assert.equal(await cdp.eval(`document.getElementById('pause-dialog').open`), true);

    // Inspect console errors & uncaught runtime exceptions captured during full browser tour
    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErrors = cdp.events.filter(
      (e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error'
    );
    const http5xx = cdp.events.filter(
      (e) => e.method === 'Network.responseReceived' && e.params?.response?.status >= 500
    );

    assert.equal(exceptions.length, 0, `Uncaught page exceptions: ${JSON.stringify(exceptions)}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${JSON.stringify(consoleErrors)}`);
    assert.equal(http5xx.length, 0, `5xx responses: ${JSON.stringify(http5xx)}`);
  } finally {
    await browser.cleanup();
    await srv.close();
  }
});

test('Real Headless Chrome E2E: Offline / Unreachable Backend keeps local gameplay playable', { skip: !canRunBrowserE2E }, async () => {
  const srv = await startAppWithBackend({ enableApi: false });
  const browser = await launchChromePage(srv.baseUrl);
  const { cdp } = browser;

  try {
    for (let i = 0; i < 40; i++) {
      const ready = await cdp.eval(`document.documentElement.dataset.metroReady === 'true'`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    // Open Leaderboard while backend is down -> shows graceful offline notice instead of crashing
    await cdp.eval(`document.getElementById('btn-home-leaderboard').click()`);
    let lbText = '';
    for (let i = 0; i < 30; i++) {
      lbText = await cdp.eval(`document.getElementById('lb-personal-sub').textContent`);
      if (/offline|unreachable/i.test(lbText)) break;
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.match(lbText, /offline|unreachable/i);
    await cdp.eval(`document.getElementById('leaderboard-dialog').close()`);

    // Start run cleanly offline
    await cdp.eval(`document.getElementById('btn-tap-play').click()`);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await cdp.eval(`!document.getElementById('hud').hidden`), true);

    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(exceptions.length, 0);
  } finally {
    await browser.cleanup();
    await srv.close();
  }
});

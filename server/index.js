// MittiCloud server entrypoint.
// Express app: JSON body parsing, static /photos mount (vault/photos),
// static frontend (public/), the six API routers, MittiOps hooks, listen 7333.
// Also: optional lock-token guard on all API writes, /api/backup/run, deep
// health, graceful shutdown. Imports `app` to reuse it (tests): the server
// only listens when this file is the entrypoint (`npm start`).
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

import healthRouter from './routes/health.js';
import statusRouter from './routes/status.js';
import photosRouter from './routes/photos.js';
import filesRouter from './routes/files.js';
import hostRouter from './routes/host.js';
import badgeRouter from './routes/badge.js';
import lockRouter from './routes/lock.js';
import { initTasks } from './routes/tasks.js';
import { initSites } from './routes/sites.js';
import { initAgent } from './routes/agent.js';
import bridgeRouter from './routes/bridge.js';
import clientsRouter from './routes/clients.js';
import remoteRouter from './routes/remote.js';
import mcpRouter from './routes/mcp.js';
import { mountApps } from './routes/apps.js';
import { initApps as bootApps, stopAllApps } from './lib/apprunner.js';
import { isLocked } from './lib/auth.js';
import { ensureSiteWriteToken } from './lib/siteAuth.js';
import { initBackup, runBackupNow } from './lib/backup.js';
import {
  DATA_DIR,
  PUBLIC_DIR,
  VAULT_DIR,
  PHOTOS_DIR,
  FILES_DIR,
} from './lib/paths.js';
import { getLanIPs, resolveBindHost, isLanBind } from './lib/net.js';
import { warmBattery } from './lib/battery.js';
import { set as storeSet } from './lib/store.js';

const PORT = Number.parseInt(process.env.PORT || '', 10) || 7333;
// Local by default: only this computer can reach the server. Set MITTI_LAN=1
// (or MITTI_HOST) on purpose to open it to the phone / LAN.
const HOST = resolveBindHost(process.env);

// Runtime dirs (vault + data) are created on boot and never committed.
for (const dir of [DATA_DIR, VAULT_DIR, PHOTOS_DIR, FILES_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

// Make sure a site write token exists locally (data/ is git-ignored).
try {
  ensureSiteWriteToken();
} catch (err) {
  console.error('[mitticloud] could not prepare the site write token:', err.message);
}

const app = express();
app.disable('x-powered-by');

// --- MittiHost (/s, /api/sites) + Live apps (/api/apps) + Cloud Mode
//     (/api/bridge/sessions) mount BEFORE the global 1MB JSON parser: site
//     and app uploads carry multi-MB bodies and these set their own limits ---
initSites(app);
mountApps(app);
app.use('/api/bridge/sessions', bridgeRouter);

// --- laptop pairing: the one command a laptop runs to fill a project memory
//     (GET stays open) ---
app.get('/api/bridge/pairing', (req, res) => {
  res.json({
    needsToken: false,
    command: 'node mitti-bridge.mjs push <memory-name> ./your-project-folder',
  });
});

app.use(express.json({ limit: '1mb' }));

// --- API ---
app.use('/api/health', healthRouter);
app.use('/api/status', statusRouter);
app.use('/api', lockRouter); // router paths: GET /lock-status, PUT /lock
app.use('/api/photos', photosRouter);
app.use('/api/files', filesRouter);
app.use('/api/clients', clientsRouter); // client keys for MCP + custom apps
app.use('/api/remote', remoteRouter); // embedded SSH door for ZCode's Remote → SSH
app.use('/api/host', hostRouter); // LAN URLs + Cloudflare tunnel + load test

// --- MCP over HTTP: AI apps connect with a client key (Bearer mitti_...) —
//     the network door for "many apps", not just localhost ---
app.use(mcpRouter);

// --- backup: one-shot settings snapshot (lock-protected via the guard above)
app.post('/api/backup/run', (req, res, next) => {
  try {
    res.json({ ok: true, folder: runBackupNow() });
  } catch (err) {
    next(err);
  }
});

// --- MittiOps: /api/tasks CRUD + scheduler, POST /hook/<webhookId> triggers ---
// (must mount before the 404 catch-alls below; /hook is a WRITE — a webhook
// runs task code — so it sits under the lock guard like every other mutation)
initTasks(app);

// --- MittiAgent: /api/agent + 60s scheduler (mounts its own router) ---
initAgent(app);

// --- static: photo vault ---
app.use('/photos', express.static(PHOTOS_DIR, { maxAge: '1h' }));

// --- static: frontend (owned by the frontend agent; may not exist yet) ---
app.use(express.static(PUBLIC_DIR));

// --- 404s ---
// API misses stay JSON. A browser asking for a missing page gets a plain
// monochrome error page with the way back home, not a raw JSON blob.
const NOT_FOUND_CSS = [
  '*{box-sizing:border-box}',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0b;color:#fafafa;',
  "font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;padding:24px}",
  'main{width:100%;max-width:440px}',
  '.err{margin:0;font-size:48px;font-weight:600;letter-spacing:-0.04em;line-height:1.05}',
  'h1{margin:14px 0 0;font-size:16px;font-weight:600;letter-spacing:-0.02em}',
  '.meta{margin:4px 0 0;color:#a1a1aa;font-size:13px}',
  'ul{margin:18px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}',
  'a{display:block;padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;',
  'color:#fafafa;text-decoration:none;font-size:13px;transition:border-color 0.16s,background 0.16s}',
  'a:hover{border-color:rgba(255,255,255,0.26);background:#161619}',
].join('');

function notFoundPage(urlPath) {
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="icon" href="data:,"><title>Not found — MittiCloud</title>' +
    '<style>' + NOT_FOUND_CSS + '</style></head><body><main>' +
    '<p class="err">404</p>' +
    '<h1>This page is not here.</h1>' +
    '<p class="meta">No MittiCloud page lives at <code>' + esc(urlPath || '/') + '</code>.</p>' +
    '<ul><li><a href="/">Open MittiCloud</a></li>' +
    '<li><a href="/s">See all hosted sites</a></li></ul>' +
    '</main></body></html>'
  );
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => {
  if (req.method === 'GET' && req.accepts('html')) {
    let shown = req.path || '/';
    try {
      shown = decodeURIComponent(shown);
    } catch {
      // keep the raw path
    }
    return res.status(404).type('html').send(notFoundPage(shown));
  }
  res.status(404).json({ error: 'Not found' });
});

// --- error handler ---
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const isMulterError =
    (typeof multer.MulterError === 'function' && err instanceof multer.MulterError) ||
    (err && err.name === 'MulterError');
  if (isMulterError) {
    return res.status(400).json({ error: `Upload failed: ${err.message}` });
  }
  const status =
    Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
      ? err.status
      : 500;
  if (status >= 500) console.error('[mitticloud] error:', err);
  res.status(status).json({ error: err?.message || 'Internal server error' });
});

// --- boot: listen, shutdown hooks, backup timer — only as the main module.
//     Tests import { app } and listen on their own port. ---
const IS_MAIN =
  process.env.MITTICLOUD_EMBEDDED === '1' ||
  (!!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href);

/** Version from package.json — the boot line must say the real release. */
function mittiVersion() {
  try {
    return JSON.parse(
      fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    ).version;
  } catch {
    return 'unknown';
  }
}

if (IS_MAIN) {
  const server = app.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
    console.log(`MittiCloud v${mittiVersion()} running at http://${shown}:${PORT} (bound to ${HOST})`);
    if (isLanBind(HOST)) {
      console.log('  LAN access is open (MITTI_LAN / MITTI_HOST set). Site writes still need the token.');
      for (const { iface, address } of getLanIPs()) {
        console.log(`  also on http://${address}:${PORT} (${iface})`);
      }
    } else {
      console.log('  This computer only. Set MITTI_LAN=1 to open it to the LAN on purpose.');
    }
    try {
      storeSet('lastStartedAt', new Date().toISOString());
    } catch {
      // never block boot on the state file
    }
    // Warm the battery probe so the first /api/status is instant, not a
    // PowerShell cold start.
    warmBattery();
  });

  // Graceful shutdown: SIGINT/SIGTERM stop accepting connections, finish
  // in-flight requests, kill hosted apps, exit; a 5s force-exit covers
  // stuck sockets.
  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    console.log(`[mitticloud] ${signal} received — closing server...`);
    try {
      stopAllApps();
    } catch {
      /* children die with the process anyway */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('exit', () => {
    try {
      stopAllApps();
    } catch {
      /* best effort */
    }
  });

  initBackup(); // daily settings backup (boot snapshot + every 6h)
  bootApps().catch((err) => console.log('[mitticloud] app boot failed:', err.message));
}

export { app };

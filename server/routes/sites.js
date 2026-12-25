// MittiHost — free static website hosting served straight from this phone.
//
// Sites are plain folders of static files under data/sites/<name>/, published
// through the API and served read-only at /s/<name>/... (index.html as the
// default document). A tiny registry at data/sites.json tracks names and
// creation dates; sizes are computed on demand by walking each site folder.
// A whole site can also be replaced in one call by uploading a ZIP to
// POST /api/sites/:name/zip (entry paths sanitized, archive capped at 25 MB).
//
// SECURITY: /s/<name> serves owner-uploaded files to anyone who can reach the
// device — the same trust level as /photos. Every user-supplied path is
// validated (site names must match ^[a-z0-9-]{1,32}$; file paths must be
// relative, with no '..' segments) and resolved through resolveSafe() with a
// containment check; symlinks are never followed. Do not expose this server
// to the public internet without adding authentication first.
//
// MOUNT NOTE: initSites(app) applies its own JSON parsers, so it should be
// called BEFORE app.use(express.json(...)) in index.js — the /files upload
// route needs a ~34 MB body limit (25 MB decoded) while the global parser is
// capped at 1 MB. body-parser's req._body guard prevents double parsing.
import express, { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import badgeRouter from './badge.js';
import { countHit } from '../lib/badgestats.js';
import { DATA_DIR, resolveSafe, PathError } from '../lib/paths.js';
import { zipRead } from '../lib/zip.js';
import {
  getSiteWriteToken,
  isLoopbackRequest,
  requireSiteWriteToken,
} from '../lib/siteAuth.js';

const SITES_DIR = path.join(DATA_DIR, 'sites');
const SITES_FILE = path.join(DATA_DIR, 'sites.json');
const DEPLOYS_FILE = path.join(DATA_DIR, 'site-deploys.json');
const DEPLOY_CAP = 50; // newest entries kept per site

const SITE_NAME_RE = /^[a-z0-9-]{1,32}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024; // per uploaded file (decoded)
const MAX_REQUEST_BYTES = 25 * 1024 * 1024; // per /files request (decoded)
// base64 inflates by 4/3; leave headroom for the JSON envelope
const MAX_UPLOAD_BODY = Math.ceil((MAX_REQUEST_BYTES * 4) / 3) + 256 * 1024;
const MAX_ZIP_BYTES = 25 * 1024 * 1024; // per /zip upload (raw archive)
const uploadZip = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ZIP_BYTES },
});

// Streaming multipart path for folder uploads (web batch + the Android app's
// native folder picker). Each part's FIELD NAME is the target path inside the
// site, so structure survives without base64 or a per-file size cliff.
const MAX_SITE_FILE_BYTES = 200 * 1024 * 1024;
const UPLOAD_TMP_DIR = path.join(DATA_DIR, 'upload-tmp');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
const uploadMany = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_TMP_DIR,
    filename(req, file, cb) {
      cb(null, `site-upload-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`);
    },
  }),
  limits: { files: 5000, fileSize: MAX_SITE_FILE_BYTES },
});

/** Reject anything that is not a clean relative path (no '..', no leading '/'). */
function sanitizeRel(raw) {
  const rel = String(raw ?? '').trim().replace(/\\/g, '/');
  if (!rel) throw new PathError('Each file part needs a non-empty field name (its target path)');
  if (rel.startsWith('/')) throw new PathError('rel must be a relative path (no leading "/"): ' + rel);
  const segments = rel.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new PathError('rel may not contain ".." or empty path segments: ' + rel);
  }
  return segments.join('/');
}

/** Move an uploaded temp file into the site (cross-device safe). */
async function moveIntoPlace(tmpPath, destAbs) {
  try {
    await fsp.rename(tmpPath, destAbs);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fsp.copyFile(tmpPath, destAbs);
    await fsp.unlink(tmpPath).catch(() => {});
  }
}

const apiRouter = Router();
const serveRouter = Router();

// --- site write protection ---
// Reading hosted sites stays open (same trust level as /photos). Every route
// below that CHANGES data (create, files, upload, zip, editor save, delete)
// needs the site write token. The token itself is handed to the browser only
// on loopback, so the editor keeps working for the owner on this computer.
apiRouter.get('/write-token', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isLoopbackRequest(req)) {
    return res.status(403).json({
      error: 'The site write token is only given to this computer, not to other devices on the network.',
    });
  }
  res.json({ token: getSiteWriteToken() });
});

apiRouter.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  return requireSiteWriteToken(req, res, next);
});

// --- registry: data/sites.json, temp file + rename (never half-written) ---

function ensureSitesDir() {
  fs.mkdirSync(SITES_DIR, { recursive: true });
}

/** Read all registry entries. Missing/corrupt file -> []. */
function loadRegistry() {
  ensureSitesDir();
  try {
    const data = JSON.parse(fs.readFileSync(SITES_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** Atomically replace the whole registry. */
function saveRegistry(entries) {
  ensureSitesDir();
  const tmp = SITES_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2) + '\n');
  fs.renameSync(tmp, SITES_FILE);
}

const isSiteName = (name) => typeof name === 'string' && SITE_NAME_RE.test(name);

// --- deploy log: data/site-deploys.json, { [siteName]: [entry, ...] } ---

/** Read every site's deploy log. Missing/corrupt file -> {}. */
function loadDeploys() {
  try {
    const data = JSON.parse(fs.readFileSync(DEPLOYS_FILE, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/** Atomically replace the deploy log file. */
function saveDeploys(all) {
  ensureSitesDir();
  const tmp = DEPLOYS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2) + '\n');
  fs.renameSync(tmp, DEPLOYS_FILE);
}

/** Prepend one entry to a site's log (newest first), capped at DEPLOY_CAP. */
function recordDeploy(name, entry) {
  if (!isSiteName(name)) return;
  const all = loadDeploys();
  const list = Array.isArray(all[name]) ? all[name] : [];
  list.unshift({ at: new Date().toISOString(), ...entry });
  all[name] = list.slice(0, DEPLOY_CAP);
  try {
    saveDeploys(all);
  } catch {
    // a log write must never fail a deploy
  }
}

/** Count files + bytes of one site folder (symlinks skipped, missing -> 0). */
async function statSite(name) {
  let fileCount = 0;
  let bytes = 0;
  const walk = async (dir) => {
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return; // folder missing or unreadable
    }
    for (const ent of dirents) {
      if (ent.isSymbolicLink()) continue; // never follow links out of a site
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else {
        const st = await fsp.stat(full).catch(() => null);
        if (st && st.isFile()) {
          fileCount++;
          bytes += st.size;
        }
      }
    }
  };
  await walk(path.join(SITES_DIR, name));
  return { fileCount, bytes };
}

// --- /api/sites routes ---

apiRouter.get('/', async (req, res, next) => {
  try {
    const sites = [];
    for (const entry of loadRegistry()) {
      if (!isSiteName(entry?.name)) continue; // ignore hand-edited junk
      const { fileCount, bytes } = await statSite(entry.name);
      sites.push({
        name: entry.name,
        fileCount,
        bytes,
        url: '/s/' + entry.name,
        createdAt: entry.createdAt || null,
      });
    }
    res.json({ sites });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/', express.json(), async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!isSiteName(name)) {
      return res.status(400).json({
        error: 'name must be 1-32 characters of lowercase letters, digits and dashes',
      });
    }
    const registry = loadRegistry();
    if (registry.some((s) => s.name === name) || fs.existsSync(path.join(SITES_DIR, name))) {
      return res.status(409).json({ error: 'Site name already taken: ' + name });
    }
    ensureSitesDir();
    await fsp.mkdir(path.join(SITES_DIR, name));
    const site = { name, createdAt: new Date().toISOString() };
    saveRegistry([...registry, site]);
    recordDeploy(name, { action: 'create', status: 'ok', summary: 'Site created', files: 0, bytes: 0 });
    res.status(201).json({ site: { ...site, fileCount: 0, bytes: 0, url: '/s/' + name } });
  } catch (err) {
    next(err);
  }
});

// Own body parser: 25 MB decoded = ~34 MB of base64 JSON, far above the
// app-level 1 MB limit. Safe even when the global parser already ran.
apiRouter.post('/:name/files', express.json({ limit: MAX_UPLOAD_BODY }), async (req, res, next) => {
  try {
    const name = req.params.name;
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    const siteDir = path.join(SITES_DIR, name);
    if (!fs.existsSync(siteDir)) return res.status(404).json({ error: 'Site not found: ' + name });

    const files = Array.isArray(req.body?.files) ? req.body.files : null;
    if (!files || files.length === 0) {
      return res.status(400).json({ error: 'files must be a non-empty array of {path, contentBase64}' });
    }

    // validate every file BEFORE writing any — an oversized file late in the
    // batch must not leave a half-published site behind
    const staged = [];
    let totalBytes = 0;
    for (const f of files) {
      const rel = typeof f?.path === 'string' ? f.path.trim().replace(/\\/g, '/') : '';
      if (!rel || rel.startsWith('/') || rel.endsWith('/')) {
        throw new PathError('Each file needs a relative path (no leading or trailing "/")');
      }
      if (rel.split('/').some((seg) => seg === '..')) {
        throw new PathError('File paths may not contain "..": ' + rel);
      }
      if (typeof f?.contentBase64 !== 'string') {
        throw new PathError('Each file needs a "contentBase64" string: ' + rel);
      }
      const data = Buffer.from(f.contentBase64, 'base64');
      totalBytes += data.length;
      if (data.length > MAX_FILE_BYTES) {
        return res.status(413).json({ error: 'File too large (max 2 MB): ' + rel });
      }
      if (totalBytes > MAX_REQUEST_BYTES) {
        return res.status(413).json({ error: 'Upload too large (max 25 MB per request)' });
      }
      const abs = resolveSafe(rel, siteDir); // throws PathError on escape
      staged.push({ abs, data, rel });
    }
    for (const { abs, data } of staged) {
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, data);
    }
    recordDeploy(name, {
      action: 'deploy',
      status: 'ok',
      summary: 'Uploaded ' + staged.length + (staged.length === 1 ? ' file' : ' files'),
      files: staged.length,
      bytes: totalBytes,
      detail: staged.map((s) => s.rel),
    });
    res.json({ written: staged.length, site: name });
  } catch (err) {
    next(err);
  }
});

// Multipart folder upload: part field name = target path, part body = bytes.
// Validates every path before writing any file, and always clears temp files.
apiRouter.post('/:name/upload', uploadMany.any(), async (req, res, next) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const name = req.params.name;
  try {
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    const siteDir = path.join(SITES_DIR, name);
    if (!fs.existsSync(siteDir)) return res.status(404).json({ error: 'Site not found: ' + name });
    if (files.length === 0) {
      return res.status(400).json({ error: 'Send files as multipart parts whose field name is the target path' });
    }
    const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const staged = files.map((f) => ({ rel: sanitizeRel(f.fieldname), tmp: f.path }));
    for (const s of staged) resolveSafe(s.rel, siteDir); // containment, before any write
    for (const s of staged) {
      const abs = resolveSafe(s.rel, siteDir);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await moveIntoPlace(s.tmp, abs);
      s.tmp = null;
    }
    recordDeploy(name, {
      action: 'deploy',
      status: 'ok',
      summary: 'Uploaded ' + staged.length + (staged.length === 1 ? ' file' : ' files'),
      files: staged.length,
      bytes: totalBytes,
      detail: staged.map((s) => s.rel),
    });
    res.json({ ok: true, written: staged.length, site: name });
  } catch (err) {
    recordDeploy(name, {
      action: 'deploy',
      status: 'failed',
      summary: err.message || 'Upload failed',
    });
    next(err);
  } finally {
    for (const f of files) {
      if (f && f.path) await fsp.unlink(f.path).catch(() => {});
    }
  }
});

// GET /:name/usage -> { bytes, files } for one site (walks the site folder).
apiRouter.get('/:name/usage', async (req, res, next) => {
  try {
    const name = req.params.name;
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    const siteDir = path.join(SITES_DIR, name);
    if (!fs.existsSync(siteDir)) return res.status(404).json({ error: 'Site not found: ' + name });
    const { fileCount, bytes } = await statSite(name);
    res.json({ bytes, files: fileCount });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/:name/zip', uploadZip.single('zip'), async (req, res, next) => {
  try {
    const name = req.params.name;
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
      // checked BEFORE anything is created — a bad upload must not leave an
      // empty site behind
      return res.status(400).json({ error: 'Send the archive as multipart form field "zip"' });
    }
    const siteDir = path.join(SITES_DIR, name);

    let entries;
    try {
      entries = zipRead(req.file.buffer); // zip-bomb cap lives in zipRead
    } catch (err) {
      recordDeploy(name, {
        action: 'deploy',
        status: 'failed',
        summary: 'Not a readable ZIP file: ' + err.message,
      });
      return res.status(400).json({ error: 'Not a readable ZIP file: ' + err.message });
    }

    const planned = [];
    for (const e of entries) {
      const rel = e.path.trim().replace(/\\/g, '/');
      if (!rel || rel.startsWith('/') || rel.split('/').some((seg) => seg === '..')) {
        recordDeploy(name, {
          action: 'deploy',
          status: 'failed',
          summary: 'Unsafe path in ZIP: ' + e.path,
        });
        return res.status(400).json({ error: 'Unsafe path in ZIP: ' + e.path });
      }
      planned.push({ rel, data: e.data });
    }
    if (planned.length === 0) {
      recordDeploy(name, {
        action: 'deploy',
        status: 'failed',
        summary: 'The archive holds no files',
      });
      return res.status(400).json({ error: 'The archive holds no files' });
    }

    // GitHub-style archives nest the whole site under one top folder
    // ("repo-main/index.html") — unwrap it so index.html lands at the site
    // root and /s/<name>/ actually serves. Mirrors the folder-upload behavior.
    let unwrapped = null;
    const first = planned[0].rel.split('/')[0];
    if (first && planned.every((p) => p.rel.startsWith(first + '/'))) {
      for (const p of planned) p.rel = p.rel.slice(first.length + 1);
      unwrapped = first;
    }

    for (const p of planned) {
      try {
        resolveSafe(p.rel, siteDir); // containment check (throws PathError on escape)
      } catch {
        return res.status(400).json({ error: 'Unsafe path in ZIP: ' + p.rel });
      }
    }

    // all entries validated — stage into a sibling folder, then swap: the old
    // site stays intact until the new one is fully on disk
    const stageDir = siteDir + '.staging';
    const oldDir = siteDir + '.previous';
    await fsp.rm(stageDir, { recursive: true, force: true });
    await fsp.rm(oldDir, { recursive: true, force: true });
    for (const p of planned) {
      const abs = path.join(stageDir, p.rel);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, p.data);
    }
    const registry = loadRegistry();
    if (!registry.some((s) => s.name === name)) {
      ensureSitesDir();
      saveRegistry([...registry, { name, createdAt: new Date().toISOString() }]);
    }
    await fsp.mkdir(SITES_DIR, { recursive: true });
    await fsp.rename(siteDir, oldDir).catch(() => {});
    await fsp.rename(stageDir, siteDir);
    await fsp.rm(oldDir, { recursive: true, force: true });

    recordDeploy(name, {
      action: 'deploy',
      status: 'ok',
      summary: 'Deployed ZIP with ' + planned.length + (planned.length === 1 ? ' file' : ' files'),
      files: planned.length,
      bytes: planned.reduce((sum, p) => sum + p.data.length, 0),
      detail: planned.map((p) => p.rel),
      ...(unwrapped ? { note: 'Unwrapped top folder "' + unwrapped + '"' } : {}),
    });
    res.json({ ok: true, site: name, files: planned.length, unwrapped });
  } catch (err) {
    recordDeploy(req.params.name, {
      action: 'deploy',
      status: 'failed',
      summary: err.message || 'ZIP deploy failed',
    });
    next(err);
  }
});

// GET /:name/deploys -> newest-first deploy log for one site.
apiRouter.get('/:name/deploys', (req, res, next) => {
  try {
    const name = req.params.name;
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    const known = loadRegistry().some((s) => s.name === name);
    if (!known && !fs.existsSync(path.join(SITES_DIR, name))) {
      return res.status(404).json({ error: 'Site not found: ' + name });
    }
    const deploys = loadDeploys()[name];
    res.json({ name, deploys: Array.isArray(deploys) ? deploys : [] });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete('/:name', async (req, res, next) => {
  try {
    const name = req.params.name;
    if (!isSiteName(name)) return res.status(404).json({ error: 'Site not found: ' + name });
    const registry = loadRegistry();
    const known = registry.some((s) => s.name === name);
    const dir = path.join(SITES_DIR, name);
    const dirExists = fs.existsSync(dir);
    if (!known && !dirExists) return res.status(404).json({ error: 'Site not found: ' + name });
    if (dirExists) await fsp.rm(dir, { recursive: true, force: true });
    saveRegistry(registry.filter((s) => s.name !== name));
    const deploys = loadDeploys();
    if (deploys[name]) {
      delete deploys[name];
      try {
        saveDeploys(deploys);
      } catch {
        // log cleanup is best effort
      }
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- in-browser site editor: list, read and save text files ---
// A person on a phone can open a hosted site, change its HTML/CSS/JS and
// save it; the live link serves the change at once. Text only, 200 KB cap.

const MAX_SITE_EDIT_BYTES = 200 * 1024;

/** Heuristic binary sniff: NUL bytes or a control-char-heavy head = binary. */
function looksBinary(buf) {
  const head = buf.subarray(0, 8000);
  if (head.includes(0)) return true;
  let controls = 0;
  for (const b of head) {
    if (b < 9 || (b > 13 && b < 32)) controls++;
  }
  return head.length > 0 && controls / head.length > 0.06;
}

/** Site folder for :name, or answer 404 and return null. */
function siteDirOr404(name, res) {
  if (!isSiteName(name)) {
    res.status(404).json({ error: 'Site not found: ' + name });
    return null;
  }
  const dir = path.join(SITES_DIR, name);
  if (!fs.existsSync(dir)) {
    res.status(404).json({ error: 'Site not found: ' + name });
    return null;
  }
  return dir;
}

/** Clean site-relative file path (no '..', no leading slash); null if bad. */
function cleanSiteFilePath(raw) {
  const rel = typeof raw === 'string' ? raw.trim().replace(/\\/g, '/') : '';
  if (!rel || rel.startsWith('/')) return null;
  if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  return rel;
}

// GET /:name/tree -> every file in the site (paths relative to the site root).
apiRouter.get('/:name/tree', async (req, res, next) => {
  try {
    const name = req.params.name;
    const siteDir = siteDirOr404(name, res);
    if (!siteDir) return;
    const files = [];
    const walk = async (dir) => {
      let dirents;
      try {
        dirents = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of dirents) {
        if (ent.isSymbolicLink()) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          await walk(full);
        } else {
          const st = await fsp.stat(full).catch(() => null);
          if (st && st.isFile()) {
            files.push({ path: toPosixRel(path.relative(siteDir, full)), bytes: st.size });
          }
        }
      }
    };
    await walk(siteDir);
    files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    res.json({ name, files });
  } catch (err) {
    next(err);
  }
});

function toPosixRel(p) {
  return String(p).replace(/\\/g, '/');
}

// GET /:name/content?path=<rel> -> one text file for the editor.
apiRouter.get('/:name/content', async (req, res, next) => {
  try {
    const name = req.params.name;
    const siteDir = siteDirOr404(name, res);
    if (!siteDir) return;
    const rel = cleanSiteFilePath(req.query.path);
    if (!rel) {
      return res.status(400).json({ error: 'path must be a relative file path, like index.html or css/site.css' });
    }
    let abs;
    try {
      abs = resolveSafe(rel, siteDir);
    } catch {
      return res.status(400).json({ error: 'path escapes the site folder' });
    }
    const st = await fsp.lstat(abs).catch(() => null);
    if (!st) return res.status(404).json({ error: 'File not found: ' + rel });
    if (!st.isFile()) return res.status(400).json({ error: 'Not a file: ' + rel });
    if (st.size > MAX_SITE_EDIT_BYTES) {
      return res.status(413).json({ error: 'Too large to open in the editor (over 200 KB)' });
    }
    const buf = await fsp.readFile(abs);
    if (looksBinary(buf)) {
      return res.status(415).json({ error: 'Binary file — the editor handles text only' });
    }
    res.json({ path: rel, bytes: st.size, content: buf.toString('utf8') });
  } catch (err) {
    next(err);
  }
});

// PUT /:name/content { path, content } -> save one text file, live at once.
apiRouter.put('/:name/content', express.json({ limit: '1mb' }), async (req, res, next) => {
  try {
    const name = req.params.name;
    const siteDir = siteDirOr404(name, res);
    if (!siteDir) return;
    const rel = cleanSiteFilePath(req.body?.path);
    if (!rel) {
      return res.status(400).json({ error: 'path must be a relative file path, like index.html or css/site.css' });
    }
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (content === null) return res.status(400).json({ error: 'Missing "content" in request body' });
    const buf = Buffer.from(content, 'utf8');
    if (buf.length > MAX_SITE_EDIT_BYTES) {
      return res.status(413).json({ error: 'File too large to save from the editor (max 200 KB)' });
    }
    if (looksBinary(buf)) {
      return res.status(415).json({ error: 'That content looks binary — the editor saves text only' });
    }
    let abs;
    try {
      abs = resolveSafe(rel, siteDir);
    } catch {
      return res.status(400).json({ error: 'path escapes the site folder' });
    }
    const before = await fsp.lstat(abs).catch(() => null);
    if (before && before.isDirectory()) {
      return res.status(400).json({ error: 'That path is a folder, not a file' });
    }
    const existed = Boolean(before);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const tmp = abs + '.mitti-edit-tmp';
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, abs);
    recordDeploy(name, {
      action: existed ? 'edit' : 'create',
      status: 'ok',
      summary: (existed ? 'Edited ' : 'Created ') + rel,
      files: 1,
      bytes: buf.length,
      detail: [rel],
    });
    res.json({ ok: true, path: rel, bytes: buf.length, existed });
  } catch (err) {
    next(err);
  }
});

// --- public serving: GET /s (index) and GET /s/:name(/...) ---

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

// Tiny monochrome page shell — follows the dashboard tokens: near-black
// canvas, off-white ink, quiet greys, hairline borders and soft radii.
const PAGE_CSS = [
  '*{box-sizing:border-box}',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0b;color:#fafafa;',
  "font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;padding:24px}",
  'main{width:100%;max-width:440px}',
  'h1{margin:0;font-size:16px;font-weight:600;letter-spacing:-0.02em}',
  '.meta{margin:4px 0 0;color:#a1a1aa;font-size:13px}',
  'ul{margin:18px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}',
  'a{display:block;padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;',
  'color:#fafafa;text-decoration:none;font-size:13px;transition:border-color 0.16s,background 0.16s}',
  'a:hover{border-color:rgba(255,255,255,0.26);background:#161619}',
  '.home{margin-top:18px;text-align:center}',
  '.err{margin:0;font-size:48px;font-weight:600;letter-spacing:-0.04em;line-height:1.05}',
].join('');

function page(title, bodyHtml) {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="icon" href="data:,">' +
    '<title>' + esc(title) + '</title><style>' + PAGE_CSS + '</style></head>' +
    '<body><main>' + bodyHtml + '</main></body></html>'
  );
}

function send404(res) {
  res
    .status(404)
    .type('html')
    .send(
      page(
        'Not found — MittiHost',
        '<p class="err">404</p>' +
          '<p class="meta">This page is not hosted here.</p>' +
          '<p class="home"><a href="/s">All hosted sites</a></p>'
      )
    );
}

const ENTRY_NAMES = ['index.html', 'index.htm', 'default.html', 'home.html'];

async function listHtmlPages(dirAbs) {
  const ents = await fsp.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
  return ents
    .filter((e) => e.isFile() && /\.html?$/i.test(e.name))
    .map((e) => e.name)
    .sort();
}

/**
 * The page a folder answers with: a usual entry name first, then the only HTML
 * file in the folder when there is exactly one. Null otherwise.
 */
async function findEntryPage(dirAbs) {
  for (const n of ENTRY_NAMES) {
    const st = await fsp.lstat(path.join(dirAbs, n)).catch(() => null);
    if (st && st.isFile()) return { abs: path.join(dirAbs, n), st };
  }
  const htmls = await listHtmlPages(dirAbs);
  if (htmls.length !== 1) return null;
  const abs = path.join(dirAbs, htmls[0]);
  return { abs, st: await fsp.lstat(abs) };
}

/** Plain links to the HTML pages of a folder that has several and no entry page. */
async function sendPageList(res, name, dirAbs, rel) {
  const htmls = await listHtmlPages(dirAbs);
  if (htmls.length === 0) return send404(res);
  const base = '/s/' + encodeURIComponent(name) + (rel ? '/' + rel.split('/').map(encodeURIComponent).join('/') : '');
  const items = htmls
    .map((f) => '<li><a href="' + esc(base.replace(/\/$/, '') + '/' + encodeURIComponent(f)) + '">' + esc(f) + '</a></li>')
    .join('');
  res.type('html').send(page('Pages — MittiHost', '<h1>Pages in this site</h1><ul>' + items + '</ul>'));
}

/** Serve one file, or the folder's entry page when the target is a directory. */
async function serveSiteFile(req, res, rel) {
  const name = req.params.name;
  if (!isSiteName(name)) return send404(res);
  const siteDir = path.join(SITES_DIR, name);

  let abs;
  try {
    abs = resolveSafe(rel, siteDir);
  } catch {
    return send404(res); // escape attempt: answer like any other miss
  }

  let st = await fsp.lstat(abs).catch(() => null);
  if (st && st.isDirectory()) {
    const entry = await findEntryPage(abs);
    if (!entry) return sendPageList(res, name, abs, rel);
    abs = entry.abs;
    st = entry.st;
  }
  if (!st || st.isSymbolicLink() || !st.isFile()) return send404(res);

  const type = CONTENT_TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  if (type.startsWith('text/html')) countHit(name); // real page loads feed the MittiBadge
  const buf = await fsp.readFile(abs);
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', buf.length);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
}

serveRouter.get('/', async (req, res, next) => {
  try {
    const entries = loadRegistry().filter((s) => isSiteName(s?.name));
    const list =
      entries.length === 0
        ? '<p class="meta">No sites hosted yet.</p>'
        : '<ul>' +
          entries
            .map(
              (s) =>
                '<li><a href="/s/' + encodeURIComponent(s.name) + '">' + esc(s.name) + '</a></li>'
            )
            .join('') +
          '</ul>';
    res
      .type('html')
      .send(
        page(
          'MittiHost',
          '<h1>MittiHost</h1><p class="meta">Websites hosted from this phone, free.</p>' + list
        )
      );
  } catch (err) {
    next(err);
  }
});

serveRouter.get('/:name', async (req, res, next) => {
  try {
    await serveSiteFile(req, res, '');
  } catch (err) {
    next(err);
  }
});

serveRouter.get('/:name/*', async (req, res, next) => {
  try {
    await serveSiteFile(req, res, req.params[0] || '');
  } catch (err) {
    next(err);
  }
});

// --- mounting ---

function initSites(app) {
  app.use('/api/sites', apiRouter);
  app.use('/s', serveRouter);
  app.use('/badge', badgeRouter);
}

export default apiRouter;
export { serveRouter, initSites };

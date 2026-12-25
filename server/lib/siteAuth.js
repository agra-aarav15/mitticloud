// Site write token — guards every route that changes hosted sites
// (create, upload, ZIP deploy, editor save, delete).
//
// Anyone on the same Wi-Fi can READ hosted sites (/s/<name>), and that is
// fine. Changing them needs a secret token:
//   1. env MITTI_SITES_TOKEN — wins whenever it is set (non-empty)
//   2. data/site-write-token.json — generated on first boot (0600), never
//      committed (data/ is git-ignored)
//
// The browser app gets the token from GET /api/sites/write-token ONLY when
// the request comes from this computer (loopback), then sends it back in the
// x-mitti-site-token header on writes. A LAN visitor can read sites but can
// never write them without the token.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { DATA_DIR } from './paths.js';

const TOKEN_FILE = path.join(DATA_DIR, 'site-write-token.json');

function writeTokenFile(token) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = TOKEN_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ token }) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, TOKEN_FILE);
}

/** Read env token, else token file; '' when neither exists. */
function readStoredToken() {
  const env = process.env.MITTI_SITES_TOKEN;
  if (typeof env === 'string' && env !== '') return env;
  try {
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    return typeof data?.token === 'string' ? data.token : '';
  } catch {
    return '';
  }
}

/**
 * The active site write token. With no env token and no file yet, a fresh
 * random token is generated and saved to data/site-write-token.json.
 */
export function getSiteWriteToken() {
  const existing = readStoredToken();
  if (existing !== '') return existing;
  const env = process.env.MITTI_SITES_TOKEN;
  if (typeof env === 'string' && env !== '') return env;
  const token = crypto.randomBytes(24).toString('hex');
  writeTokenFile(token);
  return token;
}

/** Make sure a token exists on disk at boot (no-op when env token is set). */
export function ensureSiteWriteToken() {
  return getSiteWriteToken();
}

/** True for requests that come from this computer itself (loopback). */
export function isLoopbackRequest(req) {
  const addr = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/** Timing-safe check of the token in a request (header, Bearer or ?token=). */
export function verifySiteWriteRequest(req) {
  const expected = getSiteWriteToken();
  if (expected === '') return false;
  let given = req.get ? req.get('x-mitti-site-token') : undefined;
  if (given == null || given === '') {
    const auth = req.get ? req.get('authorization') : undefined;
    if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) given = auth.replace(/^Bearer\s+/i, '');
  }
  if (given == null || given === '') given = req.query?.token;
  if (typeof given !== 'string' || given === '') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Express guard for every mutating /api/sites route. */
export function requireSiteWriteToken(req, res, next) {
  if (verifySiteWriteRequest(req)) return next();
  res.status(401).json({
    error:
      'A site write token is required to change hosted sites. Open the editor from this computer, or send x-mitti-site-token.',
  });
}

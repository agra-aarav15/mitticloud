// Black-box tests for the site write token: every route that changes a hosted
// site needs the token; reads stay open; the token is generated locally and
// never hardcoded; the server binds to 127.0.0.1 unless opened to the LAN.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'mitticloud-siteauth-'));
process.env.MITTICLOUD_VAULT_DIR = path.join(TMP_ROOT, 'vault');
process.env.MITTICLOUD_DATA_DIR = path.join(TMP_ROOT, 'data');
delete process.env.MITTI_SITES_TOKEN;

const { DATA_DIR } = await import('../lib/paths.js');
const { app } = await import('../index.js');
const { getSiteWriteToken, verifySiteWriteRequest } = await import('../lib/siteAuth.js');
const { resolveBindHost, isLanBind } = await import('../lib/net.js');

let server;
let base;
let TOKEN;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  TOKEN = getSiteWriteToken();
});

after(() => new Promise((resolve) => server.close(resolve)));
after(() => fs.rmSync(TMP_ROOT, { recursive: true, force: true }));

async function api(method, url, body, token) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (body instanceof FormData) {
      opts.body = body;
    } else {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  if (token !== undefined && token !== null) opts.headers['x-mitti-site-token'] = token;
  const res = await fetch(base + url, opts);
  const raw = await res.text();
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // non-JSON
  }
  return { status: res.status, json, raw };
}

test('a write with no token is refused with 401 and changes nothing', async () => {
  const create = await api('POST', '/api/sites', { name: 'notallowed' });
  assert.equal(create.status, 401);
  assert.match(create.json.error, /token/i);

  const list = await api('GET', '/api/sites');
  assert.equal(list.status, 200);
  assert.equal((list.json.sites || []).some((s) => s.name === 'notallowed'), false);

  const put = await api('PUT', '/api/sites/notallowed/content', { path: 'index.html', content: 'x' });
  assert.equal(put.status, 401);
  const del = await api('DELETE', '/api/sites/notallowed');
  assert.equal(del.status, 401);

  const files = await api('POST', '/api/sites/notallowed/files', {
    files: [{ path: 'index.html', contentBase64: Buffer.from('x').toString('base64') }],
  });
  assert.equal(files.status, 401);

  const fd = new FormData();
  fd.append('zip', new Blob([Buffer.from('not a zip')]), 'x.zip');
  assert.equal((await api('POST', '/api/sites/notallowed/zip', fd)).status, 401);
});

test('a wrong token is refused with 401', async () => {
  const bad = await api('POST', '/api/sites', { name: 'wrongtoken' }, 'not-the-real-token');
  assert.equal(bad.status, 401);
  assert.equal((await api('GET', '/api/sites/wrongtoken/deploys')).status, 404);
});

test('with the right token create, save, deploy and delete all succeed; reads stay open', async () => {
  const created = await api('POST', '/api/sites', { name: 'tokenedit' }, TOKEN);
  assert.equal(created.status, 201);

  const put = await api(
    'PUT',
    '/api/sites/tokenedit/content',
    { path: 'index.html', content: '<h1>guarded but working</h1>' },
    TOKEN
  );
  assert.equal(put.status, 200);
  assert.equal(put.json.existed, false);

  // a path traversal is still caught by the path guard as a 400
  const badPath = await api(
    'PUT',
    '/api/sites/tokenedit/content',
    { path: '../escape.txt', content: 'x' },
    TOKEN
  );
  assert.equal(badPath.status, 400);

  // anyone on the network can still READ the live site without a token
  const page = await api('GET', '/s/tokenedit/');
  assert.equal(page.status, 200);
  assert.ok(page.raw.includes('guarded but working'));

  const tree = await api('GET', '/api/sites/tokenedit/tree');
  assert.equal(tree.status, 200);
  const content = await api('GET', '/api/sites/tokenedit/content?path=index.html');
  assert.equal(content.status, 200);

  const del = await api('DELETE', '/api/sites/tokenedit', undefined, TOKEN);
  assert.equal(del.status, 200);
});

test('the token is generated locally and saved outside the repo; env wins when set', async () => {
  assert.match(TOKEN, /^[0-9a-f]{48}$/);
  const file = path.join(DATA_DIR, 'site-write-token.json');
  assert.ok(fs.existsSync(file), 'token file exists in the data folder');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).token;
  assert.equal(saved, TOKEN);

  process.env.MITTI_SITES_TOKEN = 'env-site-token-for-test';
  try {
    assert.equal(getSiteWriteToken(), 'env-site-token-for-test');
    const verify = verifySiteWriteRequest({ get: (h) => (h === 'x-mitti-site-token' ? 'env-site-token-for-test' : '') });
    assert.equal(verify, true);
  } finally {
    delete process.env.MITTI_SITES_TOKEN;
  }
  assert.equal(getSiteWriteToken(), TOKEN);
});

test('the browser gets the token from the loopback token endpoint and can save with it', async () => {
  const r = await api('GET', '/api/sites/write-token');
  assert.equal(r.status, 200);
  assert.equal(r.json.token, TOKEN);

  const created = await api('POST', '/api/sites', { name: 'browserflow' }, r.json.token);
  assert.equal(created.status, 201);
  const saved = await api(
    'PUT',
    '/api/sites/browserflow/content',
    { path: 'index.html', content: '<p>from the editor</p>' },
    r.json.token
  );
  assert.equal(saved.status, 200);
  const page = await api('GET', '/s/browserflow/');
  assert.equal(page.status, 200);
  assert.ok(page.raw.includes('from the editor'));
  assert.equal((await api('DELETE', '/api/sites/browserflow', undefined, r.json.token)).status, 200);
});

test('the server binds to 127.0.0.1 by default and opens to the LAN only on purpose', () => {
  assert.equal(resolveBindHost({}), '127.0.0.1');
  assert.equal(resolveBindHost({ MITTI_LAN: '0' }), '127.0.0.1');
  assert.equal(resolveBindHost({ MITTI_LAN: '1' }), '0.0.0.0');
  assert.equal(resolveBindHost({ MITTI_LAN: 'true' }), '0.0.0.0');
  assert.equal(resolveBindHost({ MITTI_HOST: '192.168.1.20' }), '192.168.1.20');
  assert.equal(resolveBindHost({ MITTI_HOST: '192.168.1.20', MITTI_LAN: '1' }), '192.168.1.20');
  assert.equal(isLanBind('127.0.0.1'), false);
  assert.equal(isLanBind('0.0.0.0'), true);
});

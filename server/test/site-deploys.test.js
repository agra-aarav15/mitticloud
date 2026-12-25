// Black-box tests for the plain-English site deploy log
// (GET /api/sites/:name/deploys), plus the browser 404 page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'mitticloud-deploys-'));
process.env.MITTICLOUD_VAULT_DIR = path.join(TMP_ROOT, 'vault');
process.env.MITTICLOUD_DATA_DIR = path.join(TMP_ROOT, 'data');

const { app } = await import('../index.js');
const { getSiteWriteToken } = await import('../lib/siteAuth.js');
const SITE_TOKEN = getSiteWriteToken();

let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));
after(() => fs.rmSync(TMP_ROOT, { recursive: true, force: true }));

async function api(method, url, body) {
  const opts = { method, headers: { 'x-mitti-site-token': SITE_TOKEN } };
  if (body !== undefined) {
    if (body instanceof FormData) {
      opts.body = body;
    } else {
      opts.headers = { ...(opts.headers || {}), 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
  }
  const res = await fetch(base + url, opts);
  const raw = await res.text();
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // non-JSON
  }
  return { status: res.status, json, raw, type: res.headers.get('content-type') || '' };
}

test('a new site gets a deploy log entry on create and on each upload', async () => {
  const created = await api('POST', '/api/sites', { name: 'logtest' });
  assert.equal(created.status, 201);

  const fd = new FormData();
  fd.append('index.html', new Blob(['<h1>hi</h1>']), 'index.html');
  fd.append('css/site.css', new Blob(['body{margin:0}']), 'site.css');
  const up = await api('POST', '/api/sites/logtest/upload', fd);
  assert.equal(up.status, 200);

  const { status, json } = await api('GET', '/api/sites/logtest/deploys');
  assert.equal(status, 200);
  assert.equal(json.name, 'logtest');
  assert.equal(json.deploys.length, 2);
  // newest first
  assert.equal(json.deploys[0].status, 'ok');
  assert.equal(json.deploys[0].files, 2);
  assert.equal(json.deploys[0].summary, 'Uploaded 2 files');
  assert.deepEqual(json.deploys[0].detail.sort(), ['css/site.css', 'index.html']);
  assert.ok(json.deploys[0].bytes > 0);
  assert.equal(json.deploys[1].action, 'create');
  assert.equal(json.deploys[1].summary, 'Site created');
});

test('a bad ZIP leaves a failed entry in the deploy log', async () => {
  const fd = new FormData();
  fd.append('zip', new Blob(['not a zip']), 'broken.zip');
  const bad = await api('POST', '/api/sites/logtest/zip', fd);
  assert.equal(bad.status, 400);

  const { json } = await api('GET', '/api/sites/logtest/deploys');
  assert.equal(json.deploys[0].status, 'failed');
  assert.match(json.deploys[0].summary, /Not a readable ZIP/);
});

test('deleting a site removes its deploy log; unknown sites answer 404', async () => {
  const del = await api('DELETE', '/api/sites/logtest');
  assert.equal(del.status, 200);
  const gone = await api('GET', '/api/sites/logtest/deploys');
  assert.equal(gone.status, 404);
});

test('a site file can be read and edited from the browser, and the edit is logged', async () => {
  const created = await api('POST', '/api/sites', { name: 'editme' });
  assert.equal(created.status, 201);

  const put = await api('PUT', '/api/sites/editme/content', {
    path: 'index.html',
    content: '<h1>one</h1>',
  });
  assert.equal(put.status, 200);
  assert.equal(put.json.existed, false);

  const tree = await api('GET', '/api/sites/editme/tree');
  assert.equal(tree.status, 200);
  assert.deepEqual(tree.json.files.map((f) => f.path), ['index.html']);

  const got = await api('GET', '/api/sites/editme/content?path=index.html');
  assert.equal(got.status, 200);
  assert.equal(got.json.content, '<h1>one</h1>');

  const page = await api('GET', '/s/editme/');
  assert.equal(page.status, 200);
  assert.ok(page.raw.includes('<h1>one</h1>'));

  const nested = await api('PUT', '/api/sites/editme/content', {
    path: 'css/site.css',
    content: 'body{color:#000}',
  });
  assert.equal(nested.status, 200);

  const bad = await api('PUT', '/api/sites/editme/content', {
    path: '../escape.txt',
    content: 'x',
  });
  assert.equal(bad.status, 400);

  const log = await api('GET', '/api/sites/editme/deploys');
  assert.equal(log.json.deploys[0].summary, 'Created css/site.css');
  assert.ok(log.json.deploys.some((d) => d.summary === 'Created index.html'));

  await api('DELETE', '/api/sites/editme');
});

test('a missing browser page answers a monochrome HTML 404, while /api stays JSON', async () => {
  const page = await fetch(base + '/no-such-page', { headers: { Accept: 'text/html' } });
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type') || '', /text\/html/);
  const html = await page.text();
  assert.ok(html.includes('404'));
  assert.ok(html.includes('Open MittiCloud'));

  const missing = await api('GET', '/api/no-such-route');
  assert.equal(missing.status, 404);
  assert.match(missing.type, /application\/json/);
  assert.deepEqual(missing.json, { error: 'Not found' });
});

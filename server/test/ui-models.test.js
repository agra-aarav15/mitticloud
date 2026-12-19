// Unit & bundle verification tests for the MittiCloud UI helpers (theme,
// Home onboarding model, starter site generator, photo filter/lightbox) and
// the built offline-safe public/ dashboard bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizeTheme,
  resolveInitialTheme,
  nextTheme,
  themeColorMeta,
} from '../../web/src/theme.js';
import {
  pickPrimaryReach,
  deviceRoleLabel,
  powerSummary,
  buildOnboardingSteps,
} from '../../web/src/homeModel.js';
import {
  pickStarterSiteName,
  buildStarterSiteFiles,
} from '../../web/src/starterSite.js';
import {
  filterPhotos,
  stepLightboxIndex,
} from '../../web/src/photoModel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('theme helpers resolve stored preference, fallback to system, and toggle cleanly', () => {
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('sepia'), null);

  assert.equal(resolveInitialTheme({ stored: 'light', prefersLight: false }), 'light');
  assert.equal(resolveInitialTheme({ stored: 'dark', prefersLight: true }), 'dark');
  assert.equal(resolveInitialTheme({ stored: null, prefersLight: true }), 'light');
  assert.equal(resolveInitialTheme({ stored: null, prefersLight: false }), 'dark');

  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(themeColorMeta('light'), '#ffffff');
  assert.equal(themeColorMeta('dark'), '#000000');
});

test('homeModel picks Tailscale > tunnel > LAN > origin and computes onboarding progress', () => {
  const tsReach = pickPrimaryReach({
    status: {
      tailscale: { running: true, dnsName: 'phone.tail.ts.net' },
      device: { lanUrls: ['http://192.168.1.10:7333'] },
    },
    tunnel: { running: true, url: 'https://demo.trycloudflare.com' },
    origin: 'http://localhost:7333',
  });
  assert.equal(tsReach.kind, 'tailscale');
  assert.equal(tsReach.url, 'https://phone.tail.ts.net');

  const tunReach = pickPrimaryReach({
    status: { device: { lanUrls: ['http://192.168.1.10:7333'] } },
    tunnel: { running: true, url: 'https://demo.trycloudflare.com' },
  });
  assert.equal(tunReach.kind, 'tunnel');

  const lanReach = pickPrimaryReach({
    status: { device: { lanUrls: ['http://192.168.1.10:7333'] } },
    origin: 'http://localhost:7333',
  });
  assert.equal(lanReach.kind, 'lan');

  const localReach = pickPrimaryReach({ origin: 'http://localhost:7333' });
  assert.equal(localReach.kind, 'local');

  assert.equal(deviceRoleLabel({ embedded: true }), 'Phone · App');
  assert.equal(deviceRoleLabel({ termux: true }), 'Phone · Termux');
  assert.equal(deviceRoleLabel({}), 'This machine');

  assert.equal(powerSummary({ present: false }), 'AC power');
  assert.equal(powerSummary({ present: true, charging: true, level: 82.4 }), 'Charging · 82%');
  assert.equal(powerSummary({ present: true, charging: false, level: 41 }), 'Battery · 41%');

  const steps = buildOnboardingSteps({
    reach: lanReach,
    photoCount: 0,
    fileCount: 1,
    siteCount: 0,
    appCount: 0,
    taskCount: 1,
  });
  assert.equal(steps.length, 4);
  assert.equal(steps.find((s) => s.id === 'reach').done, true);
  assert.equal(steps.find((s) => s.id === 'vault').done, true);
  assert.equal(steps.find((s) => s.id === 'host').done, false);
  assert.equal(steps.find((s) => s.id === 'automate').done, true);
});

test('starterSite picks non-colliding names and generates valid index.html payload', () => {
  assert.equal(pickStarterSiteName([]), 'hello-mitti');
  assert.equal(pickStarterSiteName([{ name: 'hello-mitti' }]), 'hello-mitti-2');
  assert.equal(
    pickStarterSiteName([{ name: 'hello-mitti' }, { name: 'hello-mitti-2' }]),
    'hello-mitti-3'
  );

  const files = buildStarterSiteFiles('hello-mitti');
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'index.html');
  const html = Buffer.from(files[0].contentBase64, 'base64').toString('utf8');
  assert.ok(html.includes('Live from MittiCloud'));
  assert.ok(html.includes('hello-mitti'));
});

test('photoModel filters favorites and wraps lightbox navigation safely', () => {
  const photos = [
    { path: 'a.jpg', favorite: false },
    { path: 'b.jpg', favorite: true },
    { path: 'c.jpg', favorite: false },
  ];
  assert.equal(filterPhotos(photos, 'all').length, 3);
  assert.deepEqual(
    filterPhotos(photos, 'favorites').map((p) => p.path),
    ['b.jpg']
  );

  assert.equal(stepLightboxIndex(photos, 'a.jpg', -1).path, 'c.jpg');
  assert.equal(stepLightboxIndex(photos, 'c.jpg', 1).path, 'a.jpg');
  assert.equal(stepLightboxIndex([], 'a.jpg', 1), null);
});

test('built public/ dashboard exists, supports light+dark theme, and uses no external CDNs', () => {
  const indexPath = path.join(ROOT, 'public', 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  assert.ok(html.includes('data-theme'), 'index.html sets initial data-theme');
  const withoutSvgNs = html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
  assert.ok(!/https?:\/\//i.test(withoutSvgNs), 'index.html must not depend on external CDNs');

  const assetsDir = path.join(ROOT, 'public', 'assets');
  const assetFiles = fs.readdirSync(assetsDir);
  const cssFile = assetFiles.find((f) => f.endsWith('.css'));
  const jsFile = assetFiles.find((f) => f.endsWith('.js'));
  assert.ok(cssFile, 'built CSS asset exists');
  assert.ok(jsFile, 'built JS asset exists');

  const css = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8');
  assert.ok(css.includes('[data-theme=light]') || css.includes('[data-theme="light"]'), 'light theme CSS compiled');
  assert.ok(css.includes('[data-theme=dark]') || css.includes('[data-theme="dark"]'), 'dark theme CSS compiled');
});

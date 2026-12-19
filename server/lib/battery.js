// Shared battery readout for every battery-aware feature (agent gate,
// MittiOps task gate, status). The MITTI_FAKE_BATTERY env hook wins when set
// (JSON like {"level":22,"charging":false,"mocked":false}); malformed JSON
// counts as "no battery data" so a broken hook never bricks the gates.
import fs from 'node:fs';
import path from 'node:path';

import { getBattery } from './termux.js';
import { DATA_DIR } from './paths.js';

// The Android app writes the phone's real battery here every 30 seconds.
const APP_BATTERY_FILE = path.join(DATA_DIR, 'battery.json');

// The Windows WMI probe is a PowerShell cold start (~2-3s), and /api/status is
// polled by the header, Home and Status at once. Share one reading for a short
// window so a page load spawns one PowerShell, not four.
const PLATFORM_BATTERY_TTL_MS = 15000;
let platformBatteryCache = null;
let platformBatteryAt = 0;
let platformBatteryInFlight = null;

// Exported for the unit test; the app writes this file every 30 seconds.
export function readAppBattery() {
  try {
    const raw = JSON.parse(fs.readFileSync(APP_BATTERY_FILE, 'utf8'));
    if (typeof raw.present !== 'boolean') return null;
    if (Date.now() - fs.statSync(APP_BATTERY_FILE).mtimeMs > 5 * 60 * 1000) return null;
    return { ...raw, mocked: false };
  } catch {
    return null;
  }
}

/**
 * Battery readout or null when nothing is known. Real reads only: a desktop
 * without a battery returns { present:false } (AC power — the honest shape).
 */
export async function readBattery() {
  const fake = process.env.MITTI_FAKE_BATTERY;
  if (fake) {
    try {
      return JSON.parse(fake);
    } catch {
      return null;
    }
  }
  const fromApp = readAppBattery();
  if (fromApp) return fromApp;
  try {
    return await getPlatformBattery();
  } catch {
    return null;
  }
}

/**
 * getBattery() memoised for PLATFORM_BATTERY_TTL_MS, with concurrent callers
 * joining the one in-flight probe. A real file from the Android app bypasses
 * this entirely (readBattery returns before reaching it).
 */
async function getPlatformBattery() {
  const now = Date.now();
  if (platformBatteryCache) {
    // Stale-while-revalidate: an old reading is served at once and refreshed
    // behind the request, so no page ever waits on PowerShell twice.
    if (now - platformBatteryAt >= PLATFORM_BATTERY_TTL_MS) refreshPlatformBattery();
    return platformBatteryCache;
  }
  return refreshPlatformBattery();
}

function refreshPlatformBattery() {
  if (platformBatteryInFlight) return platformBatteryInFlight;
  platformBatteryInFlight = getBattery()
    .then((b) => {
      platformBatteryCache = b;
      platformBatteryAt = Date.now();
      return b;
    })
    .finally(() => {
      platformBatteryInFlight = null;
    });
  return platformBatteryInFlight;
}

/**
 * Kick off a read so the first page load finds a warm cache. Called once by
 * the server after it starts listening; tests never call it.
 */
export function warmBattery() {
  refreshPlatformBattery().catch(() => {});
}

/**
 * The low-battery gate rule shared by the agent and tasks: true when the
 * device is really (not mocked) running on battery below 30%. A device with
 * no battery at all (present:false, e.g. a desktop on AC) never gates.
 * In that state heavy work waits and scheduled jobs defer until charging.
 */
export function isLowBattery(battery) {
  return Boolean(
    battery &&
      battery.present !== false &&
      !battery.mocked &&
      !battery.charging &&
      Number.isFinite(Number(battery.level)) &&
      Number(battery.level) < 30
  );
}

// LAN address helpers: used by the startup banner and the tunnel hint.
import os from 'node:os';

/**
 * All non-internal IPv4 addresses of this machine.
 * Returns [{ iface, address }].
 */
export function getLanIPs() {
  const out = [];
  for (const [iface, addrs] of Object.entries(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      if (addr.internal) continue;
      if (addr.family !== 'IPv4') continue;
      out.push({ iface, address: addr.address });
    }
  }
  return out;
}

/**
 * Which address the server listens on.
 * Default: 127.0.0.1 (this computer only). Opening it to the LAN is opt-in:
 * set MITTI_LAN=1 (or MITTI_HOST to an explicit address).
 */
export function resolveBindHost(env = process.env) {
  const explicit = typeof env.MITTI_HOST === 'string' ? env.MITTI_HOST.trim() : '';
  if (explicit) return explicit;
  const lan = String(env.MITTI_LAN || '').trim().toLowerCase();
  if (lan === '1' || lan === 'true' || lan === 'yes' || lan === 'on') return '0.0.0.0';
  return '127.0.0.1';
}

/** True when a bind host exposes the server to other devices. */
export function isLanBind(host) {
  return host === '0.0.0.0' || host === '::' || host === '';
}

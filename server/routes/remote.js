// Remote — the SSH door ZCode's "Remote connection → SSH" method connects to.
// GET reports the real state (the port actually listening, the fingerprint).
// POST enable/disable starts or stops the embedded server. These are open like
// the rest of the app: the only secret is the SSH password itself.
import { Router } from 'express';
import net from 'node:net';

import {
  startSsh,
  sshListening,
  stopSsh,
  sshState,
  sshPort,
  sshUser,
  hostFingerprint,
  authorizedKeys,
  SSH_DIR,
} from '../lib/sshserver.js';
import { isLocked } from '../lib/auth.js';
import { getLanIPs } from '../lib/net.js';

const router = Router();

/** True when something already accepts TCP on this port (a system sshd, or ours). */
function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    sock.setTimeout(400, () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('error', () => resolve(false));
  });
}

function describe(state) {
  const port = state.port || sshPort();
  // the addresses another device on this network can actually dial
  const addresses = getLanIPs().map((x) => x.address);
  const host = state.host && state.host !== '127.0.0.1' && addresses.length ? addresses[0] : '127.0.0.1';
  return {
    enabled: state.running,
    listening: state.listening,
    error: state.error,
    host,
    addresses,
    bindHost: state.host,
    port,
    username: sshUser(),
    authMode: isLocked() ? 'lock-token' : 'locked-off',
    authorizedKeys: authorizedKeys().length,
    fingerprint: state.running ? hostFingerprint() : null,
    hostKeyDir: SSH_DIR,
    // ZCode's SSH fields, exactly as its wizard asks for them
    zcode: { host, port, username: sshUser(), password: 'your MittiCloud SSH password' },
  };
}

router.get('/ssh', async (req, res, next) => {
  try {
    const state = sshState();
    const port = state.port || sshPort();
    const systemSshd = !state.running && (await portOpen(port));
    res.json({ ...describe(state), source: state.running ? 'embedded' : systemSshd ? 'system' : null, systemSshdOnPort: systemSshd });
  } catch (err) {
    next(err);
  }
});

router.post('/ssh/enable', async (req, res, next) => {
  try {
    // LAN by default: a laptop on the same Wi-Fi must reach it. lan:false keeps it on loopback.
    startSsh({ host: req.body?.lan === false ? '127.0.0.1' : '0.0.0.0', port: sshPort() });
    // Answer with the door's real state: the bind settles a moment after startSsh.
    await sshListening();
    res.json({ ok: true, ...describe(sshState()) });
  } catch (err) {
    next(err);
  }
});

router.post('/ssh/disable', (req, res, next) => {
  try {
    stopSsh();
    res.json({ ok: true, ...describe(sshState()) });
  } catch (err) {
    next(err);
  }
});

export default router;

// Generates a self-contained starter static site so first-time users can
// experience MittiHost in one click without needing a local folder ready.

export function pickStarterSiteName(existingSites = []) {
  const taken = new Set((existingSites || []).map((s) => String(s && s.name)))
  if (!taken.has('hello-mitti')) return 'hello-mitti'
  for (let i = 2; i <= 99; i++) {
    const candidate = 'hello-mitti-' + i
    if (!taken.has(candidate)) return candidate
  }
  return 'hello-mitti-' + (Date.now() % 10000)
}

export function utf8ToBase64(text) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(String(text), 'utf8').toString('base64')
  }
  const bytes = new TextEncoder().encode(String(text))
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

export function buildStarterSiteFiles(siteName) {
  const safeTitle = String(siteName || 'hello-mitti').replace(/[<>&"]/g, '')
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — Hosted on MittiCloud</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%2309090b'/%3E%3Ccircle cx='16' cy='16' r='5' fill='%23fafafa'/%3E%3C/svg%3E" />
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      background: #fafafa;
      color: #09090b;
      transition: background 280ms ease, color 280ms ease;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #0a0a0b; color: #fafafa; }
      .card { background: #111113; border-color: rgba(255, 255, 255, 0.09); }
      .badge { color: #fafafa; }
      .muted { color: #a1a1aa; }
    }
    .card {
      max-width: 520px;
      width: 100%;
      padding: 28px 26px;
      border-radius: 12px;
      background: #ffffff;
      border: 1px solid rgba(9, 9, 11, 0.1);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #09090b;
      margin-bottom: 14px;
    }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    h1 { margin: 0 0 10px; font-size: 28px; font-weight: 600; letter-spacing: -0.04em; line-height: 1.05; }
    p { margin: 0; line-height: 1.6; font-size: 15px; }
    .muted { color: #63636b; margin-top: 12px; font-size: 13.5px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge"><span class="dot"></span> Live from MittiCloud</div>
    <h1>${safeTitle}</h1>
    <p>This static website is served directly from your own device using MittiCloud — no hosting fee, no external server.</p>
    <p class="muted">Update it anytime from the Projects tab by uploading your own folder or ZIP.</p>
  </main>
</body>
</html>
`
  return [{ path: 'index.html', contentBase64: utf8ToBase64(html) }]
}

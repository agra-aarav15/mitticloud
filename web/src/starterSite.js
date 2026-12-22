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
      background: #f6f4ef;
      color: #1c1917;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #111110; color: #f5f3ee; }
      .card { background: #1f1e1b !important; border-color: rgba(255,250,240,.12) !important; }
      .muted { color: #a8a298 !important; }
    }
    .card {
      max-width: 520px;
      width: 100%;
      padding: 32px 28px;
      border-radius: 16px;
      background: #ffffff;
      border: 1px solid rgba(28, 25, 23, 0.1);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #c95b2b;
      margin-bottom: 12px;
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #34b27b; }
    h1 { margin: 0 0 10px; font-size: 28px; letter-spacing: -0.03em; }
    p { margin: 0; line-height: 1.6; font-size: 15px; }
    .muted { color: #57534e; margin-top: 12px; font-size: 13.5px; }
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

// Pure view-model helpers for HomePanel: selects the best reach URL,
// builds the first-screen onboarding steps, and formats device vitals.

export function pickPrimaryReach({ status = null, tunnel = null, origin = '' } = {}) {
  const ts = status && status.tailscale
  if (ts && ts.running && ts.dnsName) {
    return { kind: 'tailscale', label: 'Tailscale', url: 'https://' + ts.dnsName }
  }
  if (tunnel && tunnel.running && tunnel.url) {
    return { kind: 'tunnel', label: 'Public tunnel', url: tunnel.url }
  }
  const lanUrls = status && status.device && Array.isArray(status.device.lanUrls)
    ? status.device.lanUrls
    : []
  if (lanUrls.length > 0) {
    return { kind: 'lan', label: 'Same Wi-Fi', url: lanUrls[0] }
  }
  if (origin) {
    return { kind: 'local', label: 'This device', url: origin }
  }
  return null
}

export function deviceRoleLabel(device = null) {
  if (!device) return 'Personal cloud'
  if (device.embedded) return 'Phone · App'
  if (device.termux) return 'Phone · Termux'
  return 'This machine'
}

export function powerSummary(battery) {
  if (!battery || battery.present === false) return 'AC power'
  const lvl = Number.isFinite(Number(battery.level)) ? Math.round(battery.level) + '%' : '?%'
  return battery.charging ? 'Charging · ' + lvl : 'Battery · ' + lvl
}

export function buildOnboardingSteps({
  reach = null,
  photoCount = 0,
  fileCount = 0,
  siteCount = 0,
  appCount = 0,
  taskCount = 0
} = {}) {
  const hasNetworkReach = Boolean(reach && reach.kind !== 'local')
  const hasVaultContent = (photoCount || 0) > 0 || (fileCount || 0) > 0
  const hasHosted = (siteCount || 0) + (appCount || 0) > 0
  const hasAutomation = (taskCount || 0) > 0

  return [
    {
      id: 'reach',
      title: 'Open from another device',
      desc: hasNetworkReach
        ? 'Copy your Wi-Fi or Tailscale link to open this cloud from your laptop or phone.'
        : 'Connect to Wi-Fi, Tailscale, or start a Cloudflare tunnel to reach this cloud remotely.',
      done: hasNetworkReach,
      actionLabel: hasNetworkReach ? 'Manage access' : 'Set up access',
      tab: 'remote'
    },
    {
      id: 'vault',
      title: 'Save your first photo or file',
      desc: hasVaultContent
        ? 'Your personal vault already holds private media or files on this device.'
        : 'Back up photos or drop files into your private drive — stored only on this device.',
      done: hasVaultContent,
      actionLabel: hasVaultContent ? 'Open Photos' : 'Upload a photo',
      tab: 'photos'
    },
    {
      id: 'host',
      title: 'Put a website or app online',
      desc: hasHosted
        ? 'At least one site or backend app is hosted from this device.'
        : 'Pick any folder, upload a ZIP, or deploy a 1-click starter site in seconds.',
      done: hasHosted,
      actionLabel: hasHosted ? 'Manage projects' : 'Host a project',
      tab: 'host'
    },
    {
      id: 'automate',
      title: 'Turn on a health automation',
      desc: hasAutomation
        ? 'Scheduled server checks or automations are active.'
        : 'Enable nightly health checks or site uptime monitoring with one switch.',
      done: hasAutomation,
      actionLabel: 'Open Status',
      tab: 'status'
    }
  ]
}

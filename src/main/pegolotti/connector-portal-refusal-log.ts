const recent = new Map<string, number>()
let windowStart = 0
let windowLines = 0

function safePath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) =>
      segment.length >= 40 || /^eyJ[\w-]+\.[\w-]+\./.test(segment) ? '[id]' : segment
    )
    .join('/')
    .slice(0, 200)
}

/** One compact line per refusal the app opposes to the agent: never a query, a body, a cookie or a token. */
export function logConnectorPortalRefusal(refusal: {
  tool: string
  code: string
  method?: string
  url?: string
  host?: string
  path?: string
  status?: number
  // Counts only, e.g. `responses=3 failed=1`.
  detail?: string
}): void {
  const url = refusal.url ? URL.parse(refusal.url) : null
  const line = JSON.stringify({
    tool: refusal.tool,
    code: refusal.code.slice(0, 80),
    method: refusal.method,
    host: url?.host ?? refusal.host,
    path: url ? safePath(url.pathname) : refusal.path && safePath(refusal.path.split(/[?#]/)[0]!),
    status: refusal.status,
    detail: refusal.detail?.replace(/[^\w= -]/g, '').slice(0, 80)
  })
  const now = Date.now()
  if (now - windowStart >= 60_000) {
    windowStart = now
    windowLines = 0
    recent.clear()
  }
  if (recent.has(line) || windowLines >= 120) {
    return
  }
  recent.set(line, now)
  windowLines += 1
  console.warn('[pegolotti] portal-refusal', line)
}

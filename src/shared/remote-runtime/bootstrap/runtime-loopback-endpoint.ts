export function parseRuntimeLoopbackEndpoint(
  endpoint: unknown
): { host: '127.0.0.1'; port: number } | null {
  if (typeof endpoint !== 'string') {
    return null
  }
  const match = /^tcp:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(endpoint)
  if (!match || match[0] !== endpoint) {
    return null
  }
  const port = Number(match[1])
  return port <= 65535 ? { host: '127.0.0.1', port } : null
}

export function portalResponse(
  incoming: Pick<Electron.IncomingMessage, 'statusCode' | 'headers'>,
  target: URL,
  chunks: Buffer[],
  byteLength: number,
  redirected: boolean
): Response {
  const status = incoming.statusCode
  const body = [204, 205, 304].includes(status)
    ? null
    : new Uint8Array(Buffer.concat(chunks, byteLength))
  // Keep cookies and other portal response headers inside Chromium.
  const headers = new Headers()
  for (const name of ['content-type', 'content-length', 'retry-after']) {
    const value = incoming.headers[name]
    const first = Array.isArray(value) ? value[0] : value
    if (first) {
      headers.set(name, first)
    }
  }
  const response = new Response(body, { status, headers })
  Object.defineProperties(response, {
    url: { value: target.href },
    redirected: { value: redirected }
  })
  return response
}

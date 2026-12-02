import { readFileSync } from 'node:fs'
import { createServer, request as requestUpstream } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { parseArgs } from 'node:util'

const PWA_ENTRY = '/pegolotti'
const PWA_SOCKET = '/pegolotti-rpc'
const BROWSER_PWA_SOCKET = `${PWA_SOCKET}?orca-client=web`
const ASSET_PATH = /^\/(?:assets|cmaps|standard_fonts|wasm)\//
const SECURITY_HEADERS = {
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff'
}
const OFFLINE_PAGE = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pegolotti · Poste indisponible</title>
</head>
<body>
  <main>
    <h1>Le poste Pegolotti est indisponible</h1>
    <p>Ouvre Pegolotti sur ton ordinateur, puis actualise cette page.</p>
  </main>
</body>
</html>`

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    port: { type: 'string', default: '6770' },
    'runtime-port': { type: 'string', default: '6769' },
    'tls-key': { type: 'string' },
    'tls-cert': { type: 'string' }
  }
})
const origin = parseOrigin(values.origin)
const port = parsePort(values.port)
const runtimePort = parsePort(values['runtime-port'])
if (port === runtimePort) {
  throw new Error('The preview and runtime ports must be different.')
}

const tlsKey = values['tls-key']
const tlsCert = values['tls-cert']
if (Boolean(tlsKey) !== Boolean(tlsCert)) {
  throw new Error('Pass both --tls-key and --tls-cert for private HTTPS.')
}

const upstream = { hostname: '127.0.0.1', port: runtimePort, timeout: 10_000 }
const server = tlsKey
  ? createTlsServer({
      key: readFileSync(tlsKey),
      cert: readFileSync(tlsCert),
      minVersion: 'TLSv1.2'
    })
  : createServer()

server.on('request', (request, response) => {
  if (request.headers.host !== origin.host) {
    response.writeHead(404).end()
    return
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }
  const pathname = request.url?.split('?', 1)[0] ?? ''
  if (pathname === '/' || pathname === `${PWA_ENTRY}/`) {
    response.writeHead(308, { location: PWA_ENTRY, ...SECURITY_HEADERS }).end()
    return
  }
  if (pathname !== PWA_ENTRY && !isStaticAssetPath(pathname)) {
    response.writeHead(404).end()
    return
  }

  const proxy = requestUpstream(
    { ...upstream, path: pathname, method: request.method },
    (reply) => {
      response.writeHead(reply.statusCode ?? 502, { ...reply.headers, ...SECURITY_HEADERS })
      reply.on('error', () => response.destroy())
      reply.pipe(response)
    }
  )
  response.once('close', () => proxy.destroy())
  proxy.on('timeout', () => proxy.destroy(new Error('Local Pegolotti timed out.')))
  proxy.on('error', () => {
    if (response.destroyed) {
      return
    }
    if (response.headersSent) {
      response.destroy()
      return
    }
    if (pathname !== PWA_ENTRY) {
      response.writeHead(502).end()
      return
    }
    response
      .writeHead(503, {
        ...SECURITY_HEADERS,
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'content-type': 'text/html; charset=utf-8',
        'retry-after': '5'
      })
      .end(OFFLINE_PAGE)
  })
  proxy.end()
})

server.on('upgrade', (request, clientSocket, clientHead) => {
  const key = request.headers['sec-websocket-key']
  if (
    request.method !== 'GET' ||
    (request.url !== PWA_SOCKET && request.url !== BROWSER_PWA_SOCKET) ||
    request.headers.host !== origin.host ||
    request.headers.origin !== origin.origin ||
    request.headers.upgrade?.toLowerCase() !== 'websocket' ||
    typeof key !== 'string' ||
    request.headers['sec-websocket-version'] !== '13'
  ) {
    clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    return
  }

  const proxy = requestUpstream({
    ...upstream,
    path: PWA_SOCKET,
    method: 'GET',
    headers: {
      connection: 'upgrade',
      upgrade: 'websocket',
      origin: origin.origin,
      'sec-websocket-version': '13',
      'sec-websocket-key': key
    }
  })
  clientSocket.once('close', () => proxy.destroy())
  clientSocket.on('error', () => proxy.destroy())
  proxy.on('timeout', () => proxy.destroy(new Error('Local Pegolotti timed out.')))
  proxy.on('error', () => clientSocket.destroy())
  proxy.on('response', (reply) => {
    reply.destroy()
    clientSocket.destroy()
  })
  proxy.on('upgrade', (reply, runtimeSocket, runtimeHead) => {
    const accept = reply.headers['sec-websocket-accept']
    if (reply.statusCode !== 101 || typeof accept !== 'string') {
      runtimeSocket.destroy()
      clientSocket.destroy()
      return
    }
    runtimeSocket.setTimeout(0)
    runtimeSocket.on('error', () => clientSocket.destroy())
    runtimeSocket.once('close', () => clientSocket.destroy())
    clientSocket.once('close', () => runtimeSocket.destroy())
    clientSocket.write(
      `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    )
    if (runtimeHead.length > 0) {
      clientSocket.write(runtimeHead)
    }
    if (clientHead.length > 0) {
      runtimeSocket.write(clientHead)
    }
    clientSocket.pipe(runtimeSocket)
    runtimeSocket.pipe(clientSocket)
  })
  proxy.end()
})

const listenAddress = tlsKey ? origin.hostname : '127.0.0.1'
if (tlsKey) {
  const allowedClients = privateSubnet(origin, port)
  server.on('connection', (socket) => {
    if (!socket.remoteAddress || !allowedClients.check(socket.remoteAddress, 'ipv4')) {
      socket.destroy()
    }
  })
}
server.listen(port, listenAddress, () => {
  const protocol = tlsKey ? 'https' : 'http'
  console.log(
    `Pegolotti PWA preview gateway is listening on ${protocol}://${listenAddress}:${port}.`
  )
})

function parseOrigin(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Pass the HTTPS preview origin with --origin.')
  }
  if (url.protocol !== 'https:' || value !== url.origin) {
    throw new Error('--origin must be an HTTPS origin without a path or credentials.')
  }
  return url
}

function parsePort(value) {
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('Ports must be integers between 1 and 65535.')
  }
  return port
}

function privateSubnet(origin, port) {
  const address = origin.hostname
  const privateAddresses = new BlockList()
  privateAddresses.addSubnet('10.0.0.0', 8)
  privateAddresses.addSubnet('172.16.0.0', 12)
  privateAddresses.addSubnet('192.168.0.0', 16)
  if (!isIPv4(address) || !privateAddresses.check(address) || Number(origin.port || 443) !== port) {
    throw new Error('Private HTTPS requires a local private IPv4 origin on the configured port.')
  }

  const network = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry.address === address && !entry.internal)
  if (!network?.cidr) {
    throw new Error('The private HTTPS address is not assigned to a local network interface.')
  }

  const [, prefix] = network.cidr.split('/')
  const clients = new BlockList()
  clients.addSubnet(address, Number(prefix), 'ipv4')
  return clients
}

function isStaticAssetPath(pathname) {
  return (
    ASSET_PATH.test(pathname) &&
    !/\\|%(?:00|2e|2f|5c)/i.test(pathname) &&
    pathname
      .slice(1)
      .split('/')
      .every((segment) => segment && segment !== '.' && segment !== '..')
  )
}

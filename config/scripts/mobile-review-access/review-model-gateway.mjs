import http from 'node:http'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import {
  FIXED_MODEL,
  GatewayError,
  MAX_BODY_BYTES,
  inferencePayload
} from './review-model-payload.mjs'

function json(response, status, value) {
  if (response.destroyed || response.headersSent) {
    return
  }
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    connection: 'close'
  })
  response.end(JSON.stringify(value))
}

function readBody(request, signal, limit, timeoutMs) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    const finish = (error, value) => {
      clearTimeout(timer)
      request.off('data', data)
      request.off('end', end)
      request.off('error', failed)
      signal.removeEventListener('abort', aborted)
      if (error) {
        reject(error)
      } else {
        resolve(value)
      }
    }
    const data = (chunk) => {
      size += chunk.length
      if (size > limit) {
        finish(new GatewayError(413, 'request_too_large'))
      } else {
        chunks.push(chunk)
      }
    }
    const end = () => finish(null, Buffer.concat(chunks))
    const failed = () => finish(new GatewayError(400, 'request_interrupted'))
    const aborted = () => finish(new GatewayError(408, 'request_expired'))
    const timer = setTimeout(() => finish(new GatewayError(408, 'body_timeout')), timeoutMs)
    request.on('data', data).once('end', end).once('error', failed)
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) {
      aborted()
    }
  })
}

function inferenceQueue(waitMs) {
  let active = false
  const pending = []
  const release = () => {
    const next = pending.shift()
    if (next) {
      next.start()
    } else {
      active = false
    }
  }
  return (signal) => {
    if (signal.aborted) {
      return Promise.reject(new GatewayError(408, 'request_expired'))
    }
    if (!active) {
      active = true
      return Promise.resolve(release)
    }
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
      const rejectQueued = (error) => {
        const index = pending.indexOf(entry)
        if (index !== -1) {
          pending.splice(index, 1)
        }
        clean()
        reject(error)
      }
      const abort = () => rejectQueued(new GatewayError(408, 'request_expired'))
      const entry = {
        start() {
          clean()
          resolve(release)
        }
      }
      const timer = setTimeout(() => rejectQueued(new GatewayError(503, 'queue_timeout')), waitMs)
      signal.addEventListener('abort', abort, { once: true })
      pending.push(entry)
    })
  }
}

function forwardInference(body, response, signal, upstreamPort) {
  return new Promise((resolve, reject) => {
    const upstream = http.request({
      hostname: '127.0.0.1',
      port: upstreamPort,
      path: '/v1/responses',
      method: 'POST',
      agent: false,
      signal,
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'content-length': body.length
      }
    })
    upstream.once('error', reject)
    upstream.once('response', (source) => {
      if (
        source.statusCode !== 200 ||
        !/^text\/event-stream(?:;|$)/i.test(source.headers['content-type'] ?? '')
      ) {
        source.destroy()
        reject(new GatewayError(502, 'inference_upstream_failed'))
        return
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-accel-buffering': 'no'
      })
      let bytes = 0
      const bounded = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length
          callback(bytes > 64 * 1024 * 1024 ? new Error('response_limit') : null, chunk)
        }
      })
      pipeline(source, bounded, response, { signal }).then(resolve, reject)
    })
    upstream.end(body)
  })
}

export function createModelGateway({
  upstreamPort = 41434,
  maxBodyBytes = MAX_BODY_BYTES,
  bodyTimeoutMs = 10_000,
  inferenceTimeoutMs = 120_000,
  queueTimeoutMs = 30_000
} = {}) {
  if (!Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535) {
    throw new Error('invalid_upstream_port')
  }
  let reservations = 0
  const controllers = new Set()
  const acquire = inferenceQueue(queueTimeoutMs)
  const server = http.createServer(
    { maxHeaderSize: 8192, requestTimeout: 15_000, headersTimeout: 10_000, keepAliveTimeout: 1000 },
    async (request, response) => {
      request.on('error', () => {})
      const port = server.address()?.port
      if (request.rawHeaders.length > 64) {
        return json(response, 431, { error: 'too_many_headers' })
      }
      if (
        request.headers.origin !== undefined ||
        Object.keys(request.headers).some((key) => key.startsWith('sec-fetch-'))
      ) {
        return json(response, 403, { error: 'browser_requests_disabled' })
      }
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) {
        return json(response, 403, { error: 'invalid_host' })
      }
      if (request.method === 'GET' && request.url === '/health') {
        return json(response, 200, { ok: true })
      }
      if (request.method === 'GET' && request.url === '/v1/models') {
        return json(response, 200, {
          object: 'list',
          data: [{ id: FIXED_MODEL, object: 'model', created: 0, owned_by: 'local-review' }]
        })
      }
      if (request.method !== 'POST' || request.url !== '/v1/responses') {
        return json(response, 404, { error: 'route_disabled' })
      }
      if (
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
          request.headers['content-type'] ?? ''
        ) ||
        request.headers['content-encoding']
      ) {
        return json(response, 415, { error: 'json_required' })
      }
      if (Number(request.headers['content-length'] ?? 0) > maxBodyBytes) {
        return json(response, 413, { error: 'request_too_large' })
      }
      if (reservations >= 3) {
        return json(response, 429, { error: 'inference_busy' })
      }
      reservations += 1
      const controller = new AbortController()
      controllers.add(controller)
      const abort = () => controller.abort()
      const closed = () => {
        if (!response.writableFinished) {
          abort()
        }
      }
      request.once('aborted', abort)
      response.once('close', closed)
      const timer = setTimeout(abort, inferenceTimeoutMs)
      let release
      try {
        const bytes = await readBody(request, controller.signal, maxBodyBytes, bodyTimeoutMs)
        let parsed
        try {
          parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
        } catch {
          throw new GatewayError(400, 'invalid_json')
        }
        const body = Buffer.from(JSON.stringify(inferencePayload(parsed)))
        release = await acquire(controller.signal)
        await forwardInference(body, response, controller.signal, upstreamPort)
      } catch (error) {
        if (response.headersSent) {
          response.destroy()
        } else {
          json(
            response,
            controller.signal.aborted ? 504 : error instanceof GatewayError ? error.status : 502,
            {
              error: controller.signal.aborted
                ? 'inference_timeout'
                : error instanceof GatewayError
                  ? error.code
                  : 'inference_unavailable'
            }
          )
        }
      } finally {
        clearTimeout(timer)
        release?.()
        reservations -= 1
        controllers.delete(controller)
        request.off('aborted', abort)
        response.off('close', closed)
      }
    }
  )
  server.maxConnections = 16
  server.on('upgrade', (_request, socket) =>
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
  )
  server.on('connect', (_request, socket) =>
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
  )
  server.on('clientError', (_error, socket) => socket.destroy())
  return {
    server,
    async listen(port = 41435) {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', resolve)
      })
      return server.address()
    },
    async close() {
      for (const controller of controllers) {
        controller.abort()
      }
      const stopped = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      await stopped
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) {
    throw new Error('no_arguments_allowed')
  }
  const gateway = createModelGateway()
  try {
    await gateway.listen()
    process.stdout.write('model-gateway-ready\n')
  } catch {
    process.stderr.write('model-gateway-start-failed\n')
    process.exitCode = 1
  }
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      void gateway.close()
    })
  }
}

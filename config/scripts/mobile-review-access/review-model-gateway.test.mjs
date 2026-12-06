import assert from 'node:assert/strict'
import http from 'node:http'
import { afterEach, test } from 'vitest'
import { createModelGateway } from './review-model-gateway.mjs'

const MODEL = 'qwen3-vl:8b-instruct'
const BASE = { model: MODEL, input: 'Fictitious reviewer test', stream: true, store: false }
const SSE =
  'event: response.created\ndata: {"type":"response.created","response":{"id":"fixture"}}\n\nevent: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"type":"custom_tool_call","name":"exec","call_id":"qa-call","input":"text(1)"}}\n\nevent: response.completed\ndata: {"type":"response.completed"}\n\n'

const cleanups = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

async function fixture(handler, options = {}) {
  const upstream = http.createServer(handler)
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const gateway = createModelGateway({ upstreamPort: upstream.address().port, ...options })
  const address = await gateway.listen(0)
  cleanups.push(async () => {
    await gateway.close()
    const closed = new Promise((resolve) => upstream.close(resolve))
    upstream.closeAllConnections()
    await closed
  })
  return address.port
}

function send(
  port,
  { method = 'POST', path = '/v1/responses', headers = {}, value = BASE, raw } = {}
) {
  const body = raw ?? (method === 'POST' ? JSON.stringify(value) : undefined)
  let request
  const result = new Promise((resolve, reject) => {
    request = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers
        }
      },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.once('error', reject)
        response.once('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
      }
    )
    request.once('error', reject)
    request.end(body)
  })
  return { request, result }
}

test(
  'only fixed routes, exact Host, no Origin or browser CORS, one synthetic model',
  { timeout: 10_000 },
  async () => {
    let unexpectedRequest
    const port = await fixture((request, response) => {
      unexpectedRequest = request.url
      response.end()
    })
    for (const [method, path] of [
      ['GET', '/api/tags'],
      ['POST', '/api/pull'],
      ['DELETE', '/api/delete'],
      ['OPTIONS', '/v1/responses'],
      ['GET', '/v1/models/other'],
      ['POST', '/v1/responses?url=http://127.0.0.1'],
      ['POST', 'http://example.invalid/v1/responses']
    ]) {
      assert.equal((await send(port, { method, path }).result).status, 404)
    }
    assert.equal(
      (await send(port, { headers: { origin: 'https://example.invalid' } }).result).status,
      403
    )
    assert.equal((await send(port, { headers: { host: 'attacker.invalid' } }).result).status, 403)
    assert.equal(
      (await send(port, { headers: { 'sec-fetch-site': 'cross-site' } }).result).status,
      403
    )
    const health = await send(port, { method: 'GET', path: '/health' }).result
    assert.equal(health.status, 200)
    assert.deepEqual(JSON.parse(health.body), { ok: true })
    const models = await send(port, { method: 'GET', path: '/v1/models' }).result
    assert.deepEqual(
      JSON.parse(models.body).data.map((model) => model.id),
      [MODEL]
    )
    assert.equal(models.headers['access-control-allow-origin'], undefined)
    assert.equal(unexpectedRequest, undefined)
  }
)

test(
  'refuses network/file images, server-executed tools, arbitrary fields, state and oversized bodies before upstream',
  { timeout: 10_000 },
  async () => {
    let unexpectedRequest
    const port = await fixture(
      (request, response) => {
        unexpectedRequest = request.url
        response.end()
      },
      { maxBodyBytes: 1024 }
    )
    for (const extra of [
      { model: 'some-cloud-model' },
      { previous_response_id: 'resp-remote' },
      { conversation: 'conv-remote' },
      { store: true },
      {
        input: [
          {
            role: 'user',
            content: [{ type: 'input_image', image_url: 'http://127.0.0.1:41434/api/tags' }]
          }
        ]
      },
      {
        input: [
          { role: 'user', content: [{ type: 'input_image', image_url: 'file:///etc/hosts' }] }
        ]
      },
      {
        input: [
          { role: 'user', content: [{ type: 'input_file', file_url: 'http://example.invalid/' }] }
        ]
      },
      {
        input: [
          {
            role: 'user',
            content: [{ type: 'input_image', image_url: 'data:image/svg+xml;base64,PHN2Zy8+' }]
          }
        ]
      },
      { tools: [{ type: 'web_search' }] },
      { tools: [{ type: 'mcp', server_url: 'http://127.0.0.1/' }] },
      { tools: [{ type: 'namespace', name: 'nested', tools: [{ type: 'web_search' }] }] },
      { tools: [{ type: 'tool_search', execution: 'server' }] },
      {
        tools: [
          {
            type: 'function',
            name: 'example',
            parameters: { $ref: 'http://example.invalid/schema' }
          }
        ]
      },
      { upstream_url: 'http://127.0.0.1:41434/api/tags' },
      { headers: { authorization: 'fictitious' } },
      { client_metadata: { upstream_url: { url: 'http://127.0.0.1/' } } }
    ]) {
      assert.equal((await send(port, { value: { ...BASE, ...extra } }).result).status, 400)
    }
    assert.equal(
      (await send(port, { value: { ...BASE, input: 'x'.repeat(2048) } }).result).status,
      413
    )
    assert.equal((await send(port, { raw: '{broken' }).result).status, 400)
    assert.equal((await send(port, { headers: { 'content-encoding': 'gzip' } }).result).status, 415)
    assert.equal(unexpectedRequest, undefined)
  }
)

test(
  'passes namespace/custom/client-tool replay and raster data without rewriting SSE or forwarding credentials',
  { timeout: 10_000 },
  async () => {
    const input = [
      {
        role: 'user',
        content: [
          {
            type: 'input_image',
            image_url:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6z3kAAAAASUVORK5CYII='
          }
        ]
      },
      {
        type: 'custom_tool_call',
        call_id: 'old-call',
        name: 'exec',
        namespace: 'functions',
        input: 'text(1)'
      },
      {
        type: 'custom_tool_call_output',
        call_id: 'old-call',
        output: [{ type: 'input_text', text: '1' }]
      },
      {
        type: 'function_call',
        call_id: 'fn-call',
        name: 'lookup',
        arguments: '{"query":"fixture"}'
      },
      { type: 'function_call_output', call_id: 'fn-call', output: 'Fictitious result' },
      {
        type: 'tool_search_output',
        call_id: 'search-call',
        execution: 'client',
        tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }]
      }
    ]
    const tools = [
      {
        type: 'namespace',
        name: 'functions',
        tools: [{ type: 'custom', name: 'exec', format: { type: 'text' } }]
      },
      { type: 'tool_search', execution: 'client' }
    ]
    let forwarded
    const port = await fixture(async (request, response) => {
      const chunks = []
      for await (const chunk of request) {
        chunks.push(chunk)
      }
      forwarded = {
        path: request.url,
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks))
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-provider-secret': 'never-forward-this',
        'set-cookie': 'never-forward-this'
      })
      response.write(SSE.slice(0, 27))
      response.end(SSE.slice(27))
    })
    const result = await send(port, {
      headers: {
        authorization: 'Bearer fictitious-canary',
        cookie: 'fictitious-canary',
        'x-upstream-url': 'http://example.invalid'
      },
      value: { ...BASE, input, tools, client_metadata: { session_id: 'fictitious-session' } }
    }).result
    assert.equal(result.status, 200)
    assert.equal(result.body, SSE)
    assert.equal(forwarded.path, '/v1/responses')
    assert.deepEqual(forwarded.body.input, input)
    assert.deepEqual(forwarded.body.tools, tools)
    assert.equal(forwarded.body.store, false)
    assert.equal(forwarded.body.client_metadata, undefined)
    assert.equal(forwarded.headers.authorization, undefined)
    assert.equal(forwarded.headers.cookie, undefined)
    assert.equal(forwarded.headers['x-upstream-url'], undefined)
    assert.equal(result.headers['x-provider-secret'], undefined)
    assert.equal(result.headers['set-cookie'], undefined)
  }
)

test(
  'one inference and two reservations: rejects overflow, cancellation releases the slot',
  { timeout: 10_000 },
  async () => {
    let firstEntered
    const entered = new Promise((resolve) => {
      firstEntered = resolve
    })
    let firstResponse
    let firstClosed
    const upstreamClosed = new Promise((resolve) => {
      firstClosed = resolve
    })
    const port = await fixture((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      if (!firstResponse) {
        firstResponse = response
        response.once('close', firstClosed)
        response.write(': fixture waiting\n\n')
        firstEntered()
      } else {
        response.end(SSE)
      }
    })
    const first = send(port)
    const stopped = first.result.catch(() => null)
    await entered
    const others = [send(port), send(port), send(port)]
    assert.equal((await Promise.race(others.map((item) => item.result))).status, 429)
    first.request.destroy()
    await stopped
    await upstreamClosed
    const results = await Promise.all(others.map((item) => item.result))
    assert.deepEqual(results.map((item) => item.status).sort(), [200, 200, 429])
    assert.equal((await send(port).result).status, 200)
  }
)

test(
  'never follows redirects or leaks upstream error bodies, and cancels a stalled upstream',
  { timeout: 10_000 },
  async () => {
    let redirectTargetReached
    const redirectTarget = http.createServer((request, response) => {
      redirectTargetReached = request.url
      response.end('fictitious-private-target')
    })
    await new Promise((resolve) => redirectTarget.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      const closed = new Promise((resolve) => redirectTarget.close(resolve))
      redirectTarget.closeAllConnections()
      await closed
    })
    const redirectPort = await fixture((_request, response) => {
      response.writeHead(302, {
        location: `http://127.0.0.1:${redirectTarget.address().port}/private`
      })
      response.end('fictitious-provider-private-error')
    })
    const rejected = await send(redirectPort).result
    assert.equal(rejected.status, 502)
    assert.equal(rejected.body.includes('fictitious-provider-private-error'), false)
    assert.equal(redirectTargetReached, undefined)
    let closed
    const aborted = new Promise((resolve) => {
      closed = resolve
    })
    const stalledPort = await fixture(
      (request, response) => {
        request.resume()
        response.once('close', closed)
      },
      { inferenceTimeoutMs: 100 }
    )
    assert.equal((await send(stalledPort).result).status, 504)
    await aborted
  }
)

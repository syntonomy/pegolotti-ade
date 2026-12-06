export const FIXED_MODEL = 'qwen3-vl:8b-instruct'
export const MAX_BODY_BYTES = 8 * 1024 * 1024

export class GatewayError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

const fail = () => {
  throw new GatewayError(400, 'invalid_inference_request')
}
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value, max = MAX_BODY_BYTES) => typeof value === 'string' && value.length <= max
const fields = (value, allowed) => {
  if (!object(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    fail()
  }
}
const name = (value) => text(value, 256) && value.length > 0

function rasterDataUrl(value) {
  if (!text(value)) {
    fail()
  }
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match || match[2].length % 4 !== 0) {
    fail()
  }
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.length > 4 * 1024 * 1024 || bytes.toString('base64') !== match[2]) {
    fail()
  }
  const valid = {
    png: bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    gif: ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')),
    webp:
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  }
  if (!valid[match[1]]) {
    fail()
  }
}

function content(value, budget) {
  if (text(value)) {
    return
  }
  if (!Array.isArray(value) || value.length > 128) {
    fail()
  }
  for (const part of value) {
    if (!object(part)) {
      fail()
    }
    if (['input_text', 'output_text'].includes(part.type)) {
      fields(part, ['type', 'text', 'annotations', 'logprobs'])
      if (!text(part.text)) {
        fail()
      }
    } else if (part.type === 'input_image') {
      fields(part, ['type', 'image_url', 'detail'])
      if (part.detail !== undefined && !['auto', 'low', 'high', 'original'].includes(part.detail)) {
        fail()
      }
      if (++budget.images > 8) {
        fail()
      }
      rasterDataUrl(part.image_url)
    } else if (part.type === 'refusal') {
      fields(part, ['type', 'refusal'])
      if (!text(part.refusal)) {
        fail()
      }
    } else {
      fail()
    }
  }
}

function tools(value, depth = 0, budget = { count: 0 }) {
  if (!Array.isArray(value) || depth > 3) {
    fail()
  }
  for (const tool of value) {
    if (!object(tool) || ++budget.count > 256) {
      fail()
    }
    if (tool.type === 'namespace') {
      fields(tool, ['type', 'name', 'description', 'tools'])
      if (!name(tool.name)) {
        fail()
      }
      tools(tool.tools, depth + 1, budget)
    } else if (['function', 'custom'].includes(tool.type)) {
      fields(tool, [
        'type',
        'name',
        'description',
        'parameters',
        'strict',
        'format',
        'defer_loading'
      ])
      if (!name(tool.name)) {
        fail()
      }
    } else if (tool.type === 'tool_search') {
      fields(tool, ['type', 'execution', 'description', 'parameters'])
      if (tool.execution !== 'client') {
        fail()
      }
    } else {
      fail()
    }
  }
}

function input(value) {
  if (text(value)) {
    return
  }
  if (!Array.isArray(value) || value.length > 1024) {
    fail()
  }
  const budget = { images: 0 }
  for (const item of value) {
    if (!object(item)) {
      fail()
    }
    const type = item.type ?? 'message'
    if (type === 'message') {
      fields(item, ['type', 'role', 'content', 'id', 'status', 'phase'])
      if (!['user', 'assistant', 'developer', 'system'].includes(item.role)) {
        fail()
      }
      content(item.content, budget)
    } else if (['function_call', 'custom_tool_call'].includes(type)) {
      fields(item, ['type', 'id', 'call_id', 'name', 'namespace', 'arguments', 'input', 'status'])
      if (!name(item.call_id) || !name(item.name)) {
        fail()
      }
      if (!text(type === 'function_call' ? item.arguments : item.input)) {
        fail()
      }
    } else if (['function_call_output', 'custom_tool_call_output'].includes(type)) {
      fields(item, ['type', 'id', 'call_id', 'name', 'namespace', 'output', 'status'])
      if (!name(item.call_id)) {
        fail()
      }
      content(item.output, budget)
    } else if (type === 'reasoning') {
      fields(item, ['type', 'id', 'summary', 'content', 'encrypted_content', 'status'])
    } else if (type === 'tool_search_call') {
      fields(item, ['type', 'id', 'call_id', 'execution', 'arguments', 'status'])
      if (!name(item.call_id) || item.execution !== 'client') {
        fail()
      }
    } else if (type === 'tool_search_output') {
      fields(item, ['type', 'id', 'call_id', 'execution', 'tools', 'status'])
      if (!name(item.call_id) || item.execution !== 'client') {
        fail()
      }
      tools(item.tools)
    } else {
      fail()
    }
  }
}

function structuralBudget(value, depth = 0, budget = { nodes: 0 }) {
  if (++budget.nodes > 100_000 || depth > 40) {
    fail()
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      structuralBudget(child, depth + 1, budget)
    }
  } else if (object(value)) {
    if (value.type === 'input_image') {
      rasterDataUrl(value.image_url)
    }
    for (const [key, child] of Object.entries(value)) {
      if (
        ['$ref', '$dynamicRef'].includes(key) &&
        (typeof child !== 'string' || !child.startsWith('#'))
      ) {
        fail()
      }
      structuralBudget(child, depth + 1, budget)
    }
  }
}

export function inferencePayload(value) {
  fields(value, [
    'model',
    'input',
    'instructions',
    'tools',
    'stream',
    'store',
    'temperature',
    'top_p',
    'max_output_tokens',
    'reasoning',
    'think',
    'text',
    'tool_choice',
    'parallel_tool_calls',
    'include',
    'truncation',
    'prompt_cache_key',
    'metadata',
    'client_metadata',
    'service_tier',
    'safety_identifier',
    'previous_response_id',
    'conversation',
    'background'
  ])
  structuralBudget(value)
  if (
    value.client_metadata != null &&
    (!object(value.client_metadata) ||
      Object.keys(value.client_metadata).length > 32 ||
      Object.entries(value.client_metadata).some(
        ([key, entry]) => !name(key) || !text(entry, 4096)
      ))
  ) {
    fail()
  }
  if (
    value.model !== FIXED_MODEL ||
    value.stream !== true ||
    (value.store !== undefined && value.store !== false)
  ) {
    fail()
  }
  if (
    value.previous_response_id != null ||
    value.conversation != null ||
    value.background === true
  ) {
    fail()
  }
  if (value.instructions !== undefined && !text(value.instructions)) {
    fail()
  }
  if (
    value.max_output_tokens !== undefined &&
    (!Number.isInteger(value.max_output_tokens) ||
      value.max_output_tokens < 1 ||
      value.max_output_tokens > 8192)
  ) {
    fail()
  }
  if (value.tool_choice !== undefined && !['auto', 'none'].includes(value.tool_choice)) {
    fail()
  }
  input(value.input)
  if (value.tools !== undefined) {
    tools(value.tools)
  }
  const {
    previous_response_id: _previousResponseId,
    conversation: _conversation,
    background: _background,
    client_metadata: _clientMetadata,
    ...stateless
  } = value
  return {
    ...stateless,
    model: FIXED_MODEL,
    stream: true,
    store: false,
    max_output_tokens: value.max_output_tokens ?? 4096
  }
}

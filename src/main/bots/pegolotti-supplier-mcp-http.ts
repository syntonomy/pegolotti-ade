import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { readBody } from './tool-relay/bot-tool-relay-requests'
import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import { registerPegolottiAssistantInstructionsTool } from './pegolotti-assistant-instructions-tool'

export async function servePegolottiMcpHttp(
  req: IncomingMessage,
  res: ServerResponse,
  createServer: () => McpServer,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  // Stateless transport keeps requests scoped to the authenticated bot on the existing relay.
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true })
  const body = req.method === 'POST' ? await readBody(req) : undefined
  let message: unknown
  if (body) {
    try {
      message = JSON.parse(body.toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
  }
  const server = createServer()
  try {
    if (readInstructions) {
      registerPegolottiAssistantInstructionsTool(server, readInstructions)
    }
    await server.connect(transport)
    await transport.handleRequest(req, res, message)
  } finally {
    await server.close()
  }
}

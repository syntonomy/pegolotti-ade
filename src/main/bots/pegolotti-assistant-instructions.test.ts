import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { makeTestBot } from './bot.test-fixture'
import {
  createPegolottiAssistantInstructionsReader,
  type PegolottiAssistantInstructionScope
} from './pegolotti-assistant-instructions'
import { registerPegolottiAssistantInstructionsTool } from './pegolotti-assistant-instructions-tool'

function instructionPayload(result: unknown): Record<string, unknown> {
  const { content: entries } = z.object({ content: z.unknown() }).parse(result)
  const [content] = z
    .array(z.object({ type: z.literal('text'), text: z.string() }))
    .min(1)
    .parse(entries)
  return z.record(z.string(), z.unknown()).parse(JSON.parse(content.text))
}

it('serves a template-only assistant its declared skill and bundled reference, and refuses other topics and a changed profile', async () => {
  let scope: PegolottiAssistantInstructionScope = {
    profileId: 'restaurant-a',
    bot: makeTestBot({ templateId: 'pegolotti-produits' })
  }
  const server = new McpServer({ name: 'pegolotti', version: '1' })
  const client = new Client({ name: 'instructions-reader', version: '1' })
  registerPegolottiAssistantInstructionsTool(
    server,
    createPegolottiAssistantInstructionsReader(() => scope)
  )
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverLink)
    await client.connect(clientLink)
    const skill = await client.callTool({
      name: 'lire_instructions_assistant',
      arguments: { nom: 'pegolotti-rapprocher-produits' }
    })
    expect(skill.isError).not.toBe(true)
    expect(instructionPayload(skill)).toMatchObject({
      nom: 'pegolotti-rapprocher-produits',
      source: 'assistant-template'
    })
    const guide = await client.callTool({
      name: 'lire_instructions_assistant',
      arguments: { nom: 'orchestration', reference: 'references/messaging-and-gates.md' }
    })
    expect(guide.isError).not.toBe(true)
    expect(instructionPayload(guide)).toMatchObject({
      nom: 'orchestration',
      source: 'bundled-guide',
      reference: 'messaging-and-gates'
    })
    const undeclared = await client.callTool({
      name: 'lire_instructions_assistant',
      arguments: { nom: 'pegolotti-consulter-stocks' }
    })
    expect(undeclared.isError).toBe(true)
    expect(instructionPayload(undeclared)).toEqual({ code: 'assistant_instructions_unavailable' })
    const outsideGuide = await client.callTool({
      name: 'lire_instructions_assistant',
      arguments: { nom: 'orchestration', reference: '../../auth.json' }
    })
    expect(outsideGuide.isError).toBe(true)
    expect(instructionPayload(outsideGuide)).toEqual({ code: 'assistant_instructions_unavailable' })
    scope = { ...scope, profileId: 'restaurant-b' }
    const stale = await client.callTool({
      name: 'lire_instructions_assistant',
      arguments: { nom: 'orchestration', complet: true }
    })
    expect(stale.isError).toBe(true)
    expect(instructionPayload(stale)).toEqual({ code: 'assistant_instructions_unavailable' })
  } finally {
    await client.close()
    await server.close()
  }
})

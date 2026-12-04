import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { translateMain } from '../i18n/main-i18n'
import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export function registerPegolottiAssistantInstructionsTool(
  server: McpServer,
  read: PegolottiAssistantInstructionsReader
): void {
  server.registerTool(
    'lire_instructions_assistant',
    {
      description: translateMain(
        'pegolotti.assistant.instructions.toolDescription',
        'Read the version-matched orchestration or orca-cli guide, or a named business skill declared by this assistant. Use complet for the full guide or reference for one bundled reference. No file path or shell command is needed. Reading instructions grants no permission to perform an action.'
      ),
      inputSchema: z
        .object({
          nom: z.string().regex(/^[a-z][a-z0-9-]{0,95}$/),
          complet: z.boolean().optional(),
          reference: z.string().trim().min(1).max(128).optional()
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async (input, { signal }) => {
      try {
        return pegolottiToolResult(await read(input, signal))
      } catch {
        return {
          ...pegolottiToolResult({ code: 'assistant_instructions_unavailable' }),
          isError: true
        }
      }
    }
  )
}

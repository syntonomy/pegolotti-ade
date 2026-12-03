import { z } from 'zod'
import type {
  CodexAppServerConnection,
  CodexAppServerServerRequest
} from '../../app-server/codex-app-server-connection-types'
import { CODEX_DYNAMIC_TOOL_CALL_METHOD } from '../prompts/codex-server-request-disposition'

export type CodexStructuredDynamicToolOrigin = Readonly<{
  sessionId: string
  workspaceId: string
  fence: number
}>

export type CodexStructuredDynamicToolDescriptor = Readonly<{
  name: string
  description: string
  inputSchema: Record<string, unknown>
}>

export type CodexStructuredDynamicToolCall = CodexStructuredDynamicToolOrigin &
  Readonly<{
    acquisitionGeneration: string
    threadId: string
    turnId: string
    callId: string
    arguments: unknown
    signal: AbortSignal
  }>

export type CodexStructuredDynamicTool = Readonly<{
  descriptor: CodexStructuredDynamicToolDescriptor
  invoke: (call: CodexStructuredDynamicToolCall) => Promise<{ success: boolean; text: string }>
}>

export type CodexStructuredDynamicToolResolver = (
  origin: CodexStructuredDynamicToolOrigin
) => CodexStructuredDynamicTool | undefined

export type AsyncCodexStructuredDynamicToolResolver = (
  origin: CodexStructuredDynamicToolOrigin
) => Promise<CodexStructuredDynamicTool | undefined>

type ResolvedSessionTools =
  | CodexStructuredDynamicTool
  | readonly CodexStructuredDynamicTool[]
  | undefined

export type CodexStructuredDynamicToolsForSession = (
  origin: CodexStructuredDynamicToolOrigin
) => ResolvedSessionTools | Promise<ResolvedSessionTools>

const providerId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\w-]+$/)
const callParams = z.object({
  threadId: providerId,
  turnId: providerId,
  callId: providerId,
  // Older providers omitted the namespace of bare functions.
  namespace: z.null().optional(),
  tool: z.string().min(1).max(64),
  arguments: z.unknown()
})

type ToolResponse = {
  success: boolean
  contentItems: { type: 'inputText'; text: string }[]
}

const refused: ToolResponse = { success: false, contentItems: [] }

type Call = {
  input: string
  toolName: string
  abort: AbortController
  response: Promise<ToolResponse>
  requests: Set<CodexAppServerServerRequest['id']>
  respondedSuccess?: string
}

export class CodexStructuredDynamicToolSession {
  private readonly calls = new Map<string, Map<string, Call>>()
  private readonly tools: ReadonlyMap<string, CodexStructuredDynamicTool>
  private closed = false

  constructor(
    private readonly origin: CodexStructuredDynamicToolOrigin & {
      acquisitionGeneration: string
      threadId: string
    },
    tools: readonly CodexStructuredDynamicTool[],
    private readonly connection: Pick<CodexAppServerConnection, 'respond'>,
    private readonly isTurnCurrent: (turnId: string) => boolean
  ) {
    this.tools = new Map(tools.map((tool) => [tool.descriptor.name, tool]))
  }

  /** Only the owning Codex connection provides these request coordinates. */
  accept(request: CodexAppServerServerRequest): boolean {
    if (request.method !== CODEX_DYNAMIC_TOOL_CALL_METHOD) {
      return false
    }
    const parsed = callParams.safeParse(request.params)
    if (!parsed.success) {
      return false
    }
    const params = parsed.data
    const tool = this.tools.get(params.tool)
    if (!tool) {
      return false
    }
    const current = () => !this.closed && this.isTurnCurrent(params.turnId)
    if (!current() || params.threadId !== this.origin.threadId || params.arguments === undefined) {
      this.connection.respond(request.id, refused)
      return true
    }
    const input = JSON.stringify(params.arguments)
    const turn = this.calls.get(params.turnId) ?? new Map<string, Call>()
    const previous = turn.get(params.callId)
    if (previous && (previous.toolName !== params.tool || previous.input !== input)) {
      this.connection.respond(request.id, refused)
      return true
    }
    const call = previous ?? this.invoke(tool, params, input, current)
    turn.set(params.callId, call)
    this.calls.set(params.turnId, turn)
    if (!call.requests.has(request.id)) {
      call.requests.add(request.id)
      void call.response.then((result) => {
        if (current() && !call.abort.signal.aborted) {
          this.connection.respond(request.id, result)
          if (result.success) {
            call.respondedSuccess = result.contentItems[0]?.text
          }
        }
      })
    }
    return true
  }

  readRespondedSuccess(
    threadId: string,
    turnId: string,
    callId: string,
    tool: string
  ): string | undefined {
    if (threadId !== this.origin.threadId || this.closed) {
      return undefined
    }
    const call = this.calls.get(turnId)?.get(callId)
    return call?.toolName === tool ? call.respondedSuccess : undefined
  }

  private invoke(
    tool: CodexStructuredDynamicTool,
    params: z.infer<typeof callParams>,
    input: string,
    current: () => boolean
  ): Call {
    const abort = new AbortController()
    const response: Promise<ToolResponse> = Promise.resolve()
      .then<ToolResponse>(async () => {
        if (!current() || abort.signal.aborted) {
          return refused
        }
        const result = await tool.invoke({
          ...this.origin,
          turnId: params.turnId,
          callId: params.callId,
          arguments: params.arguments,
          signal: abort.signal
        })
        return {
          success: result.success,
          contentItems: [{ type: 'inputText', text: result.text }]
        }
      })
      .catch(() => refused)
    return { input, toolName: params.tool, abort, response, requests: new Set() }
  }

  endTurn(turnId: string): void {
    const turn = this.calls.get(turnId)
    this.calls.delete(turnId)
    for (const call of turn?.values() ?? []) {
      call.abort.abort()
    }
  }

  close(): void {
    this.closed = true
    for (const turnId of this.calls.keys()) {
      this.endTurn(turnId)
    }
  }
}

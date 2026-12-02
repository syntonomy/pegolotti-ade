// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { BotSchema } from '../../../../shared/bot-types'
import {
  invoicePagesForAssistedReading,
  prepareAssistedInvoiceDraft
} from './pegolotti-assisted-invoice-draft'

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  runtime: vi.fn(),
  start: vi.fn(),
  readDraft: vi.fn(),
  appendDraft: vi.fn()
}))
vi.mock('@/components/editor/pdf/pdf-page-images', () => ({ renderPdfPageImages: mocks.render }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.runtime }))
vi.mock('@/lib/bot-catalog', () => ({ startBotSession: mocks.start }))
vi.mock('@/components/native-chat/drafts/native-chat-composer-draft-load', () => ({
  hydrateNativeChatComposerDrafts: async () => {}
}))
vi.mock('@/components/native-chat/drafts/native-chat-composer-draft-store', () => ({
  readNativeChatComposerDraft: mocks.readDraft
}))
vi.mock('@/components/native-chat/drafts/native-chat-draft-views', () => ({
  appendNativeChatDraftCache: mocks.appendDraft
}))

const source = {
  profileId: 'restaurant-a',
  supplierId: 'metro',
  invoiceId: 'fac-10',
  sourceHash: 'd'.repeat(64)
} as const
const sessionId = 'fd471a68-3c63-46ff-b826-4814d4d450e4'
const bot = BotSchema.parse({
  id: 'invoice-agent',
  name: 'Agent Factures',
  hostId: 'local',
  folder: 'invoice-agent',
  folderWorkspaceId: 'invoice-agent',
  pegolottiManagedRole: 'invoices',
  agent: 'codex',
  avatar: null,
  paused: false,
  members: [],
  slack: null,
  createdAt: 1,
  updatedAt: 1,
  chatSessionId: null,
  notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false }
})
const activeProfileId = useAppStore.getState().activeOrcaProfileId
const switching = useAppStore.getState().orcaProfileSwitching

beforeEach(() => {
  vi.resetAllMocks()
  useAppStore.setState({ activeOrcaProfileId: 'restaurant-a', orcaProfileSwitching: false })
  mocks.start.mockResolvedValue(sessionId)
  mocks.readDraft.mockReturnValue({ text: '', images: [] })
  mocks.appendDraft.mockReturnValue(true)
  mocks.render.mockImplementation(async (_pdf, pages: readonly number[]) =>
    pages.map((page) => ({
      page,
      image: new Blob([new Uint8Array([page])], { type: 'image/png' })
    }))
  )
})

afterEach(() => {
  useAppStore.setState({ activeOrcaProfileId: activeProfileId, orcaProfileSwitching: switching })
})

function request(signal: AbortSignal) {
  return {
    source,
    signal,
    title: 'FAC-10',
    content: 'AQID',
    pages: [4, 2],
    pdf: {
      numPages: 6,
      getData: async () => new Uint8Array([1, 2, 3]),
      getPermissions: vi.fn(),
      getPage: vi.fn()
    },
    api: {
      readInvoicePdf: vi.fn(async () => 'AQID'),
      prepareInvoicesAssistant: vi.fn(async () => bot)
    }
  }
}

it('publishes an unsent draft containing the requested pages in the exact native session', async () => {
  let upload = 0
  mocks.runtime.mockImplementation(
    async (_target, method: string, params: { uploadId?: string }) => {
      if (method === 'orchestration.partyLocation') {
        return { location: { kind: 'chat', sessionId, worktreeId: 'folder:invoice-agent' } }
      }
      if (method === 'agentSessionAttachment.uploadStart') {
        return { uploadId: `page-${++upload}` }
      }
      if (method === 'agentSessionAttachment.uploadCommit') {
        return {
          path: `C:/drafts/agent-session-attachments/${params.uploadId}/File.png`,
          byteLength: 1
        }
      }
      if (method !== 'agentSessionAttachment.uploadAppend') {
        throw new Error(`Unexpected runtime request: ${method}`)
      }
      return undefined
    }
  )
  const input = request(new AbortController().signal)
  await expect(prepareAssistedInvoiceDraft(input)).resolves.toEqual({
    sessionId,
    worktreeId: 'folder:invoice-agent'
  })
  expect(mocks.render).toHaveBeenCalledExactlyOnceWith(input.pdf, [4, 2], input.signal)
  expect(
    mocks.runtime.mock.calls
      .filter(([, method]) => method === 'agentSessionAttachment.uploadStart')
      .map(([, , upload]) => upload)
  ).toEqual([
    { sessionId, name: 'Page-4.png', byteLength: 1 },
    { sessionId, name: 'Page-2.png', byteLength: 1 }
  ])
  expect(mocks.appendDraft).toHaveBeenCalledExactlyOnceWith(
    `agent-session:${sessionId}`,
    expect.stringContaining('pages 4, 2'),
    { workspaceId: 'folder:invoice-agent', executionHostId: 'local' },
    [
      { id: 'page-1', path: 'C:/drafts/agent-session-attachments/page-1/File.png' },
      { id: 'page-2', path: 'C:/drafts/agent-session-attachments/page-2/File.png' }
    ]
  )
  expect(input.api.readInvoicePdf).toHaveBeenLastCalledWith('fac-10', source)
})

it('refuses a viewer whose bytes no longer match the verified original', async () => {
  const input = request(new AbortController().signal)
  input.pdf.getData = async () => new Uint8Array([2, 1, 3])
  await expect(prepareAssistedInvoiceDraft(input)).rejects.toThrow('PDF d’origine')
  expect(mocks.render).not.toHaveBeenCalled()
  expect(mocks.appendDraft).not.toHaveBeenCalled()
  expect(input.api.prepareInvoicesAssistant).not.toHaveBeenCalled()
})

it('aborts a partial upload and leaves the destination draft empty after cancellation', async () => {
  const controller = new AbortController()
  mocks.runtime.mockImplementation(async (_target, method: string) => {
    if (method === 'orchestration.partyLocation') {
      return { location: { kind: 'chat', sessionId, worktreeId: 'folder:invoice-agent' } }
    }
    if (method === 'agentSessionAttachment.uploadStart') {
      return { uploadId: 'page-1' }
    }
    if (method === 'agentSessionAttachment.uploadAppend') {
      controller.abort()
    }
    return undefined
  })
  await expect(prepareAssistedInvoiceDraft(request(controller.signal))).rejects.toMatchObject({
    name: 'AbortError'
  })
  expect(mocks.runtime).toHaveBeenLastCalledWith(
    { kind: 'local' },
    'agentSessionAttachment.uploadAbort',
    { uploadId: 'page-1' }
  )
  expect(mocks.appendDraft).not.toHaveBeenCalled()
})

it('requires an explicit selection of distinct in-range pages', () => {
  expect(invoicePagesForAssistedReading('4, 2', 6)).toEqual([4, 2])
  for (const value of ['', '0', '2, 2', '7', '1-3', '1,2,3,4']) {
    expect(invoicePagesForAssistedReading(value, 6)).toBeNull()
  }
})

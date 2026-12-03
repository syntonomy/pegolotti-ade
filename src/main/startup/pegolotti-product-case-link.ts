import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  productOrderCaseListRequest,
  productOrderCaseOpenRequest,
  type ProductOrderCaseListPage,
  type ProductOrderCaseListRequest,
  type ProductOrderCaseOpenRequest
} from '../../shared/pegolotti-product-order-case-list'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { PegolottiService } from '../pegolotti'
import { resolveProductCaseJournalTarget } from '../pegolotti/pegolotti-invoice-product-processing-target'
import type { SupplierOrderCatalogueCaseDelivery } from '../pegolotti/supplier-order-catalogue-case-delivery'
import type { SupplierOrderCatalogueCaseRef } from '../pegolotti/supplier-order-catalogue-cases'
import { mainProcessState as state } from './main-process-state'

export function registerPegolottiProductOrderCaseIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, startMonitoring?: boolean) => PegolottiService
): void {
  ipcMain.handle('pegolotti:listIncompleteProductOrderCases', (event, input: unknown) =>
    readPegolottiProductOrderCases(
      fromMainWindow(event, false),
      productOrderCaseListRequest.parse(input)
    )
  )
  ipcMain.handle('pegolotti:openProductOrderCase', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const request = productOrderCaseOpenRequest.parse(input)
    const frame = event.senderFrame
    return openPegolottiProductOrderCase(
      service,
      request,
      () =>
        frame !== null && event.senderFrame === frame && fromMainWindow(event, false) === service
    )
  })
}

async function readPegolottiProductOrderCases(
  service: PegolottiService,
  request: ProductOrderCaseListRequest
): Promise<ProductOrderCaseListPage | null> {
  if (state.activeOrcaProfile?.profile.id !== request.profileId) {
    return null
  }
  const bot = state.runtime?.bots
    .list()
    .find(({ templateId }) => templateId === PEGOLOTTI_PRODUCTS_TEMPLATE)
  if (bot?.hostId !== LOCAL_EXECUTION_HOST_ID || bot.agent !== 'codex') {
    return { botId: null, entries: [], nextCursor: null }
  }
  const suppliers = service
    .liveSupplierIds()
    .filter((id) => hasPegolottiSupplierReadAccess(bot, id))
  const page = await service.orderCatalogueCases.reviews.incomplete(
    bot.id,
    suppliers,
    request.after,
    request.order
  )
  return {
    ...page,
    entries: page.entries.map((entry) => ({
      ...entry,
      supplierName: service.supplierName(entry.supplierId)
    }))
  }
}

export function productCaseLinkScope(
  service: PegolottiService,
  profileId: string,
  stillInWindow: () => boolean
) {
  const profile = state.activeOrcaProfile
  const runtime = state.runtime
  const host = getStructuredAgentSessionHost()
  if (!profile || profile.profile.id !== profileId || !runtime || !host) {
    return null
  }
  const readDelivery = async (
    ref: SupplierOrderCatalogueCaseRef
  ): Promise<SupplierOrderCatalogueCaseDelivery | null> => {
    if (
      state.activeOrcaProfile !== profile ||
      state.runtime !== runtime ||
      getStructuredAgentSessionHost() !== host ||
      !stillInWindow() ||
      !service.liveSupplierIds().includes(ref.supplierId)
    ) {
      return null
    }
    const cases = service.orderCatalogueCases
    const delivery = await cases.readDelivery(ref)
    if (!delivery || !isOrcaSessionId(delivery.sessionId)) {
      return null
    }
    const bot = runtime.bots.list().find(({ id }) => id === delivery.botId)
    const recipient = host.deps.store.getRecord(delivery.sessionId)
    return bot?.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE &&
      bot.hostId === LOCAL_EXECUTION_HOST_ID &&
      bot.agent === 'codex' &&
      hasPegolottiSupplierReadAccess(bot, ref.supplierId) &&
      folderWorkspaceKey(bot.folderWorkspaceId) === delivery.workspaceId &&
      bot.chatSessionId !== delivery.sessionId &&
      recipient?.sessionId === delivery.sessionId &&
      recipient.provider === bot.agent &&
      recipient.location.workspaceKind === 'folder' &&
      recipient.location.workspaceId === delivery.workspaceId &&
      recipient.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      recipient.location.wslDistro === null &&
      (await cases.ownsReviewSession(bot.id, delivery.workspaceId, delivery.sessionId))
      ? delivery
      : null
  }
  return { readDelivery, host }
}

async function openPegolottiProductOrderCase(
  service: PegolottiService,
  request: ProductOrderCaseOpenRequest,
  stillInWindow: () => boolean
) {
  const scope = productCaseLinkScope(service, request.profileId, stillInWindow)
  if (!scope) {
    return null
  }
  const { supplierId, caseId, evidenceRevision } = request
  const ref = { supplierId, caseId, evidenceRevision }
  const matchesOrderCase = async () => {
    const entry = await service.orderCatalogueCases.read(ref)
    return entry && (!request.orderId || entry.orderId === request.orderId)
  }
  const delivery = await scope.readDelivery(ref)
  if (delivery?.botId !== request.botId || !(await matchesOrderCase())) {
    return null
  }
  try {
    const reader = await scope.host.journalReads(delivery.sessionId)
    const { snapshot } = await reader.operationWindow({
      operationIds: [delivery.operationId],
      withoutToolOutput: true
    })
    const current = await scope.readDelivery(ref)
    if (
      current?.operationId !== delivery.operationId ||
      current.sessionId !== delivery.sessionId ||
      current.botId !== delivery.botId ||
      !(await matchesOrderCase())
    ) {
      return null
    }
    return resolveProductCaseJournalTarget(current, snapshot)
  } catch {
    return null
  }
}

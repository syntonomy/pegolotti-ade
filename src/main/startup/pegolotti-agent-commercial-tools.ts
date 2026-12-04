import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiService } from '../pegolotti'
import type { PegolottiAssistantInstructionsReader } from '../bots/pegolotti-assistant-instructions'
import { servePegolottiDiscoveryTools } from '../bots/pegolotti-discovery-tools'
import { servePegolottiPurchasingTools } from '../bots/pegolotti-purchasing-tools'
import { servePegolottiRecipeTools } from '../bots/pegolotti-recipe-tools'
import { servePegolottiStocksTools } from '../bots/pegolotti-stocks-tools'
import { servePegolottiTreasuryTools } from '../bots/pegolotti-treasury-tools'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'

type CommercialAgentTool = 'discovery' | 'stocks' | 'treasury' | 'recipes' | 'purchasing'

export function isPegolottiCommercialAgentTool(value: string): value is CommercialAgentTool {
  return (
    value === 'discovery' ||
    value === 'stocks' ||
    value === 'treasury' ||
    value === 'recipes' ||
    value === 'purchasing'
  )
}

export async function servePegolottiCommercialAgentTools({
  req,
  res,
  scope,
  getService,
  canRead,
  botId,
  readInstructions
}: {
  req: IncomingMessage
  res: ServerResponse
  scope: { tools: CommercialAgentTool; profileId: string }
  getService: () => PegolottiService
  canRead: (id: PegolottiLiveSupplierId, readService?: () => PegolottiService) => boolean
  botId: string
  readInstructions: PegolottiAssistantInstructionsReader
}): Promise<void> {
  if (scope.tools === 'discovery') {
    const assertAccess = await requirePegolottiCommercialAccess(
      'supplier-discovery',
      scope.profileId
    ).catch(() => null)
    if (!assertAccess) {
      res.writeHead(403).end()
      return
    }
    await servePegolottiDiscoveryTools(
      req,
      res,
      () => {
        assertAccess()
        return getService()
      },
      readInstructions
    )
    return
  }
  if (
    scope.tools === 'stocks' ||
    scope.tools === 'treasury' ||
    scope.tools === 'recipes' ||
    scope.tools === 'purchasing'
  ) {
    const assertAccess = await requirePegolottiCommercialAccess(
      scope.tools === 'purchasing' ? 'preparation' : scope.tools,
      scope.profileId
    ).catch(() => null)
    if (!assertAccess) {
      res.writeHead(403).end()
      return
    }
    const commercialService = () => {
      assertAccess()
      return getService()
    }
    if (scope.tools === 'purchasing') {
      await servePegolottiPurchasingTools(
        req,
        res,
        commercialService,
        (id) => canRead(id, commercialService),
        scope.profileId,
        botId,
        readInstructions
      )
      return
    }
    if (scope.tools === 'recipes') {
      await servePegolottiRecipeTools(
        req,
        res,
        commercialService,
        scope.profileId,
        readInstructions
      )
      return
    }
    await (scope.tools === 'treasury'
      ? servePegolottiTreasuryTools(
          req,
          res,
          commercialService,
          (id) => canRead(id, commercialService),
          scope.profileId,
          readInstructions
        )
      : servePegolottiStocksTools(req, res, commercialService, scope.profileId, readInstructions))
  }
}

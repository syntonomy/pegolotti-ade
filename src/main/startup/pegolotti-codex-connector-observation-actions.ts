import type { z } from 'zod'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { connectorPortalToolInput } from './pegolotti-codex-connector-portal-input'
import type { createConnectorPortalDiscovery } from '../pegolotti/connector-portal-discovery'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { readPreparedConnectorPortalState } from '../pegolotti/connector-portal-registry'
import {
  inspectConnectorPublicPortal,
  openPreparedConnectorPortal,
  observeConnectorRenderedPortal
} from '../pegolotti/connector-portal-onboarding'

type Scope = {
  runtime: OrcaRuntimeService
  profileId: string
  taskId: string
  dispatchId: string
  signal: AbortSignal
  isCurrent: () => boolean
  preparePortal?: () => Promise<void>
}
const unavailable = { success: false, text: 'Cette observation du fournisseur est indisponible.' }

export async function readConnectorPage(
  discovery: Pick<ReturnType<typeof createConnectorPortalDiscovery>, 'readEvidence'>,
  path: string | undefined,
  current: () => boolean,
  documentsOnly: boolean,
  attachLinked?: (address: string) => Promise<unknown>
) {
  // An absolute address names a same-site shop: it is attached under the same checks first.
  if (path && !path.startsWith('/') && attachLinked) {
    await attachLinked(path)
  }
  const page = await discovery.readEvidence(path, current)
  return documentsOnly
    ? { path: page.path, links: page.links.map(({ path }) => path), scripts: page.scripts }
    : page
}

export async function invokeConnectorObservationAction(
  input: z.infer<typeof connectorPortalToolInput>,
  scope: Scope
): Promise<{ success: boolean; text: string } | undefined> {
  const { sitePublic, connexion, pageRendue } = input
  const { runtime, profileId, taskId, dispatchId, signal, isCurrent } = scope
  if (signal.aborted || !isCurrent()) {
    return unavailable
  }
  await scope.preparePortal?.()
  if (signal.aborted || !isCurrent()) {
    return unavailable
  }
  if (!sitePublic && !connexion && !pageRendue && !input.suivi && !input.activer) {
    const portal = readPreparedConnectorPortalState(profileId, taskId)
    if (portal && portal.state !== 'connected' && portal.state !== 'resume-failed') {
      return isCurrent()
        ? {
            success: true,
            text: JSON.stringify({
              ...portal,
              code: 'portal-session-unverified',
              next: { tool: 'observer_portail_fournisseur', arguments: { connexion: true } },
              instruction:
                'Appelle connexion:true pour vérifier la session existante ou ouvrir la connexion officielle. renouveler:true relit une observation et ne connecte pas le portail. Attends l’utilisateur seulement si ADE renvoie awaiting-login.'
            })
          }
        : unavailable
    }
  }
  if (sitePublic) {
    const result = await inspectConnectorPublicPortal(
      profileId,
      taskId,
      {
        siteRef: sitePublic.siteRef,
        select: sitePublic.selectionner,
        attach: sitePublic.rattacher,
        observedAddress: sitePublic.adresseObservee
      },
      signal,
      isCurrent
    )
    return isCurrent() ? { success: true, text: JSON.stringify(result) } : unavailable
  }
  if (connexion) {
    const result = await openPreparedConnectorPortal(profileId, taskId, signal, isCurrent)
    const waiting =
      'ownerClosed' in result
        ? {
            instruction:
              'Le propriétaire a fermé la fenêtre de connexion sans connexion vérifiée. Ne rappelle pas connexion:true : termine avec worker_done outcome=failed, blockedCode="portal-user-action-required". ADE reprend seul quand le propriétaire rouvre le portail et se connecte.'
          }
        : result.state === 'awaiting-login' &&
          ('linkedOrigin' in result
            ? {
                instruction:
                  'Le propriétaire termine la connexion de la boutique liée dans la fenêtre ouverte par ADE. Rappelle connexion:true pour suivre son état, puis relance la lecture de cette boutique.'
              }
            : {
                instruction:
                  'Le propriétaire se connecte dans la fenêtre ouverte par ADE. ADE détecte cette connexion et te relance seul : ne fais pas demander au propriétaire de la confirmer.'
              })
    return isCurrent()
      ? { success: true, text: JSON.stringify({ ...result, ...waiting }) }
      : unavailable
  }
  if (pageRendue) {
    const latest = readPegolottiConnectorTaskRequest(runtime, taskId)
    if (!latest || !isCurrent()) {
      return unavailable
    }
    const action =
      pageRendue.action === 'ouvrir'
        ? { kind: 'open' as const, url: new URL(pageRendue.chemin, latest.origin).href }
        : pageRendue.action === 'suivre'
          ? { kind: 'follow' as const, reference: pageRendue.reference }
          : {
              kind: 'search' as const,
              reference: pageRendue.reference,
              text: pageRendue.texte
            }
    const result = await observeConnectorRenderedPortal(
      profileId,
      taskId,
      `${taskId}:${dispatchId}`,
      action,
      signal,
      isCurrent
    )
    return isCurrent() ? { success: true, text: JSON.stringify(result) } : unavailable
  }
  return undefined
}

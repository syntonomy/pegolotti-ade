import type { z } from 'zod'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { connectorPortalToolInput } from './pegolotti-codex-connector-portal-input'
import type { createConnectorPortalDiscovery } from '../pegolotti/connector-portal-discovery'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { readPreparedConnectorPortalState } from '../pegolotti/connector-portal-registry'
import { CONNECTOR_UNVERIFIED_SESSION_INSTRUCTIONS } from '../pegolotti/connector-onboarding-worker'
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
  discovery: Pick<ReturnType<typeof createConnectorPortalDiscovery>, 'readAddress'>,
  path: string | undefined,
  current: () => boolean,
  documentsOnly: boolean,
  read?: Parameters<ReturnType<typeof createConnectorPortalDiscovery>['readAddress']>[2]
) {
  const page = await discovery.readAddress(path, current, read)
  return documentsOnly && 'links' in page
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
                'Appelle connexion:true : ADE contrôle la session ou ouvre la fenêtre de connexion au propriétaire. renouveler:true ne connecte pas le portail.'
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
        observedAddress: sitePublic.adresseObservee
      },
      signal,
      isCurrent
    )
    return isCurrent() ? { success: true, text: JSON.stringify(result) } : unavailable
  }
  if (connexion) {
    const result = await openPreparedConnectorPortal(
      profileId,
      taskId,
      signal,
      isCurrent,
      connexion === true ? undefined : connexion.page
    )
    const instruction =
      'ownerClosed' in result && 'session' in result
        ? `Le propriétaire a fermé la fenêtre de connexion ; ADE ne la rouvre pas. ${CONNECTOR_UNVERIFIED_SESSION_INSTRUCTIONS}`
        : 'ownerClosed' in result
          ? 'Le propriétaire a fermé la fenêtre de connexion sans connexion vérifiée. Ne rappelle pas connexion : termine avec worker_done outcome=failed, blockedCode="portal-user-action-required". Indique la page et la raison. ADE reprend seul quand le propriétaire rouvre le portail et se connecte.'
          : result.state === 'awaiting-login'
            ? 'Le propriétaire se connecte dans la fenêtre ouverte par ADE. ADE te relance seul dès que la fenêtre quitte le formulaire : ne fais pas demander au propriétaire de la confirmer.'
            : 'session' in result
              ? CONNECTOR_UNVERIFIED_SESSION_INSTRUCTIONS
              : undefined
    const waiting = instruction && { instruction }
    return isCurrent()
      ? { success: true, text: JSON.stringify({ ...result, ...waiting }) }
      : unavailable
  }
  if (pageRendue) {
    const latest = readPegolottiConnectorTaskRequest(runtime, taskId)
    if (!latest || !isCurrent()) {
      return unavailable
    }
    const action = {
      ...(pageRendue.action === 'ouvrir'
        ? { kind: 'open' as const, url: new URL(pageRendue.chemin, latest.origin).href }
        : pageRendue.action === 'suivre'
          ? { kind: 'follow' as const, reference: pageRendue.reference }
          : {
              kind: 'search' as const,
              reference: pageRendue.reference,
              text: pageRendue.texte
            }),
      ...(pageRendue.reponses && { responses: pageRendue.reponses })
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

import type { PegolottiEasyCmdSupplierManifest } from '../../shared/pegolotti-connector-easycmd-manifest'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import {
  connectorWorkflowDigest,
  connectorWorkflowRole,
  connectorWorkflowStep
} from './connector-workflow-plan'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { easyCmdCartProbeBuild, type EasyCmdCartProbe } from './connector-easycmd-activation'
import {
  connectorPortalCartProofAt,
  connectorWorkflowPortalProofReusable
} from './connector-workflow-portal-proof'
import { ConnectorLiveCartProbeFailure } from './connector-live-cart-probe-failure'
import { createConnectorCartProbeJournal } from './connector-cart-probe-journal'
import { easyCmdWorkflowRoles as nativeRoles } from './connector-easycmd-workflow-plan'
import type { PegolottiLogReporter } from './pegolotti-logs'

export async function testEasyCmdOrderDraft(
  profileId: string,
  manifest: PegolottiEasyCmdSupplierManifest,
  accountKey: string,
  context: ConnectorWorkflowContext & { ownerCurrent?: () => boolean },
  reused?: EasyCmdCartProbe,
  report?: PegolottiLogReporter
): Promise<EasyCmdCartProbe> {
  const build = easyCmdCartProbeBuild()
  await mutateConnectorWorkflow(context, (record) => {
    if (record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')) {
      throw new Error('cart-restoration-unverified')
    }
    if (record.cartProbeStarted) {
      throw new Error('connector-workflow-stage-busy')
    }
    const kept = record.portal
    if (
      !reused &&
      kept &&
      build &&
      kept.build === build &&
      kept.cartRestored &&
      kept.manifestDigest === connectorWorkflowDigest(manifest) &&
      kept.accountFingerprint === connectorWorkflowDigest(accountKey) &&
      connectorWorkflowPortalProofReusable(record, Date.now())
    ) {
      const verifiedAt = connectorPortalCartProofAt(kept)
      reused = { operations: [], restored: true, accountKey, verifiedAt }
    }
    record.draft = { manifest: JSON.stringify(manifest), tests: [] }
    delete record.fixture
    for (const role of nativeRoles) {
      const entry = connectorWorkflowRole(record, role)
      entry.implementation = 'native'
      entry.implementationHash = connectorWorkflowDigest({ protocol: 'easycmd', manifest, role })
      delete entry.fixtureHash
      delete entry.evidenceDigest
      for (const step of entry.steps.filter((step) => step.phase !== 'decouvrir')) {
        Object.assign(step, { state: 'locked', blockedBy: ['decouvrir'] })
        delete step.proofKind
        delete step.diagnosticCode
      }
      Object.assign(connectorWorkflowStep(record, 'decouvrir', role), {
        state: 'verified',
        blockedBy: [],
        proofKind: 'native-observation'
      })
    }
    Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
      state: 'running',
      blockedBy: []
    })
    record.cartProbeStarted = true
    delete record.portal
  })
  // The cart journal and failure record follow the worker's lease, not unrelated coordinator edits.
  const owned = { ...context, current: context.ownerCurrent ?? context.current }
  let probed: EasyCmdCartProbe | undefined
  try {
    const proof = (probed =
      reused ??
      (await probeConnectorLiveCart(
        profileId,
        manifest,
        context.current,
        undefined,
        accountKey,
        createConnectorCartProbeJournal(profileId, manifest, owned, report)
      )))
    // A reused proof keeps the time its real cart write was verified.
    const verifiedAt = reused?.verifiedAt ?? Date.now()
    await mutateConnectorWorkflow(context, (record) => {
      record.cartProbeStarted = false
      record.portal = {
        manifestDigest: connectorWorkflowDigest(manifest),
        owner: context.owner,
        accountFingerprint: connectorWorkflowDigest(accountKey),
        cartRestored: proof.restored,
        ...(build && { build }),
        verifiedAt
      }
      for (const role of nativeRoles) {
        Object.assign(connectorWorkflowStep(record, 'recette-portail', role), {
          state: 'verified',
          blockedBy: [],
          proofKind: role === 'cart' || role === 'cartChange' ? 'native-cart' : 'native-read'
        })
      }
      const step = connectorWorkflowStep(record, 'recette-portail')
      Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-cart' })
      delete step.diagnosticCode
    })
    return { ...proof, verifiedAt }
  } catch (error) {
    const restored =
      error instanceof ConnectorLiveCartProbeFailure ? error.proof.restored : !!probed?.restored
    await mutateConnectorWorkflow(owned, (record) => {
      record.cartProbeStarted = false
      Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
        state: restored ? 'needs-fix' : 'waiting-user',
        blockedBy: [],
        diagnosticCode: restored ? 'live-cart-test-failed' : 'cart-restoration-unverified'
      })
    }).catch(() => {})
    throw error
  }
}

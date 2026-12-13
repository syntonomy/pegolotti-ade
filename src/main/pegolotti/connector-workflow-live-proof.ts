import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import {
  pegolottiConnectorRecipeProofSchema,
  type PegolottiConnectorLiveReadProof,
  type PegolottiConnectorRecipeProof
} from '../../shared/pegolotti-connector-recipe-proof'
import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import {
  connectorPortalCartProofFresh,
  connectorWorkflowPortalProofReusable
} from './connector-workflow-portal-proof'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import { translateMain } from '../i18n/main-i18n'
import { SupplierLoginRequired } from './supplier-adapter'
import { verifySupplierConnectorAccount } from './connector-activation-account'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import type { ConnectorAuthoringInput } from './connector-authoring-validation'
import type { VerifiedConnectorLiveCatalogue } from './connector-live-cart-catalogue'

export async function freshConnectorWorkflowLiveProof(input: {
  manifest: PegolottiConnectorManifest
  recipe: PegolottiConnectorRecipeProof
  workflow: ConnectorWorkflowRecord | null
  taskId: string
  owner: ConnectorWorkflowOwner
  current: () => boolean
  verifyAccount: () => Promise<string | null>
  now?: () => number
}): Promise<PegolottiConnectorLiveReadProof | undefined> {
  const { manifest, workflow, recipe, current } = input
  const portal = workflow?.portal
  const fixture = workflow?.fixture
  const live = fixture?.recipeProof?.liveRead
  const now = input.now ?? Date.now
  const recent = () => portal && now() >= portal.verifiedAt && now() - portal.verifiedAt < 300_000
  if (
    !current() ||
    !workflow ||
    !portal ||
    !fixture?.recipeProof ||
    !live?.catalogueRead?.complete ||
    live.catalogueRead.products === 0 ||
    live.catalogueRead.pricedProducts !== live.catalogueRead.products ||
    (manifest.version === 1 &&
      manifest.promotions?.mode === 'catalogue' &&
      (!live.promotionsRead ||
        (manifest.promotions.coverage === 'listed' &&
          live.promotionsRead.coverage !== 'listed'))) ||
    workflow.taskId !== input.taskId ||
    workflow.origin !== manifest.origin ||
    connectorWorkflowDigest(workflow.owner) !== connectorWorkflowDigest(input.owner) ||
    connectorWorkflowDigest(portal.owner) !== connectorWorkflowDigest(workflow.owner) ||
    fixture.manifestDigest !== connectorWorkflowDigest(manifest) ||
    portal.manifestDigest !== fixture.manifestDigest ||
    portal.accountFingerprint !== connectorWorkflowDigest(live.accountKey) ||
    (manifest.routes.cart &&
      (!portal.cartRestored || !live.cartRead || !connectorPortalCartProofFresh(portal, now()))) ||
    !['decouvrir', 'construire', 'recette-fictive', 'recette-portail'].every((phase) =>
      workflow.steps.some((step) => step.phase === phase && step.state === 'verified')
    ) ||
    !recent()
  ) {
    return undefined
  }
  const { liveRead: _live, ...prior } = fixture.recipeProof
  if (
    JSON.stringify(pegolottiConnectorRecipeProofSchema.parse(prior)) !==
    JSON.stringify(pegolottiConnectorRecipeProofSchema.parse(recipe))
  ) {
    return undefined
  }
  const account = await input.verifyAccount()
  if (!current() || !recent()) {
    return undefined
  }
  if (!account || connectorWorkflowDigest(account) !== portal.accountFingerprint) {
    throw new SupplierLoginRequired('Le compte fournisseur a changé depuis la recette réelle.')
  }
  return live
}

export async function readConnectorWorkflowLiveProof(
  input: ConnectorAuthoringInput,
  manifest: PegolottiConnectorManifest,
  recipe: PegolottiConnectorRecipeProof,
  onVerifiedCatalogue: (catalogue: VerifiedConnectorLiveCatalogue) => void
) {
  const reused =
    input.mode === 'delivery' && input.workflow
      ? await freshConnectorWorkflowLiveProof({
          manifest,
          recipe,
          workflow: input.preparedWorkflow ?? null,
          taskId: input.request.taskId,
          owner: input.workflow.owner,
          current: input.current,
          verifyAccount: () =>
            verifySupplierConnectorAccount(input.profileId, manifest, input.current)
        })
      : undefined
  return reused
    ? { live: reused, verifiedAt: input.preparedWorkflow!.portal!.verifiedAt }
    : {
        live: await verifySupplierConnectorLiveRead(
          input.profileId,
          manifest,
          input.current,
          onVerifiedCatalogue
        )
      }
}

/** A kept cart proof only needs a redelivery for this session; without one the cart test runs again. */
export function connectorLiveCartTestIssue(
  workflow: ConnectorWorkflowRecord | null,
  now = Date.now()
): ConnectorManifestIssue {
  return {
    path: ['cart'],
    code: 'live-cart-test-required',
    message:
      workflow && connectorWorkflowPortalProofReusable(workflow, now)
        ? translateMain(
            'pegolotti.connectorReview.liveCartProofRefresh',
            'Deliver the connection again without a new cart write: the restored cart test on this account is reused for this session.'
          )
        : translateMain(
            'pegolotti.connectorReview.liveCartTestRequired',
            'The new connection requires a restored live cart test on this account from the last 7 days.'
          )
  }
}

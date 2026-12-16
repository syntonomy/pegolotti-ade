import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import {
  connectorRouteOrigin,
  isConnectorLinkedRouteRole
} from '../../shared/pegolotti-connector-linked-site'
import type {
  ConnectorWorkflowPhase,
  ConnectorWorkflowRecord,
  ConnectorWorkflowStep
} from '../../shared/pegolotti-connector-workflow'

export function connectorWorkflowDraftManifest(record: ConnectorWorkflowRecord) {
  try {
    const parsed = pegolottiConnectorManifestSchema.safeParse(
      JSON.parse(record.draft?.manifest ?? 'null')
    )
    return parsed.success && parsed.data.origin === record.origin ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function connectorWorkflowRequiredRoles(manifest: PegolottiConnectorManifest) {
  const programs = manifest.version === 1 ? manifest.programs : undefined
  const required = new Set<ConnectorProgramRole>([
    'account',
    'catalogue',
    ...connectorProgramRoles.filter((role) => programs?.[role])
  ])
  if ('orders' in manifest.routes && manifest.routes.orders) {
    required.add('orders')
  }
  if (manifest.routes.invoices) {
    required.add('invoices')
  }
  if (manifest.routes.cart) {
    required.add('cart')
    required.add('cartChange')
    required.add('orderConditions')
  }
  if (manifest.version === 1 && manifest.dispatchOffer) {
    required.add('offer')
  }
  return required
}

export function retireConnectorWorkflowRoles(
  record: ConnectorWorkflowRecord,
  manifest: PegolottiConnectorManifest
) {
  const declared = connectorWorkflowRequiredRoles(manifest)
  record.roles = record.roles.filter(
    (role) =>
      declared.has(role.role) ||
      (role.role === 'cart' &&
        (record.cartQualificationRequired ||
          role.steps.some((step) => step.phase === 'decouvrir' && step.state === 'verified'))) ||
      role.steps.some((step) => step.phase === 'decouvrir' && step.state === 'unsupported')
  )
}

function roleSource(manifest: PegolottiConnectorManifest, role: ConnectorProgramRole) {
  const path = roleRoute(manifest, role)
  const routed = role === 'cartChange' || role === 'orderConditions' ? 'cart' : role
  const origin =
    manifest.version === 1 && isConnectorLinkedRouteRole(routed)
      ? connectorRouteOrigin(manifest, routed)
      : manifest.origin
  // A route served by a linked shop is observed under that shop's origin.
  return path && origin !== manifest.origin ? origin + path : path
}

function roleRoute(manifest: PegolottiConnectorManifest, role: ConnectorProgramRole) {
  if (role === 'cartChange' || role === 'orderConditions') {
    return manifest.routes.cart
  }
  if (role === 'offer') {
    return manifest.version === 1 ? manifest.dispatchOffer?.path : undefined
  }
  if (role === 'orders') {
    return 'orders' in manifest.routes ? manifest.routes.orders : undefined
  }
  return manifest.routes[role]
}

/** Fixed reads a role declares on a linked shop, keyed by origin as their observations are. */
function linkedRoleSources(manifest: PegolottiConnectorManifest, role: ConnectorProgramRole) {
  const reads = manifest.version === 1 ? (manifest.programs?.[role]?.reads ?? []) : []
  return reads.flatMap(({ origin, path }) =>
    origin && origin !== manifest.origin && !path.includes(':') ? [origin + path] : []
  )
}

function lock(step: ConnectorWorkflowStep, blockedBy: ConnectorWorkflowStep['phase']) {
  if (step.diagnosticCode) {
    step.lastDiagnosticCode = step.diagnosticCode
  }
  Object.assign(step, { state: 'locked', blockedBy: [blockedBy] })
  delete step.diagnosticCode
  delete step.proofKind
}

export function resetConnectorWorkflowRoleSources(
  record: ConnectorWorkflowRecord,
  previous: PegolottiConnectorManifest | undefined,
  manifest: PegolottiConnectorManifest
) {
  if (!previous) {
    return
  }
  const declared = connectorWorkflowRequiredRoles(manifest)
  for (const role of record.roles) {
    if (!declared.has(role.role)) {
      continue
    }
    if (roleSource(previous, role.role) === roleSource(manifest, role.role)) {
      continue
    }
    const discovery = role.steps.find((step) => step.phase === 'decouvrir')
    if (discovery) {
      lock(discovery, 'decouvrir')
      discovery.state = 'ready'
      discovery.blockedBy = []
    }
    for (const step of role.steps.filter((step) => step.phase !== 'decouvrir')) {
      lock(step, 'decouvrir')
    }
  }
}

export function bindConnectorWorkflowRoleSources(
  record: ConnectorWorkflowRecord,
  manifest: PegolottiConnectorManifest,
  digest: string
) {
  const portal = record.portal
  const scopedPortal =
    portal?.manifestDigest === digest && record.fixture?.manifestDigest === digest
  const live = scopedPortal ? record.fixture?.recipeProof?.liveRead : undefined
  const readRole = (role: ConnectorProgramRole) => {
    if (
      scopedPortal &&
      record.roles.some(
        (entry) =>
          entry.role === role &&
          entry.steps.some(
            (step) =>
              step.phase === 'recette-portail' &&
              step.state === 'verified' &&
              (step.proofKind === 'native-read' || step.proofKind === 'native-cart')
          )
      )
    ) {
      return true
    }
    if (!live) {
      return false
    }
    switch (role) {
      case 'account':
        return Boolean(live.accountKey)
      case 'catalogue':
        return Boolean(live.catalogueRead)
      case 'orders':
        return Boolean(live.ordersRead)
      case 'invoices':
        return Boolean(live.invoicesRead)
      case 'offer':
        return Boolean(live.offerRead)
      case 'cart':
      case 'cartChange':
      case 'orderConditions':
        return live.cartRead === true
    }
  }
  for (const role of record.roles) {
    const discovery = role.steps.find((step) => step.phase === 'decouvrir')
    if (!discovery || discovery.state === 'unsupported') {
      continue
    }
    const source = roleSource(manifest, role.role)
    const boundCart =
      (role.role === 'cartChange' || role.role === 'orderConditions') &&
      record.roles.some(
        (entry) =>
          entry.role === 'cart' &&
          entry.steps.some(
            (step) =>
              step.phase === 'decouvrir' &&
              step.state === 'verified' &&
              (step.proofKind === 'native-observation' || step.proofKind === 'native-read')
          )
      )
    if (
      readRole(role.role) ||
      boundCart ||
      (record.observedPaths?.length &&
        (role.role === 'account' ||
          [source, ...linkedRoleSources(manifest, role.role)].some(
            (path) => path && record.observedPaths?.includes(path)
          )))
    ) {
      Object.assign(discovery, {
        state: 'verified',
        blockedBy: [],
        proofKind: readRole(role.role) ? 'native-read' : 'native-observation'
      })
      delete discovery.diagnosticCode
    }
  }
}

export function refreshConnectorWorkflowRolePhase(
  record: ConnectorWorkflowRecord,
  phase: ConnectorWorkflowPhase,
  manifest: PegolottiConnectorManifest | undefined
) {
  const previous =
    phase === 'construire'
      ? 'decouvrir'
      : phase === 'recette-fictive'
        ? 'construire'
        : 'recette-fictive'
  const globalReady = record.steps.some(
    (step) => step.phase === previous && step.state === 'verified'
  )
  const declared = manifest
    ? connectorWorkflowRequiredRoles(manifest)
    : new Set<ConnectorProgramRole>()
  const uncertain =
    phase === 'recette-portail' &&
    record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')
  for (const role of record.roles) {
    const step = role.steps.find((step) => step.phase === phase)
    const absent = role.steps.some(
      (step) => step.phase === 'decouvrir' && step.state === 'unsupported'
    )
    if (!step || (step.state === 'unsupported' && absent)) {
      continue
    }
    const ready =
      globalReady &&
      !uncertain &&
      declared.has(role.role) &&
      role.steps.some((step) => step.phase === previous && step.state === 'verified')
    if (!ready) {
      lock(step, previous)
    } else if (step.state === 'locked' || step.state === 'ready' || step.state === 'unsupported') {
      const proof =
        phase === 'construire'
          ? 'native-draft'
          : phase === 'recette-fictive' && role.fixtureHash === role.implementationHash
            ? 'native-fixture'
            : undefined
      Object.assign(step, { state: proof ? 'verified' : 'ready', blockedBy: [] })
      if (proof) {
        step.proofKind = proof
      }
    }
  }
}

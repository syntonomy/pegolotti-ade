import { z } from 'zod'
import { connectorProgramRoles } from './pegolotti-connector-program'
import { pegolottiConnectorRecipeProofSchema } from './pegolotti-connector-recipe-proof'
import { pegolottiConnectorCartDiagnosticSchema } from './pegolotti-connector-cart-diagnostic'
import { observedPath } from './pegolotti-connector-routes'
import { connectorCartRecoverySchema } from './pegolotti-connector-cart-recovery'
import { PEGOLOTTI_APP_CORRECTION_CODE } from './pegolotti-agent-app-integrity'

export const connectorWorkflowPhases = [
  'decouvrir',
  'construire',
  'recette-fictive',
  'recette-portail',
  'activer',
  'importer'
] as const
export const connectorWorkflowStates = [
  'locked',
  'ready',
  'running',
  'verified',
  'needs-fix',
  'waiting-user',
  'unsupported'
] as const
export const connectorWorkflowOwnerSchema = z.strictObject({
  dispatchId: z.string().regex(/^ctx_[a-f0-9]{12}$/),
  sessionId: z.string().min(1).max(256),
  fence: z.number().int().nonnegative()
})
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const code = z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/)
export const connectorCartQualificationSchema = z.strictObject({
  source: z.literal('agent-review'),
  classification: z.enum(['absent', 'envoi-direct']),
  sources: z
    .array(z.strictObject({ path: observedPath, digest }))
    .min(1)
    .max(8),
  reason: z.string().trim().min(1).max(1000),
  owner: connectorWorkflowOwnerSchema,
  reviewedAt: z.number().finite().nonnegative()
})
export const connectorWorkflowStepSchema = z.strictObject({
  phase: z.enum(connectorWorkflowPhases),
  state: z.enum(connectorWorkflowStates),
  blockedBy: z.array(z.enum(connectorWorkflowPhases)).max(6),
  proofKind: z
    .enum([
      'native-observation',
      'native-draft',
      'native-fixture',
      'native-read',
      'native-cart',
      'native-activation',
      'native-import'
    ])
    .optional(),
  diagnosticCode: code.optional(),
  lastDiagnosticCode: code.optional()
})
export const connectorWorkflowRoleSchema = z.strictObject({
  role: z.enum(connectorProgramRoles),
  implementation: z.enum(['native', 'program']),
  implementationHash: digest,
  evidenceDigest: digest.optional(),
  fixtureHash: digest.optional(),
  steps: z.array(connectorWorkflowStepSchema).max(6)
})
export const connectorWorkflowRecoverySchema = z.strictObject({
  attempts: z.number().int().min(0).max(100),
  limit: z.number().int().min(1).max(100).optional(),
  signature: z.string().min(1).max(128),
  signatures: z
    .array(z.strictObject({ signature: digest, attempts: z.number().int().min(1).max(8) }))
    .max(8)
    .optional(),
  nextAt: z.number().finite().nonnegative(),
  state: z.enum(['scheduled', 'running', 'waiting-user', 'blocked']),
  code: code.optional(),
  waitingSince: z.number().finite().nonnegative().optional(),
  remindedAt: z.number().finite().nonnegative().optional(),
  /** A streak of supplier-side outages retried apart from the attempt budget. */
  transient: z
    .strictObject({
      since: z.number().finite().nonnegative(),
      attempts: z.number().int().min(0).max(1000)
    })
    .optional(),
  question: z
    .strictObject({
      id: z.string().min(1).max(128),
      text: z.string().max(280),
      askedAt: z.number().finite().nonnegative()
    })
    .optional()
})
export const connectorRecoveryBuildSchema = z.string().regex(/^[a-f0-9]{12,64}$/)
/** A spent recovery budget starts over after this pause, so a lasting failure is retried daily. */
export const CONNECTOR_RECOVERY_BUDGET_REFRESH_MS = 24 * 60 * 60_000
export const connectorWorkflowRecordSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    taskId: z.string().regex(/^task_[a-f0-9]{12}$/),
    origin: z.string().url().max(2048),
    revision: z.number().int().nonnegative(),
    owner: connectorWorkflowOwnerSchema,
    cartQualificationRequired: z.literal(true).optional(),
    cartQualification: connectorCartQualificationSchema.optional(),
    updatedAt: z.number().finite().nonnegative(),
    steps: z.array(connectorWorkflowStepSchema).max(6),
    roles: z.array(connectorWorkflowRoleSchema).max(8),
    observedPaths: z.array(observedPath).max(128).optional(),
    cartProbeStarted: z.boolean().optional(),
    cartRecovery: connectorCartRecoverySchema.optional(),
    cartOwnerCheckedAt: z.number().finite().nonnegative().optional(),
    draft: z
      .strictObject({
        manifest: z.string().max(512 * 1024),
        tests: z.array(z.json()).max(128),
        diagnostic: pegolottiConnectorCartDiagnosticSchema.optional(),
        manifestIssues: z
          .array(
            z.strictObject({
              path: z.array(z.union([z.string().max(64), z.number().int()])).max(8),
              message: z.string().max(240)
            })
          )
          .max(20)
          .optional()
      })
      .optional(),
    fixture: z
      .strictObject({
        manifestDigest: digest,
        roleHashes: z
          .array(z.strictObject({ role: z.enum(connectorProgramRoles), hash: digest }))
          .max(8),
        recipeProof: pegolottiConnectorRecipeProofSchema.optional()
      })
      .optional(),
    portal: z
      .strictObject({
        manifestDigest: digest,
        owner: connectorWorkflowOwnerSchema,
        accountFingerprint: digest,
        cartRestored: z.boolean().optional(),
        /** When the real cart was written and restored; a reused proof keeps this time. */
        cartVerifiedAt: z.number().finite().nonnegative().optional(),
        /** The app build whose bundled connector wrote to the cart, when the connector is built in. */
        build: z
          .string()
          .regex(/^[a-f0-9]{12,64}$/)
          .optional(),
        verifiedAt: z.number().finite().nonnegative()
      })
      .optional(),
    recovery: connectorWorkflowRecoverySchema
      .extend({
        /** Held beside the stored record, which older builds parse strictly: the commit an app
         *  correction last stopped on, so another commit retries it once. */
        build: connectorRecoveryBuildSchema.optional()
      })
      .optional()
  })
  .superRefine((record, context) => {
    if (
      record.cartRecovery &&
      new TextEncoder().encode(JSON.stringify(record.cartRecovery)).byteLength > 256 * 1024
    ) {
      context.addIssue({
        code: 'custom',
        path: ['cartRecovery'],
        message: 'connector-cart-recovery-too-large'
      })
    }
    if (
      record.draft &&
      new TextEncoder().encode(JSON.stringify(record.draft)).byteLength > 1024 * 1024
    ) {
      context.addIssue({
        code: 'custom',
        path: ['draft'],
        message: 'connector-workflow-draft-too-large'
      })
    }
    const origin = URL.parse(record.origin)
    if (
      !origin ||
      origin.protocol !== 'https:' ||
      origin.origin !== record.origin ||
      origin.username ||
      origin.password
    ) {
      context.addIssue({
        code: 'custom',
        path: ['origin'],
        message: 'connector-workflow-origin-invalid'
      })
    }
  })

export type ConnectorWorkflowPhase = (typeof connectorWorkflowPhases)[number]
export type ConnectorWorkflowState = (typeof connectorWorkflowStates)[number]
export type ConnectorWorkflowOwner = z.infer<typeof connectorWorkflowOwnerSchema>
export type ConnectorWorkflowStep = z.infer<typeof connectorWorkflowStepSchema>
export type ConnectorWorkflowRecord = z.infer<typeof connectorWorkflowRecordSchema>
export type ConnectorWorkflowSummary = Pick<
  ConnectorWorkflowRecord,
  | 'taskId'
  | 'origin'
  | 'revision'
  | 'updatedAt'
  | 'steps'
  | 'roles'
  | 'cartQualificationRequired'
  | 'cartQualification'
> & {
  dispatchId: string
  hasDraft: boolean
  nativeCartRecoveryPending?: true
  nativeCartRecoveryNeedsUser?: true
  recovery?: Omit<
    NonNullable<ConnectorWorkflowRecord['recovery']>,
    'signature' | 'signatures' | 'waitingSince' | 'remindedAt' | 'question' | 'transient'
  >
  pendingQuestion?: { text: string; askedAt: number }
}

export function connectorRecoverySummary(
  recovery: NonNullable<ConnectorWorkflowRecord['recovery']>
): Pick<ConnectorWorkflowSummary, 'recovery' | 'pendingQuestion'> {
  const { attempts, limit, nextAt, state, code, question } = recovery
  return {
    recovery: {
      attempts,
      nextAt,
      state,
      ...(limit !== undefined && { limit }),
      ...(code && { code })
    },
    ...(state === 'waiting-user' &&
      question?.text && { pendingQuestion: { text: question.text, askedAt: question.askedAt } })
  }
}

export function connectorWorkflowWaitsForCoordinator(
  workflow: Pick<ConnectorWorkflowSummary, 'steps' | 'recovery'> | undefined
): boolean {
  return Boolean(
    workflow?.recovery?.state === 'waiting-user' &&
    workflow.recovery.code === 'coordinator-answer-pending' &&
    !workflow.steps.some((step) => step.state === 'waiting-user')
  )
}

/** A worker reached an engine limit: only an updated app, then the owner's Retry, moves it on. */
export function connectorWorkflowNeedsAppCorrection(
  workflow: Pick<ConnectorWorkflowSummary, 'recovery'> | undefined
): boolean {
  return (
    workflow?.recovery?.state === 'blocked' &&
    workflow.recovery.code === PEGOLOTTI_APP_CORRECTION_CODE
  )
}

export function connectorWorkflowHasCartRestorationLock(
  workflow: Pick<ConnectorWorkflowSummary, 'steps' | 'roles'> | undefined
): boolean {
  return Boolean(
    workflow &&
    [...workflow.steps, ...workflow.roles.flatMap((role) => role.steps)].some(
      (step) => step.diagnosticCode === 'cart-restoration-unverified'
    )
  )
}

type CartRecoveryView = Pick<
  ConnectorWorkflowSummary,
  'steps' | 'roles' | 'recovery' | 'nativeCartRecoveryPending' | 'nativeCartRecoveryNeedsUser'
>

export function connectorWorkflowHasNativeCartRecovery(
  workflow: CartRecoveryView | undefined
): boolean {
  return Boolean(
    workflow?.nativeCartRecoveryPending &&
    !workflow.nativeCartRecoveryNeedsUser &&
    workflow.recovery?.state !== 'blocked' &&
    (workflow.recovery?.state !== 'waiting-user' ||
      workflow.recovery.code === 'cart-restoration-unverified') &&
    workflow.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified') &&
    ![...workflow.steps, ...workflow.roles.flatMap((role) => role.steps)].some(
      (step) =>
        step.state === 'waiting-user' && step.diagnosticCode !== 'cart-restoration-unverified'
    )
  )
}

/** The owner settles the cart lock only once native recovery can no longer restore the cart itself. */
export function connectorWorkflowAwaitsOwnerCartCheck(
  workflow: CartRecoveryView | undefined
): boolean {
  return (
    connectorWorkflowHasCartRestorationLock(workflow) &&
    !connectorWorkflowHasNativeCartRecovery(workflow)
  )
}

import type { Translate } from '@/i18n/use-translate'

export function connectorWorkflowCopy(t: Translate) {
  return {
    titles: {
      decouvrir: t('pegolotti.connectorWorkflow.phase.decouvrir', 'Discover the supplier'),
      construire: t('pegolotti.connectorWorkflow.phase.construire', 'Prepare readers and scripts'),
      'recette-fictive': t(
        'pegolotti.connectorWorkflow.phase.recette-fictive',
        'Test with fictional data'
      ),
      'recette-portail': t(
        'pegolotti.connectorWorkflow.phase.recette-portail',
        'Verify the connected portal'
      ),
      activer: t('pegolotti.connectorWorkflow.phase.activer', 'Activate the connector'),
      importer: t('pegolotti.connectorWorkflow.phase.importer', 'Import supplier data')
    },
    descriptions: {
      decouvrir: t(
        'pegolotti.connectorWorkflow.description.decouvrir',
        'Verify the connection and identify the functions available on this portal.'
      ),
      construire: t(
        'pegolotti.connectorWorkflow.description.construire',
        'Prepare deterministic readers and scripts from the observed supplier formats.'
      ),
      'recette-fictive': t(
        'pegolotti.connectorWorkflow.description.recette-fictive',
        'Check formats, pagination and quantities with fictional data, without accessing the supplier account.'
      ),
      'recette-portail': t(
        'pegolotti.connectorWorkflow.description.recette-portail',
        'Verify account reads. Test cart changes only with the controlled probe and confirmed restoration.'
      ),
      activer: t(
        'pegolotti.connectorWorkflow.description.activer',
        'Register the connector after its required checks succeed.'
      ),
      importer: t(
        'pegolotti.connectorWorkflow.description.importer',
        'Import the supported products, prices, orders and invoices into Pegolotti.'
      )
    },
    states: {
      locked: t('pegolotti.connectorWorkflow.state.locked', 'Prerequisites required'),
      ready: t('pegolotti.connectorWorkflow.state.ready', 'Ready'),
      running: t('pegolotti.connectorWorkflow.state.running', 'In progress'),
      verified: t('pegolotti.connectorWorkflow.state.verified', 'Verified'),
      'needs-fix': t('pegolotti.connectorWorkflow.state.needs-fix', 'Needs correction'),
      'waiting-user': t('pegolotti.connectorWorkflow.state.waiting-user', 'Your action is needed'),
      unsupported: t('pegolotti.connectorWorkflow.state.unsupported', 'Not supported')
    },
    proofs: {
      'native-observation': t(
        'pegolotti.connectorWorkflow.proof.native-observation',
        'Portal observation'
      ),
      'native-draft': t('pegolotti.connectorWorkflow.proof.native-draft', 'Saved reader or script'),
      'native-fixture': t(
        'pegolotti.connectorWorkflow.proof.native-fixture',
        'Fictional data test'
      ),
      'native-read': t('pegolotti.connectorWorkflow.proof.native-read', 'Connected account read'),
      'native-cart': t('pegolotti.connectorWorkflow.proof.native-cart', 'Controlled cart test'),
      'native-activation': t(
        'pegolotti.connectorWorkflow.proof.native-activation',
        'Connector activation'
      ),
      'native-import': t('pegolotti.connectorWorkflow.proof.native-import', 'Supplier import')
    },
    roles: {
      account: t('pegolotti.connectorWorkflow.role.account', 'Account and connection'),
      catalogue: t(
        'pegolotti.connectorWorkflow.role.catalogue',
        'Products, prices, promotions and quantities'
      ),
      offer: t('pegolotti.connectorWorkflow.role.offer', 'Supplier offers'),
      orders: t('pegolotti.connectorWorkflow.role.orders', 'Orders'),
      invoices: t('pegolotti.connectorWorkflow.role.invoices', 'Invoices'),
      cart: t('pegolotti.connectorWorkflow.role.cart', 'Cart reading'),
      cartChange: t('pegolotti.connectorWorkflow.role.cartChange', 'Controlled cart changes'),
      orderConditions: t(
        'pegolotti.connectorWorkflow.role.orderConditions',
        'Order minimums and conditions'
      )
    },
    implementations: {
      native: t('pegolotti.connectorWorkflow.implementation.native', 'Built-in reader'),
      program: t('pegolotti.connectorWorkflow.implementation.program', 'Deterministic script')
    },
    recovery: {
      scheduled: t(
        'pegolotti.connectorWorkflow.recovery.scheduled',
        'Automatic recovery scheduled'
      ),
      running: t('pegolotti.connectorWorkflow.recovery.running', 'Automatic recovery in progress'),
      'waiting-user': t(
        'pegolotti.connectorWorkflow.recovery.waiting-user',
        'Recovery is waiting for your action'
      ),
      blocked: t('pegolotti.connectorWorkflow.recovery.blocked', 'Automatic recovery is paused')
    }
  }
}

export function connectorWorkflowDiagnostic(
  code: string | undefined,
  t: Translate
): string | undefined {
  if (!code || code === 'initial-import-pending') {
    return undefined
  }
  const known: Record<string, string> = {
    'coordinator-answer-pending': t(
      'pegolotti.connectorWorkflow.diagnostic.coordinator-answer-pending',
      'The agent is waiting for its coordinator to continue the correction.'
    ),
    'agent-question-unanswered': t(
      'pegolotti.connectorWorkflow.diagnostic.agent-question-unanswered',
      'The agent asked a question that its coordinator has not answered. Open the conversation to follow up, or cancel the request.'
    ),
    'cart-restoration-unverified': t(
      'pegolotti.connectorWorkflow.diagnostic.cart-restoration-unverified',
      'The supplier cart may have changed during an interrupted test. Its restoration must be checked before any further cart test.'
    ),
    'ai-configuration-required': t(
      'pegolotti.connectorWorkflow.diagnostic.ai-configuration-required',
      'Complete the AI account configuration in Connections to resume.'
    ),
    'portal-user-action-required': t(
      'pegolotti.connectorWorkflow.diagnostic.portal-user-action-required',
      'Complete the supplier sign-in in the portal window to resume.'
    ),
    'app-correction-required': t(
      'pegolotti.connectorWorkflow.diagnostic.app-correction-required',
      'The agent reached a limit of Pegolotti itself. Automatic recovery has stopped and the saved work is kept. Retry once Pegolotti has been updated.'
    ),
    'recovery-engine-check-required': t(
      'pegolotti.connectorWorkflow.diagnostic.recovery-engine-check-required',
      'Automatic recovery has reached its limit for today. The saved work is kept and a new series of attempts will start on its own.'
    ),
    'temporary-unavailable': t(
      'pegolotti.connectorWorkflow.diagnostic.temporary-unavailable',
      'The supplier portal is temporarily unavailable. Pegolotti retries on its own for several hours without using recovery attempts.'
    ),
    'connector-validation-interrupted': t(
      'pegolotti.connectorWorkflow.diagnostic.connector-validation-interrupted',
      'The check was interrupted. Pegolotti runs it again on its own without using recovery attempts.'
    ),
    'ai-usage-limit': t(
      'pegolotti.connectorWorkflow.diagnostic.ai-usage-limit',
      'The AI usage limit has been reached. Recovery resumes on its own as soon as the quota or another account is available.'
    ),
    'worker-authority-unverified': t(
      'pegolotti.connectorWorkflow.diagnostic.worker-authority-unverified',
      'The current agent must be verified before an automatic recovery can be sent.'
    ),
    'portal-authority-unverified': t(
      'pegolotti.connectorWorkflow.diagnostic.portal-authority-unverified',
      'The portal session must be verified before recovery.'
    ),
    'recipe-failed': t(
      'pegolotti.connectorWorkflow.diagnostic.recipe-failed',
      'The fictional integration test did not succeed.'
    ),
    'program-test-failed': t(
      'pegolotti.connectorWorkflow.diagnostic.program-test-failed',
      'A script did not return the expected fictional result.'
    ),
    'portal-read-failed': t(
      'pegolotti.connectorWorkflow.diagnostic.portal-read-failed',
      'A connected portal read could not be verified.'
    ),
    'incompatible-response': t(
      'pegolotti.connectorWorkflow.diagnostic.incompatible-response',
      'A supplier response does not match the reader’s expected format.'
    ),
    'live-read-budget-exceeded': t(
      'pegolotti.connectorWorkflow.diagnostic.live-read-budget-exceeded',
      'The connected portal verification reached its time limit. Its full reads still need verification.'
    ),
    'fixture-mismatch': t(
      'pegolotti.connectorWorkflow.diagnostic.fixture-mismatch',
      'The test result differs from the expected fictional result.'
    ),
    'program-tests-required': t(
      'pegolotti.connectorWorkflow.diagnostic.program-tests-required',
      'Some scripts still need their fictional tests.'
    ),
    'live-cart-test-required': t(
      'pegolotti.connectorWorkflow.diagnostic.live-cart-test-required',
      'The controlled cart test and its restoration still need verification.'
    ),
    'live-cart-test-failed': t(
      'pegolotti.connectorWorkflow.diagnostic.live-cart-test-failed',
      'The controlled cart test did not succeed. Review its diagnostic and restoration result before retrying.'
    ),
    'quantity-constraints-unverified': t(
      'pegolotti.connectorWorkflow.diagnostic.quantity-constraints-unverified',
      'The cart test needs an orderable reference with a verified minimum quantity and quantity step.'
    ),
    'no-orderable-reference': t(
      'pegolotti.connectorWorkflow.diagnostic.no-orderable-reference',
      'The catalogue read did not provide an orderable reference for the cart test.'
    ),
    'no-eligible-reference': t(
      'pegolotti.connectorWorkflow.diagnostic.no-eligible-reference',
      'No catalogue reference supports a reversible change from the initial cart.'
    ),
    'catalogue-traversal-incomplete': t(
      'pegolotti.connectorWorkflow.diagnostic.catalogue-traversal-incomplete',
      'The catalogue read could not verify a reference for the cart test within its limits.'
    ),
    'account-changed': t(
      'pegolotti.connectorWorkflow.diagnostic.account-changed',
      'The supplier account changed between verified reads. Verify the intended account before continuing.'
    ),
    'request-changed': t(
      'pegolotti.connectorWorkflow.diagnostic.request-changed',
      'The connector request changed during the cart test.'
    ),
    'cart-capabilities-unavailable': t(
      'pegolotti.connectorWorkflow.diagnostic.cart-capabilities-unavailable',
      'Account, catalogue and cart reads are required for the reversible cart test.'
    ),
    'portal-context-missing': t(
      'pegolotti.connectorWorkflow.diagnostic.portal-context-missing',
      'The authenticated portal context is unavailable for the cart test.'
    ),
    'baseline-recovery-mismatch': t(
      'pegolotti.connectorWorkflow.diagnostic.baseline-recovery-mismatch',
      'The recovery reader does not confirm the initial cart before the test.'
    ),
    'tested-line-changed': t(
      'pegolotti.connectorWorkflow.diagnostic.tested-line-changed',
      'The tested cart line changed outside the controlled test.'
    ),
    'baseline-cart-changed': t(
      'pegolotti.connectorWorkflow.diagnostic.baseline-cart-changed',
      'The cart changed before the first test modification.'
    ),
    'cart-constraints-changed': t(
      'pegolotti.connectorWorkflow.diagnostic.cart-constraints-changed',
      'Quantity rules or other cart lines changed during the test.'
    ),
    'restoration-mismatch': t(
      'pegolotti.connectorWorkflow.diagnostic.restoration-mismatch',
      'The recovery reader does not confirm the initial cart.'
    ),
    'restored-candidate-mismatch': t(
      'pegolotti.connectorWorkflow.diagnostic.restored-candidate-mismatch',
      'The candidate reader does not confirm the cart restored by the recovery reader.'
    ),
    'login-required': t(
      'pegolotti.connectorWorkflow.diagnostic.login-required',
      'Complete the supplier connection to continue.'
    ),
    'documents-partial': t(
      'pegolotti.connectorWorkflow.diagnostic.documents-partial',
      'The import is finished, but some supplier documents could not be read. The supplier page explains what is missing.'
    ),
    'documents-recovery-scheduled': t(
      'pegolotti.connectorWorkflow.diagnostic.documents-recovery-scheduled',
      'Some supplier documents could not be read yet. Pegolotti retries on its own, or after the next supplier sign-in.'
    ),
    'replacement-stale': t(
      'pegolotti.connectorWorkflow.diagnostic.replacement-stale',
      'The active connector changed. Its replacement needs a new check.'
    )
  }
  return (
    known[code] ??
    t(
      'pegolotti.connectorWorkflow.diagnostic.unverified',
      'This check has not succeeded. The saved work needs review before continuing.'
    )
  )
}

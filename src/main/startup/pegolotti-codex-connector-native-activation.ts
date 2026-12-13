import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { EasyCmdActivationDiscovery } from '../pegolotti/connector-easycmd-activation'
import type { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { activatePegolottiEasyCmdConnector } from './pegolotti-connector-activation'
import { connectorWorkerWorkflowContext } from './pegolotti-codex-connector-workflow'

export async function invokeConnectorNativeActivation(
  scope: NonNullable<Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>>,
  origin: CodexStructuredDynamicToolOrigin,
  current: (ownMutation?: boolean) => boolean,
  ownsCall: () => boolean,
  discovery?: EasyCmdActivationDiscovery,
  lossReason?: () => string | null
) {
  const activated = await activatePegolottiEasyCmdConnector(
    scope.profileId,
    scope.request.taskId,
    scope.dispatchId,
    current,
    connectorWorkerWorkflowContext(scope, origin),
    discovery
  )
  return {
    activated,
    response: (activated ? ownsCall() : current())
      ? {
          success: activated,
          text: JSON.stringify({
            activation: activated ? 'activated' : 'unconfirmed',
            orderDraft: activated ? 'native-cart-restored' : 'unverified',
            next: activated ? 'suivi:true' : 'commande:true'
          })
        }
      : {
          success: false,
          text: JSON.stringify({
            code: 'connector_activation_unavailable',
            ...(lossReason && { reason: lossReason() })
          })
        }
  }
}

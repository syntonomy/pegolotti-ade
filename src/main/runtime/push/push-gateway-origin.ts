import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import product from '../../../../resources/pegolotti/product.json'

export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  const configured = env.PEGOLOTTI_PUSH_GATEWAY_URL ?? env.ORCA_PUSH_GATEWAY_URL
  if (configured !== undefined) {
    const origin = cleanCloudServiceOrigin(configured, !packaged)
    return !product.upstreamCloudServices && origin === 'https://push.onorca.dev' ? null : origin
  }
  return product.upstreamCloudServices ? 'https://push.onorca.dev' : null
}

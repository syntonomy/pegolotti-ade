import type { CodexAppServerConnection } from '../app-server/codex-app-server-connection-types'
import type { CodexBundledToolPolicy } from './codex-bundled-tool-policy'
import { CodexBundledMcpPolicyViolation } from './codex-bundled-mcp-policy'

export function guardBundledCodexRequests(
  policy: CodexBundledToolPolicy | null,
  cwd: string,
  rpc: Pick<CodexAppServerConnection, 'request' | 'notify'>
): Pick<CodexAppServerConnection, 'request' | 'notify'> {
  if (!policy) {
    return rpc
  }
  let pending = Promise.resolve()
  return {
    async request(method, params, options) {
      params = policy.requestParams(method, params) ?? params
      if (!policy.needsMcpCheck(method, params)) {
        options?.beforeSend?.()
        return rpc.request(method, params, options)
      }
      const dispatched = pending.then(async () => {
        await policy.assertMcpRequest(
          (name, body) => rpc.request(name, body, { timeoutMs: 3000 }),
          cwd,
          method,
          params
        )
        options?.beforeSend?.()
        return { response: rpc.request(method, params, options) }
      })
      pending = dispatched.then(
        () => undefined,
        () => undefined
      )
      return dispatched.then(({ response }) => response)
    },
    notify(method, params) {
      params = policy.requestParams(method, params) ?? params
      if (policy.needsMcpCheck(method, params)) {
        throw new CodexBundledMcpPolicyViolation()
      }
      rpc.notify(method, params)
    }
  }
}

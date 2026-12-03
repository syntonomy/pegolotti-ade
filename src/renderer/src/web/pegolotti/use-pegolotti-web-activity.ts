import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import {
  PegolottiMobileStatusSchema,
  PegolottiWebActivityEventSchema,
  type PegolottiWebActivity
} from '../../../../shared/pegolotti-mobile'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { WebRuntimeTransportSubscriptionHandle } from '../runtime/client/web-runtime-subscription-contract'
import { callPegolottiWeb } from './pegolotti-web-rpc'

type View = {
  client: WebRuntimeClient
  data?: PegolottiWebActivity | null
  offline: boolean
  live: boolean
}

const loading = { data: undefined, offline: false, live: false }

export function usePegolottiWebActivity(client: WebRuntimeClient, enabled: boolean) {
  const [view, setView] = useState<View>()

  useEffect(() => {
    if (!enabled) {
      return
    }
    let stop: (() => void) | undefined
    const followVisibility = () => {
      if (document.visibilityState !== 'visible') {
        stop?.()
        stop = undefined
        return
      }
      if (stop) {
        return
      }
      const controller = new AbortController()
      const { signal } = controller
      let subscription: WebRuntimeTransportSubscriptionHandle | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      let generation = 0
      stop = () => {
        controller.abort()
        clearTimeout(timer)
        subscription?.unsubscribe()
      }
      const update = (data: PegolottiWebActivity | null, live: boolean) => {
        if (!signal.aborted) {
          setView({ client, data, live, offline: false })
        }
      }
      const unavailable = (discard: boolean) => {
        if (!signal.aborted) {
          setView((last) => ({
            client,
            data: discard || last?.client !== client ? undefined : last.data,
            offline: true,
            live: false
          }))
        }
      }
      const status = async () =>
        PegolottiMobileStatusSchema.parse(
          await callPegolottiWeb(client, 'pegolotti.mobile.status', {}, signal)
        )
      const denied = (code: string) => code === 'unauthorized' || code === 'forbidden'

      async function readOlderDesktop() {
        await finishPegolottiAction(
          async () => {
            try {
              const snapshot = await status()
              update(snapshot.activity ?? null, false)
            } catch (error) {
              const revoked = error instanceof RuntimeRpcCallError && denied(error.code)
              unavailable(revoked)
              if (revoked) {
                controller.abort()
              }
            }
          },
          () => {
            if (!signal.aborted) {
              timer = setTimeout(() => void readOlderDesktop(), 4000)
            }
          }
        )
      }

      async function connect() {
        const openedGeneration = generation
        const isCurrent = () => !signal.aborted && openedGeneration === generation
        const snapshot = await status()
        if (!isCurrent()) {
          return
        }
        update(snapshot.activity ?? null, false)
        if (!snapshot.activityStreaming) {
          timer = setTimeout(() => void readOlderDesktop(), 4000)
          return
        }
        const handle = await client.subscribe(
          'pegolotti.web.activity.subscribe',
          {},
          {
            onResponse: (response) => {
              if (!isCurrent()) {
                return
              }
              if (!response.ok) {
                handleFailure(response.error.code)
                return
              }
              const event = PegolottiWebActivityEventSchema.safeParse(response.result).data
              if (event?.type === 'snapshot') {
                update(event.activity, true)
              } else if (event?.type === 'end') {
                unavailable(true)
                controller.abort()
              }
            },
            onError: (error) => {
              if (isCurrent()) {
                handleFailure(error.code)
              }
            },
            onClose: () => {
              if (isCurrent()) {
                scheduleReconnect()
              }
            }
          },
          { signal, timeoutMs: 15_000 }
        )
        if (isCurrent()) {
          subscription = handle
        } else {
          handle.unsubscribe()
        }
      }

      function handleFailure(code: string) {
        const revoked = denied(code)
        unavailable(revoked)
        if (revoked) {
          clearTimeout(timer)
          controller.abort()
        }
      }

      function scheduleReconnect() {
        unavailable(false)
        if (!signal.aborted && timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined
            generation += 1
            subscription?.unsubscribe()
            subscription = undefined
            void connectWhenAvailable()
          }, 4000)
        }
      }

      async function connectWhenAvailable() {
        try {
          await connect()
        } catch (error) {
          if (error instanceof RuntimeRpcCallError && denied(error.code)) {
            handleFailure(error.code)
          } else {
            scheduleReconnect()
          }
        }
      }
      void connectWhenAvailable()
    }
    document.addEventListener('visibilitychange', followVisibility)
    followVisibility()
    return () => {
      document.removeEventListener('visibilitychange', followVisibility)
      stop?.()
    }
  }, [client, enabled])

  return enabled && view?.client === client ? view : loading
}

import { isMacAppStoreBuild } from '../../mac-app-store'
import {
  MAC_APP_STORE_TERMINAL_UNAVAILABLE_MESSAGE,
  TERMINAL_UNAVAILABLE_ERROR_CODE
} from '../../remote-runtime/protocol/runtime-capability-degradation'

export const localInteractiveTerminalAvailable = !isMacAppStoreBuild

export function assertLocalInteractiveTerminalAvailable(): void {
  if (!localInteractiveTerminalAvailable) {
    throw Object.assign(new Error(MAC_APP_STORE_TERMINAL_UNAVAILABLE_MESSAGE), {
      code: TERMINAL_UNAVAILABLE_ERROR_CODE
    })
  }
}

import type {
  PegolottiBrowserExtensionMode,
  PegolottiBrowserExtensionStatus,
  PegolottiBrowserPairing
} from '../../shared/pegolotti-browser-extension'
import type {
  PegolottiWebDevice,
  PegolottiWebPairing,
  PegolottiWebPairingAvailability,
  PegolottiWebPairingTarget
} from '../../shared/pegolotti-web'

export type PegolottiBrowserConnectionsApi = {
  getWebPairingAvailability(): Promise<PegolottiWebPairingAvailability>
  createWebPairing(target?: PegolottiWebPairingTarget): Promise<PegolottiWebPairing>
  listWebDevices(): Promise<PegolottiWebDevice[]>
  revokeWebDevice(deviceId: string): Promise<boolean>
  browserExtension: {
    status(): Promise<PegolottiBrowserExtensionStatus>
    createPairing(): Promise<PegolottiBrowserPairing>
    setMode(mode: PegolottiBrowserExtensionMode): Promise<PegolottiBrowserExtensionStatus>
    revoke(): Promise<PegolottiBrowserExtensionStatus>
  }
}

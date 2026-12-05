import { defineFixture } from '@/component-fixtures/component-fixture'
import type { PegolottiBrowserExtensionStatus } from '../../../../shared/pegolotti-browser-extension'
import { PegolottiBrowserExtensionCard } from './PegolottiBrowserExtensionCard'

const profile = { activeOrcaProfileId: 'fixture-browser-extension' }
const offline: PegolottiBrowserExtensionStatus = {
  mode: 'extension',
  available: true,
  connected: false,
  device: null
}
const connected: PegolottiBrowserExtensionStatus = {
  ...offline,
  connected: true,
  device: { id: 'fixture-chrome', name: 'Chrome du restaurant', pairedAt: 1796468400000 }
}

function renderConnection(status: PegolottiBrowserExtensionStatus) {
  return (
    <PegolottiBrowserExtensionCard
      api={{
        status: async () => status,
        createPairing: async () => ({ code: 'fixture-pairing', expiresAt: Date.now() + 300000 }),
        setMode: async (mode) => ({ ...status, mode }),
        revoke: async () => offline
      }}
    />
  )
}

export const chromeConnected = defineFixture({
  width: 520,
  store: profile,
  render: () => renderConnection(connected)
})

export const pairingNarrow = defineFixture({
  width: 360,
  store: profile,
  render: () => renderConnection(offline),
  interact: (frame) =>
    frame.querySelector<HTMLButtonElement>('button:not([role="combobox"])')?.click()
})

export const pegolottiBrowser = defineFixture({
  width: 520,
  store: profile,
  render: () => renderConnection({ ...offline, mode: 'pegolotti' })
})

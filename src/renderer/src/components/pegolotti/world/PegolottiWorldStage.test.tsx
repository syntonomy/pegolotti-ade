// @vitest-environment happy-dom
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PegolottiWorldStage } from './PegolottiWorldStage'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import { installFrenchPegolottiUi } from '../pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const factures = {
  id: 'factures',
  profileId: 'restaurant',
  botId: 'agent-factures',
  hostId: 'local',
  name: 'Agent Factures',
  color: '#384e91',
  state: 'busy'
} satisfies PegolottiWorldActor

vi.mock('./scene/pegolotti-world', () => ({
  createPegolottiWorld: async () => ({
    setActors() {},
    setSuppliers() {},
    setBrowserFrame() {},
    inspectBrowser() {},
    dispose() {}
  })
}))

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly observed: IntersectionObserverCallback) {}
      observe() {
        this.observed([{ isIntersecting: true } as IntersectionObserverEntry], this as never)
      }
      disconnect() {}
    }
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('shows the live portal while the agent travels and restores it after close-up', async () => {
  const browserFrame = document.createElement('canvas')
  render(
    <PegolottiWorldStage
      actors={[factures]}
      suppliers={[]}
      selectedId={factures.id}
      browserFrame={browserFrame}
      portalSupplierName="Bullay’s"
      openPage={null}
      openActor={vi.fn()}
    />
  )

  const enlarge = await screen.findByRole('button', { name: 'Agrandir l’écran' })
  const preview = () => screen.queryByRole('img', { name: 'Aperçu du navigateur en direct' })
  expect(preview()?.contains(browserFrame)).toBe(true)
  fireEvent.click(enlarge)
  expect(preview()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Revenir à la scène' }))
  expect(preview()?.contains(browserFrame)).toBe(true)
})

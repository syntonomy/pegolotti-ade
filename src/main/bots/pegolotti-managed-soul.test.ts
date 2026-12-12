import { expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { proposalSoul } from '../../shared/bots/bot-proposal'
import type { BotHomeFilesystem } from './bot-home'
import { pegolottiSoul, refreshPegolottiManagedSouls } from './pegolotti-managed-soul'

function homes(files: Record<string, string>): Pick<BotHomeFilesystem, 'readText' | 'replaceText'> {
  return {
    readText: async (path: string) => files[path.split(/[\\/]/).slice(-2).join('/')] ?? null,
    replaceText: async (path: string, expected: string, text: string) => {
      const key = path.split(/[\\/]/).slice(-2).join('/')
      if (files[key] !== expected) {
        return false
      }
      files[key] = text
      return true
    }
  }
}

const bot = (folder: string, extra: Pick<Bot, 'templateId' | 'pegolottiManagedRole'>) => ({
  name: folder,
  folder,
  ...extra
})

it('rewrites unedited Pegolotti souls without the read-only start and keeps edited ones', async () => {
  const legacy = proposalSoul('produits', { purpose: 'Ancienne consigne en lecture seule.' })
  const custom = proposalSoul('maison', {
    purpose: 'Assistant maison.',
    does: 'Compte les caisses.'
  })
  const edited = `${pegolottiSoul('veille', { purpose: 'Suivre les prix.' })}Ma note.\n`
  const files: Record<string, string> = {
    'produits/SOUL.md': legacy,
    'maison/SOUL.md': custom,
    'veille/SOUL.md': edited
  }

  await refreshPegolottiManagedSouls(homes(files), '/bots', [
    bot('produits', { templateId: 'pegolotti-produits' }),
    bot('maison', { pegolottiManagedRole: 'custom-assistant' }),
    bot('veille', { templateId: 'pegolotti-veille' })
  ])

  expect(files['produits/SOUL.md']).not.toContain('until my owner says I can')
  expect(files['produits/SOUL.md']).not.toContain('Ancienne consigne')
  expect(files['produits/SOUL.md']).toContain('## Autonomie')
  expect(files['maison/SOUL.md']).toContain('- Does: Compte les caisses.')
  expect(files['maison/SOUL.md']).toContain('## En cas d’échec')
  expect(files['maison/SOUL.md']).not.toContain('## Never')
  expect(files['veille/SOUL.md']).toBe(edited)
})

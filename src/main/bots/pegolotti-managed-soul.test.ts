import { expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { proposalSeed, proposalSoul, templateProposal } from '../../shared/bots/bot-proposal'
import { BOT_TEMPLATES_PEGOLOTTI } from '../../shared/bots/bot-template-catalog/pegolotti'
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

const produitsSeed = () => {
  const template = BOT_TEMPLATES_PEGOLOTTI.find(({ id }) => id === 'pegolotti-produits')
  if (!template) {
    throw new Error('Modèle Produits absent.')
  }
  return proposalSeed(templateProposal(template))
}

const bot = (folder: string, extra: Pick<Bot, 'templateId' | 'pegolottiManagedRole'>) => ({
  name: folder,
  folder,
  ...extra
})

it('rewrites unedited Pegolotti souls, swaps only the limits of edited legacy ones and keeps edited marked ones', async () => {
  const legacy = proposalSoul('produits', produitsSeed())
  const ownerEdited = proposalSoul('produits2', produitsSeed()).replace(
    '\n## Never\n',
    '\n- Ne jamais proposer le fournisseur X.\n\n## Never\n'
  )
  const custom = proposalSoul('maison', {
    purpose: 'Assistant maison.',
    does: 'Compte les caisses.'
  })
  const edited = `${pegolottiSoul('veille', { purpose: 'Suivre les prix.' })}Ma note.\n`
  const files: Record<string, string> = {
    'produits/SOUL.md': legacy,
    'produits2/SOUL.md': ownerEdited,
    'maison/SOUL.md': custom,
    'veille/SOUL.md': edited
  }

  await refreshPegolottiManagedSouls(homes(files), '/bots', [
    bot('produits', { templateId: 'pegolotti-produits' }),
    bot('produits2', { templateId: 'pegolotti-produits' }),
    bot('maison', { pegolottiManagedRole: 'custom-assistant' }),
    bot('veille', { templateId: 'pegolotti-veille' })
  ])

  expect(files['produits/SOUL.md']).not.toContain('until my owner says I can')
  expect(files['produits/SOUL.md']).toMatch(/\n<!-- pegolotti-soul [0-9a-f]{16} -->\n$/)
  expect(files['produits2/SOUL.md']).toContain('- Ne jamais proposer le fournisseur X.')
  expect(files['produits2/SOUL.md']).toContain('## Autonomie')
  expect(files['produits2/SOUL.md']).not.toContain('## Never')
  expect(files['maison/SOUL.md']).toContain('- Does: Compte les caisses.')
  expect(files['maison/SOUL.md']).toContain('## En cas d’échec')
  expect(files['maison/SOUL.md']).not.toContain('## Never')
  expect(files['veille/SOUL.md']).toBe(edited)
})

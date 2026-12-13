import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { skillsFolderFor } from '../../shared/bots/bot-package'
import { botHomeFolder } from './bot-home'
import type { BotPackageApplyDeps } from './bot-package-apply'
import { BOT_TEMPLATE_SKILL_TEXT } from './bot-template-skill-text'

const previousSkillHashes = {
  'pegolotti-rapprocher-produits': [
    '7ba62c7009ba942fb26a6009c557738d1a8177aaae191c6003f85b7b0ea9e538',
    '79543aa3438dea7f104ff6de9aac20efdef79466e996a0a22c8e2bbde6466d60',
    'b68428f86c535dcc23dfbe022ec6fcfcbb7382ed0601e9686adcfce9801249e3',
    '561f264b382da1b995985ae1b6f3ff8e7915bcc3e39a58acdb86090e3ae4ddf7',
    'd8fd096c8bad53bb5ec4aad6d50f0cd796e00aac564b48df8d80d8932cd263aa',
    '8eb99e8d7e0daefc174795e054fbbe33f159f4a253a4c99d32de4b294454f951',
    '2110eea4beef74fc2407e7e6a0046c2ac8defadcd7d790cc267c7c8b8c41240f',
    '0f7fb9c7889692995825b3750bfcc80eb478efea721ccc6d931859d008c136c2',
    '6eed8411c79a7e16f5828059c23bddcdb9b140f201ed56310da8a2f8dace187a',
    '50854d1411459c33f8df4da23089471e80df1d246c1ac43663219ce742eb4948',
    '3ee6eabb1cd9358c918931cada3cf8db52723f0e64825dffaa04edfaa58b5806'
  ],
  'pegolotti-consulter-factures': [
    '3ba343d78ff5d722526b39753efd41a026483afa87825b7508d8d9ea5737df65'
  ],
  'pegolotti-consulter-recettes': [
    'df4b309556011e25906869a3a2091ba2c1ecb23598cd7fb7065ea9535e1e1d52',
    '167fffe0d19fb6e9e9fd15cc61b79ddb656e43717b7896e36d471d4a2fdd9d6f'
  ],
  'pegolotti-importer-uber-eats': [
    '046077def8b9827460101165f1e2ca0cf801cbe842f8c9c50d9a9efb036a0f57',
    '8f3be42de4e9f5d78f6cb93aa553ef79e5133d38aa75f0d76f7d67ab875e136e',
    '7d802a259a003c970452f2cbe14886a7290940d3aead09a19972762bc456ab65'
  ],
  'pegolotti-importer-deliveroo': [
    '183e6cb25e456d3323f34b00f7268eb3025bd20a5ffcf7e5278794f42819c7b8',
    '4c0ade16dfe5a27cdc5264d93d0c4b81dd26be4e8f65b492896ed65dae39eefe',
    'a01604bd41255c9e8f9e71128c8554ef2026d14e75887a28fac939f64b0673a7'
  ],
  'pegolotti-preparer-achats': [
    '10249083bd3f373d6bb374695d807a4ec037a44ab0c56780a0df281fc39a2c76',
    '450c4f73ffacfdd15c368777c0e42421e7abe1f917b9b75238dc0e98dbb18537'
  ],
  'pegolotti-preparer-conditions': [
    '2723b8ff296cf7de9fb417065c7455c20fca6f064db2214a41dacb1293fccc3b'
  ],
  'pegolotti-suivre-fournisseurs': [
    '7d6fc24ccca2ac26cd74157c122bde3156759b2edf6f6d774203351558adfe1c',
    'f1e19b72fefb19fc898b2f4cb7dd839aef0ef0be55f6f1e5ccb1fa71156f319c'
  ],
  'pegolotti-rechercher-fournisseurs': [
    '58c4b959b4e6dcc39caf9705814dc325f976566bae3ded4209132f6052131303'
  ],
  'pegolotti-suivre-prix': ['6767bc1870f1c6b685943a12e42d78ccd7ed21b08f477c0ee2887ad51e67ab7d']
}

export async function refreshPegolottiManagedSkill(
  deps: BotPackageApplyDeps,
  bot: Bot,
  skill: keyof typeof previousSkillHashes
): Promise<void> {
  const path = join(
    botHomeFolder(bot, deps.botsRoot()),
    skillsFolderFor(bot.agent),
    skill,
    'SKILL.md'
  )
  const current = await deps.filesystem.readText(path)
  if (
    current &&
    previousSkillHashes[skill].includes(
      createHash('sha256').update(current.replace(/\r\n/g, '\n')).digest('hex')
    )
  ) {
    await deps.filesystem.replaceText(path, current, BOT_TEMPLATE_SKILL_TEXT[skill])
  }
}

export async function ensurePegolottiRestaurantMenuSkills(
  deps: BotPackageApplyDeps,
  bot: Bot
): Promise<void> {
  await refreshPegolottiManagedSkill(deps, bot, 'pegolotti-consulter-recettes')
  const root = join(botHomeFolder(bot, deps.botsRoot()), skillsFolderFor(bot.agent))
  for (const skill of ['pegolotti-importer-uber-eats', 'pegolotti-importer-deliveroo'] as const) {
    const directory = join(root, skill)
    await deps.filesystem.makeDirectory(directory)
    await deps.filesystem.writeText(join(directory, 'SKILL.md'), BOT_TEMPLATE_SKILL_TEXT[skill], {
      exclusive: true
    })
    await refreshPegolottiManagedSkill(deps, bot, skill)
  }
}

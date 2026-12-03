import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiCreateRecipe } from '../../shared/pegolotti-recipe-archive'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerPegolottiRecipeTools } from '../bots/pegolotti-recipe-tools'
import {
  PEGOLOTTI_CREATE_RECIPE_TOOL,
  PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
  PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL
} from '../../shared/pegolotti-recipe-chat'
import { PegolottiService } from './index'
import {
  confirmRecipeBasketDraft,
  previewRecipeBasketDraft,
  recipeDraftSource
} from './recipe-basket-draft'
import { readRecipeProfileDetail, readRecipeProfilePage } from './recipe-profile-archive'

it('creates and revises a local recipe without an archive and adds its confirmed need to the native draft', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-local-recipe-'))
  const service = new PegolottiService(directory, [])
  Object.defineProperty(service.basketDraft, 'readArchive', {
    value() {
      throw new Error('Les recettes locales ne doivent ouvrir aucune archive.')
    }
  })
  const profileId = 'local-recipe-test'
  const profile = { service, matchesProfile: () => true, assertAccess: () => {} }
  const input: PegolottiCreateRecipe = {
    profileId,
    commandId: 'b17fa38f-4010-41b8-b925-1536bc680a5a',
    name: 'Galettes de sarrasin',
    portions: 4,
    ingredients: [{ name: 'Farine de sarrasin', quantity: null, unit: 'unknown' }],
    instructions: ['Mélanger les ingrédients.']
  }
  try {
    const edits = service.basketDraft.recipeEdits
    const created = await edits.create(input, profile.assertAccess)
    expect((await edits.create(input, profile.assertAccess)).target).toEqual(created.target)
    await expect(edits.create({ ...input, portions: 8 }, profile.assertAccess)).rejects.toThrow(
      'correspond déjà à une autre fiche'
    )
    expect(await readRecipeProfilePage(profile, { limit: 12 })).toMatchObject({
      total: 1,
      items: [
        {
          origin: 'local',
          name: 'Galettes de sarrasin',
          status: 'draft',
          declaredPortions: 4,
          target: created.target
        }
      ]
    })
    const target = created.target
    const ingredientId = created.ingredients[0].id
    const product = await service.restaurantStore.createProduct({
      name: 'Farine de sarrasin',
      unit: 'kg'
    })
    await readRecipeProfileDetail(profile, target, async (_recipe, binding, access, original) => {
      const { assertCurrent } = access
      const edit = { profileId, target }
      await expect(
        edits.save(
          binding,
          original,
          { ...edit, kind: 'confirm', expectedRevision: 0 },
          assertCurrent
        )
      ).rejects.toThrow('ne permettent pas sa confirmation')
      await edits.save(
        binding,
        original,
        {
          ...edit,
          kind: 'ingredient',
          ingredientId,
          quantity: 200,
          unit: 'g',
          expectedRevision: 0
        },
        assertCurrent
      )
      const confirmed = await edits.save(
        binding,
        original,
        { ...edit, kind: 'confirm', expectedRevision: 1 },
        assertCurrent
      )
      await service.basketDraft.recipeNeedBindings.bind(
        binding,
        confirmed,
        { ...edit, ingredientId, productId: product.id, expectedLinkProof: null },
        service.restaurantStore,
        assertCurrent
      )
    })
    const result = await readRecipeProfileDetail(
      profile,
      target,
      async (recipe, binding, access) => {
        expect(recipe).toMatchObject({
          origin: 'local',
          recipeStatus: 'confirmed',
          editRevision: 2
        })
        const source = recipeDraftSource(profileId, recipe, binding, access)
        const request = { profileId, target, portions: 12 }
        const preview = await previewRecipeBasketDraft(source, request)
        if (preview.status !== 'preview') {
          throw new Error('Les besoins de la fiche locale doivent pouvoir être préparés.')
        }
        return confirmRecipeBasketDraft(source, {
          ...request,
          expectedDraftRevision: preview.draftRevision,
          previewDigest: preview.previewDigest,
          roundingAccepted: false
        })
      }
    )
    expect(result).toMatchObject({ added: 1 })
    expect(await service.basketDraft.read()).toEqual({
      needs: [{ productId: product.id, quantity: 0.6, maximumQuantity: 0.6 }],
      terms: []
    })
  } finally {
    service.stop()
    await rm(directory, { recursive: true, force: true })
  }
})

it('prepares an import in the Recettes chat while keeping unknowns and creates only after confirmation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-imported-recipe-'))
  const service = new PegolottiService(directory, [])
  const server = new McpServer({ name: 'recettes', version: '1' })
  const client = new Client({ name: 'recettes', version: '1' })
  const profileId = 'import-profile'
  try {
    const edits = service.basketDraft.recipeEdits
    const input = {
      profileId,
      name: 'Fiche des galettes.pdf',
      format: 'pdf',
      pages: 2,
      contentBase64: Buffer.from('%PDF-1.7\n%%EOF\n').toString('base64')
    } as const
    const source = await edits.stageImport(input, () => {})
    expect(await edits.stageImport(input, () => {})).toEqual(source)
    const draft = {
      name: 'Galettes',
      portions: null,
      ingredients: [{ name: 'Farine', quantity: null, unit: 'unknown' }],
      instructions: []
    } as const
    registerPegolottiRecipeTools(server, () => service, profileId)
    const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
    await server.connect(serverLink)
    await client.connect(clientLink)
    const request = {
      name: PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
      arguments: { draft, importId: source.importId }
    }
    expect((await client.callTool(request)).structuredContent).toMatchObject({
      pegolottiSupplierResult: { kind: 'recipe-import', profileId, ...source, draft }
    })
    expect(
      (
        await client.callTool({
          ...request,
          arguments: { ...request.arguments, importId: '0'.repeat(64) }
        })
      ).structuredContent
    ).toBeUndefined()
    expect(await edits.localRecipes()).toEqual([])
    const command: PegolottiCreateRecipe = {
      ...draft,
      ingredients: [...draft.ingredients],
      instructions: [],
      profileId,
      commandId: 'c9f01c02-5b5e-45ee-ab4f-4f5dbaf98f72',
      importId: source.importId
    }
    const { profileId: _profileId, ...arguments_ } = command
    const { pegolottiSupplierResult: selection } = ((
      await client.callTool({
        name: PEGOLOTTI_CREATE_RECIPE_TOOL,
        arguments: arguments_
      })
    ).structuredContent ?? {}) as { pegolottiSupplierResult?: unknown }
    expect(selection).toMatchObject({
      kind: 'recipe-detail',
      profileId,
      target: { recipeId: command.commandId },
      name: 'Galettes',
      editRevision: 0
    })
    const [created] = await edits.localRecipes()
    expect(created).toMatchObject({
      declaredPortions: null,
      recipeStatus: 'draft',
      ingredients: [{ quantity: null, unit: 'unknown' }],
      sources: [
        {
          id: source.importId,
          name: 'Fiche des galettes.pdf',
          hasAttachmentReference: true,
          localImport: { format: 'pdf', pages: 2 }
        }
      ]
    })
    expect((await edits.create(command, () => {})).target).toEqual(created.target)
    const change = {
      name: PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL,
      arguments: { target: created.target, expectedRevision: 0, portions: 4 }
    }
    expect((await client.callTool(change)).structuredContent).toMatchObject({
      pegolottiSupplierResult: { editRevision: 1 }
    })
    expect(
      await client.callTool({ ...change, arguments: { ...change.arguments, portions: 8 } })
    ).toHaveProperty('isError', true)
    expect((await edits.local(created.target))?.recipe.declaredPortions).toBe(4)
  } finally {
    await client.close()
    await server.close()
    service.stop()
    await rm(directory, { recursive: true, force: true })
  }
})

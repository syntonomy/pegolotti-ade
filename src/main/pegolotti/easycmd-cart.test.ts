import { expect, it } from 'vitest'
import {
  createEasyCmdCartFixture,
  easyCmdCartFixtureForm,
  easyCmdCartFixtureOrigin
} from './easycmd-cart.test-fixture'
import { readEasyCmdDraftForm } from './easycmd-cart-reader'

it('creates, changes and cancels only its own emptied draft before reopening a new empty cart', async () => {
  const fixture = createEasyCmdCartFixture()
  fixture.state.drafts.set('88', new Map([['202', 3]]))
  const forgotten: string[] = []
  const supplier = fixture.adapter(async (_account, id) => {
    forgotten.push(id)
  })
  const account = await supplier.verifyAccount!()
  expect((await supplier.cart!.read(account)).lines).toEqual([])
  expect(fixture.state.drafts.get('88')?.get('202')).toBe(3)
  const added = await supplier.cart!.change(
    account,
    { kind: 'add', productId: '101', quantity: 1 },
    fixture.product()
  )
  expect(added).toMatchObject({
    totalCents: 1272,
    totalTaxBasis: 'HT',
    lines: [{ id: '101', quantity: 1, amountCents: 1272 }]
  })
  expect(fixture.state.selected).toBe('41')
  const modified = await supplier.cart!.change(account, {
    kind: 'set-quantity',
    lineId: '101',
    quantity: 2
  })
  expect(modified.lines).toMatchObject([{ quantity: 2, amountCents: 2544 }])
  await supplier.openCheckout!(account, () => {})
  expect(fixture.state.opened).toBe('https://supplier.example/Home/PasserCommande?idCommande=41')
  await expect(supplier.openOrderPortal!(account, () => {})).resolves.toEqual({ status: 'opened' })
  expect(fixture.state.opened).toBe('https://supplier.example/Home/PasserCommande?idCommande=41')
  const emptied = await supplier.cart!.change(account, { kind: 'remove', lineId: '101' })
  expect(emptied.lines).toEqual([])
  expect(fixture.state.selected).toBeNull()
  expect([...fixture.state.drafts]).toEqual([['88', new Map([['202', 3]])]])
  expect(forgotten).toEqual(['CM000041'])
  expect(fixture.state.sent).toEqual([
    { path: '/Home/addArticleToCommande', fields: ['listArticleToAdd', 'idCommande', 'idClient'] },
    { path: '/Home/ChangeArticleQuantite', fields: ['idArticle', 'idCommande', 'nb'] },
    { path: '/Home/ChangeArticleQuantite', fields: ['idArticle', 'idCommande', 'nb'] },
    {
      path: '/Home/SupprimerCommande',
      fields: ['__RequestVerificationToken', '_idCommandeToken', 'idCommande']
    }
  ])
})

it('keeps the authoritative weighted pack total without treating its weight as a quantity step', async () => {
  const fixture = createEasyCmdCartFixture()
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  const cart = await supplier.cart!.change(
    account,
    { kind: 'add', productId: '202', quantity: 1 },
    fixture.product(true)
  )
  expect(cart).toMatchObject({
    totalCents: 1632,
    lines: [{ productId: '202', quantity: 1, amountCents: 1632 }]
  })
  expect(cart.lines[0]?.quantityStep).toBeUndefined()
})

it('resumes its durable selection after recreation and preserves an existing empty baseline draft', async () => {
  const fixture = createEasyCmdCartFixture('52', 0)
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  await supplier.cart!.read(account)
  await supplier.cart!.change(
    account,
    { kind: 'add', productId: '101', quantity: 1 },
    fixture.product()
  )
  const recovered = fixture.adapter(undefined, '52')
  const emptied = await recovered.cart!.change(account, { kind: 'remove', lineId: '101' })
  expect(emptied.lines).toEqual([])
  expect(fixture.state.selected).toBe('52')
  expect([...fixture.state.drafts.keys()]).toEqual(['52'])
  const resumed = fixture.adapter()
  expect((await resumed.cart!.read(account)).lines).toEqual([])
  expect((await resumed.cart!.readWithContext!(account)).contextKey.slice(2)).toEqual([
    '52',
    '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945'
  ])
})

it('does not repeat a creation whose accepted response was lost, including after recreation', async () => {
  const fixture = createEasyCmdCartFixture()
  fixture.state.loseCreationReply = true
  const first = fixture.adapter()
  const account = await first.verifyAccount!()
  await expect(
    first.cart!.change(account, { kind: 'add', productId: '101', quantity: 1 }, fixture.product())
  ).rejects.toThrow('Réponse perdue')
  const restarted = fixture.adapter()
  await expect(
    restarted.cart!.change(
      account,
      { kind: 'add', productId: '101', quantity: 1 },
      fixture.product()
    )
  ).rejects.toThrow('Création incertaine')
  expect([...fixture.state.drafts]).toEqual([['41', new Map([['101', 1]])]])
  await expect(restarted.openOrderPortal!(account, () => {})).resolves.toEqual({ status: 'opened' })
  expect(fixture.state.opened).toBe('https://supplier.example/Home/CommandesEnAttente')
})

it('confirms an uncertain quantity response by rereading the existing draft', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  fixture.state.loseQuantityReply = true
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  expect(
    (await supplier.cart!.change(account, { kind: 'set-quantity', lineId: '101', quantity: 3 }))
      .lines
  ).toMatchObject([{ quantity: 3, amountCents: 3816 }])
})

it('cancels its durable nonempty draft after a restart without touching another pending order', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  fixture.state.drafts.set('88', new Map([['202', 3]]))
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  expect((await supplier.cart!.change(account, { kind: 'remove', lineId: '101' })).lines).toEqual(
    []
  )
  expect(fixture.state.selected).toBeNull()
  expect([...fixture.state.drafts]).toEqual([['88', new Map([['202', 3]])]])
})

it('does not create a remote draft when the durable uncertainty marker cannot be published', async () => {
  const fixture = createEasyCmdCartFixture()
  fixture.state.refuseMarker = true
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  await expect(
    supplier.cart!.change(
      account,
      { kind: 'add', productId: '101', quantity: 1 },
      fixture.product()
    )
  ).rejects.toThrow('Publication refusée')
  expect([...fixture.state.drafts]).toEqual([])
})

it('rechecks write authority after publishing the creation marker and releases it when nothing was sent', async () => {
  const fixture = createEasyCmdCartFixture()
  let allowed = true
  fixture.state.onMarker = () => {
    allowed = false
  }
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  await expect(
    supplier.cart!.change(
      account,
      { kind: 'add', productId: '101', quantity: 1 },
      fixture.product(),
      undefined,
      () => {
        if (!allowed) {
          throw new Error('Autorité révoquée')
        }
      }
    )
  ).rejects.toThrow('Autorité révoquée')
  expect([...fixture.state.drafts]).toEqual([])
  expect(fixture.state.uncertain).toBe(false)
})

it('does not cancel its emptied draft after write authority is revoked', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  await expect(
    supplier.cart!.change(account, { kind: 'remove', lineId: '101' }, undefined, undefined, () => {
      if (fixture.state.drafts.get('52')?.get('101') === 0) {
        throw new Error('Autorité révoquée')
      }
    })
  ).rejects.toThrow('Autorité révoquée')
  expect([...fixture.state.drafts]).toEqual([['52', new Map([['101', 0]])]])
  expect(fixture.state.selected).toBe('52')
})

it('rechecks authority before forgetting the positively cancelled order', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  const forgotten: string[] = []
  const supplier = fixture.adapter(async (_account, id) => {
    forgotten.push(id)
  })
  const account = await supplier.verifyAccount!()
  await expect(
    supplier.cart!.change(account, { kind: 'remove', lineId: '101' }, undefined, undefined, () => {
      if (!fixture.state.drafts.has('52')) {
        throw new Error('Autorité révoquée')
      }
    })
  ).rejects.toThrow('Autorité révoquée')
  expect(forgotten).toEqual([])
  expect(fixture.state.selected).toBe('52')
})

it('does not report successful cancellation when local order removal fails', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  const supplier = fixture.adapter(async () => {
    throw new Error('Historique indisponible')
  })
  const account = await supplier.verifyAccount!()
  await expect(supplier.cart!.change(account, { kind: 'remove', lineId: '101' })).rejects.toThrow(
    'Historique indisponible'
  )
  expect(fixture.state.selected).toBe('52')
})

it('refuses a changed catalogue price and a changed account without writing a draft', async () => {
  const fixture = createEasyCmdCartFixture()
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  fixture.state.price = 13
  await expect(
    supplier.cart!.change(
      account,
      { kind: 'add', productId: '101', quantity: 1 },
      fixture.product()
    )
  ).rejects.toThrow('a changé')
  fixture.state.client = '99'
  await expect(supplier.cart!.read(account)).rejects.toThrow('compte Easy CMD a changé')
  expect([...fixture.state.drafts]).toEqual([])
})

it('retires a positively identified validated selection without rewriting it or creating another draft', async () => {
  const fixture = createEasyCmdCartFixture('52', 1)
  fixture.state.closed.add('52')
  const supplier = fixture.adapter()
  const account = await supplier.verifyAccount!()
  expect((await supplier.cart!.read(account)).lines).toEqual([])
  expect(fixture.state.selected).toBeNull()
  expect([...fixture.state.drafts]).toEqual([['52', new Map([['101', 1]])]])
  expect(fixture.state.sent).toEqual([])
})

it('rejects a foreign draft identity and a form with no separate final action', () => {
  const html = easyCmdCartFixtureForm('52', new Map([['101', 1]]))
  expect(() =>
    readEasyCmdDraftForm(
      html,
      new URL('/Home/PasserCommande?idCommande=53', easyCmdCartFixtureOrigin),
      'connector-fixture'
    )
  ).toThrow('n’a pas été reconnu')
  expect(() =>
    readEasyCmdDraftForm(
      html.replace('name="validerCmdBtn"', 'name="other"'),
      new URL('/Home/PasserCommande?idCommande=52', easyCmdCartFixtureOrigin),
      'connector-fixture'
    )
  ).toThrow('n’a pas été reconnu')
})

it('refuses a partly recognized cart instead of dropping an article whose quantity control changed', () => {
  const html = easyCmdCartFixtureForm(
    '52',
    new Map([
      ['101', 1],
      ['202', 1]
    ])
  ).replace('class="inputQuantity"', 'class="unrecognized"')
  expect(() =>
    readEasyCmdDraftForm(
      html,
      new URL('/Home/PasserCommande?idCommande=52', easyCmdCartFixtureOrigin),
      'connector-fixture'
    )
  ).toThrow('n’a pas été reconnu')
})

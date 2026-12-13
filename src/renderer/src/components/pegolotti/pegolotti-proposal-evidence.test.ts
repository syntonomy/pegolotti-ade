import { expect, it } from 'vitest'
import { parsePegolottiProposalEvidence } from './pegolotti-proposal-evidence'

it('drops internal identifiers and null fields from stored agent evidence', () => {
  const evidence = [
    'Alternative · Halal Food Service · BIG BENS Frites 9/9 10 KG',
    'Référence pa23 · Format Sac de 2,5 kg x 4 · Quantité par colis à vérifier · Relevé 2026-12-11T08:49:25.461Z',
    'Preuves pa23/1993:0 BIG BENS Frites 9/9 : marque Lambweston comme pa24/1994:0 BIG BENS 6/6 acheté.',
    'Achat source order-1 · Ligne 4 · Empreinte abc',
    'À vérifier Valider le changement de coupe 9/9.',
    'Conversion à vérifier Nom 10 kg et 4 sacs publiés à des niveaux différents ; unit/priceBasis null. quantityPerPack null. 9/9 reste une désignation de coupe.'
  ].join('\n')

  expect(parsePegolottiProposalEvidence(evidence)).toEqual({
    proofs: 'BIG BENS Frites 9/9 : marque Lambweston comme BIG BENS 6/6 acheté.',
    toVerify: 'Valider le changement de coupe 9/9.',
    conversion:
      'Nom 10 kg et 4 sacs publiés à des niveaux différents ; 9/9 reste une désignation de coupe.'
  })
})

it('drops bare supplier references from evidence clauses', () => {
  expect(
    parsePegolottiProposalEvidence(
      'Conversion à vérifier pa33 : 2,5 kg x 4 décrits ; pa15 conserve 10 kg par sac.'
    ).conversion
  ).toBe('2,5 kg x 4 décrits ; conserve 10 kg par sac.')
})

it('keeps unstructured evidence as proofs', () => {
  expect(parsePegolottiProposalEvidence('Concordance du GTIN')).toEqual({
    proofs: 'Concordance du GTIN',
    toVerify: null,
    conversion: null
  })
})

it('keeps pack counts and the readable part of clauses with an empty field', () => {
  expect(
    parsePegolottiProposalEvidence(
      'Conversion à vérifier Papier Plateau x1000 publié. Quantité par colis null : compte x1000 annoncé.'
    ).conversion
  ).toBe('Papier Plateau x1000 publié. Quantité par colis à préciser : compte x1000 annoncé.')
})

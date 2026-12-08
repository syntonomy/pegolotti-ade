import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'

const measureFactors = {
  kg: ['kg', 1],
  g: ['kg', 0.001],
  mg: ['kg', 0.000001],
  l: ['l', 1],
  dl: ['l', 0.1],
  cl: ['l', 0.01],
  ml: ['l', 0.001],
  pc: ['piece', 1]
} as const

export function purchasePackSize(pack: string | null): {
  unit: PegolottiStoreUnit
  amount: number | null
  pieces: number | null
} {
  const match = pack && /^([\dx.]+)(kg|mg|g|ml|cl|dl|l|pc)$/.exec(pack)
  if (!match) {
    return { unit: 'piece', amount: null, pieces: null }
  }
  const [unit, conversion] = measureFactors[match[2] as keyof typeof measureFactors]
  const [perPiece, ...groups] = match[1]!.split('x').map(Number).toReversed()
  const pieces = groups.reduce((product, value) => product * value, 1)
  const amount = Math.round((perPiece ?? 0) * conversion * pieces * 1_000_000) / 1_000_000
  return Number.isSafeInteger(pieces) && pieces > 0 && amount > 0 && amount <= 1_000_000
    ? { unit, amount, pieces }
    : { unit, amount: null, pieces: null }
}

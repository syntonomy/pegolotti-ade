type BaseUnit = 'kg' | 'l' | 'piece'
type StockEvent = 'inventory' | 'receipt' | 'consumption' | 'loss' | 'correction'

export function stockMeasure(
  quantity: number,
  unit: string
): { unit: BaseUnit; micros: number } | null
export function stockDelta(kind: StockEvent, micros: number): number
export function stockQuantity(micros: number): number | null

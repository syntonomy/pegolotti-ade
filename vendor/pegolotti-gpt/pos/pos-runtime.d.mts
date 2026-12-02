type PosValue = string | number | null

export type PosStatement = {
  bind(...values: PosValue[]): PosStatement
  first(): Promise<Record<string, unknown> | null>
}

export type PosDatabase = {
  prepare(statement: string): PosStatement
  batch(statements: PosStatement[]): Promise<{ meta: { changes: number } }[]>
}

export type PosRepository = {
  read(ownerId: string): Promise<unknown>
  save(ownerId: string, state: object, revision: number): Promise<boolean>
}

export function createPosRepository(database: PosDatabase): PosRepository

export function createPosService(options: {
  repository: PosRepository
  readMenu(input: { offset?: number; limit?: number }): Promise<unknown>
  notify?(ownerId: string): Promise<void>
}): {
  execute(ownerId: string, operation: string, input: unknown, actorId: string): Promise<unknown>
}

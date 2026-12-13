export type ConnectorProgramSourcePosition = { line: number; column?: number }

const positions = new WeakMap<object, ConnectorProgramSourcePosition>()

export function connectorProgramSourcePosition(
  error: unknown
): ConnectorProgramSourcePosition | undefined {
  return error && typeof error === 'object' ? positions.get(error) : undefined
}

export function copyConnectorProgramSourcePosition(from: unknown, to: Error): void {
  const position = connectorProgramSourcePosition(from)
  if (position) {
    positions.set(to, position)
  }
}

export function recordConnectorProgramSourcePosition(
  error: Error,
  stack: string,
  identity: string,
  source: string,
  prefix: string
): void {
  const match = new RegExp(`connector-${identity}\\.js:(\\d+)(?::(\\d+))?`).exec(
    stack.slice(0, 8192)
  )
  if (!match) {
    return
  }
  const lines = source.split('\n')
  const line = Number(match[1]) - (prefix.split('\n').length - 1)
  if (!Number.isSafeInteger(line) || line < 1 || line > lines.length) {
    return
  }
  const column = Number(match[2])
  positions.set(error, {
    line,
    ...(Number.isSafeInteger(column) &&
      column > 0 &&
      column <= lines[line - 1]!.length + 1 && { column })
  })
}

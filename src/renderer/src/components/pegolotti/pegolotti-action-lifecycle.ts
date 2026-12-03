export async function finishPegolottiAction<T>(
  action: () => Promise<T>,
  release: () => void | Promise<void>
): Promise<T> {
  try {
    return await action()
  } finally {
    await release()
  }
}

export function failPegolottiAction(message: string): never {
  throw new Error(message)
}

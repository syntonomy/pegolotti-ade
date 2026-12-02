import { vi } from 'vitest'

export function spyOnCanvas2D() {
  const canvas: { getContext(contextId: '2d'): CanvasRenderingContext2D | null } =
    HTMLCanvasElement.prototype
  return vi.spyOn(canvas, 'getContext')
}

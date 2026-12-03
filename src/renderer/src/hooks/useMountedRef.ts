import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'

function useMountedLifecycle(mountedRef: MutableRefObject<boolean>): void {
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [mountedRef])
}

export function useMountedRef(): MutableRefObject<boolean> {
  const mountedRef = useRef(true)
  useMountedLifecycle(mountedRef)
  return mountedRef
}

export function useMountedGuard(): () => boolean {
  const mountedRef = useRef(true)
  useMountedLifecycle(mountedRef)
  return useCallback(() => mountedRef.current, [])
}

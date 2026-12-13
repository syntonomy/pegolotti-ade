import { spawnProcess } from '@orca/process-host'
import dgram from 'node:dgram'
import { desktopCapturer } from 'electron'

const APPLE_EVENTS_PROMPT_TIMEOUT_MS = 60_000

export async function triggerScreenCapturePrompt(): Promise<void> {
  // Electron asks through CoreGraphics before enumeration; zero thumbnails capture no pixels.
  await desktopCapturer
    .getSources({
      types: ['screen'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false
    })
    .catch(() => undefined)
}

export function triggerAppleEventsPrompt(): Promise<void> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawnProcess> | null = null
    let settled = false

    const finish = (): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      resolve()
    }

    // A stuck osascript permission nudge must not hold IPC indefinitely.
    const timeout = setTimeout(() => {
      child?.kill()
      finish()
    }, APPLE_EVENTS_PROMPT_TIMEOUT_MS)
    if (typeof timeout.unref === 'function') {
      timeout.unref()
    }

    try {
      child = spawnProcess({
        program: 'osascript',
        args: ['-e', 'tell application "System Events" to return 1'],
        stdio: 'ignore'
      })
      child.once('error', finish)
      child.once('close', finish)
    } catch {
      finish()
    }
  })
}

export function triggerLocalNetworkPrompt(): Promise<void> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | null = null
    function finish(): void {
      if (settled) {
        return
      }
      settled = true
      socket.removeListener('error', finish)
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      try {
        socket.close()
      } catch {
        // Already closed or never fully bound.
      }
      resolve()
    }
    socket.on('error', finish)
    socket.bind(() => {
      const message = Buffer.from([0])
      socket.send(message, 0, message.length, 5353, '224.0.0.251', finish)
    })
    timeout = setTimeout(finish, 1000)
    if (typeof timeout.unref === 'function') {
      timeout.unref()
    }
  })
}

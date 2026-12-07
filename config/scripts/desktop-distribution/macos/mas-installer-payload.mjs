import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { constants, gunzipSync, inflateSync } from 'node:zlib'
import { runProcessSync } from '@orca/process-host'

function readAt(descriptor, length, position) {
  const bytes = Buffer.alloc(length)
  if (readSync(descriptor, bytes, 0, length, position) !== length) {
    throw new Error('The Store installer archive is truncated')
  }
  return bytes
}

function archivePayload(descriptor, bytes) {
  const header = readAt(descriptor, 28, 0)
  const headerSize = header.readUInt16BE(4)
  const compressedSize = Number(header.readBigUInt64BE(8))
  const uncompressedSize = Number(header.readBigUInt64BE(16))
  if (
    header.toString('ascii', 0, 4) !== 'xar!' ||
    header.readUInt16BE(6) !== 1 ||
    headerSize < 28 ||
    compressedSize < 1 ||
    compressedSize > 8 * 1024 * 1024 ||
    uncompressedSize < 1 ||
    uncompressedSize > 8 * 1024 * 1024 ||
    headerSize + compressedSize > bytes
  ) {
    throw new Error('The Store installer has an unsupported archive header')
  }
  const toc = inflateSync(readAt(descriptor, compressedSize, headerSize), {
    maxOutputLength: 8 * 1024 * 1024
  })
  if (toc.length !== uncompressedSize) {
    throw new Error('The Store installer archive table is invalid')
  }
  const payload = '/xar/toc/file/file[name="Payload"]/data'
  const result = runProcessSync({
    program: '/usr/bin/xmllint',
    args: [
      '--nonet',
      '--xpath',
      `concat(count(${payload}), "|", ${payload}/offset, "|", ${payload}/length, "|", ${payload}/encoding/@style)`,
      '-'
    ],
    input: toc.toString('utf8'),
    timeoutMs: 20000,
    maxOutputBytes: 8192
  })
  const fields = result.stdout.trim().split('|')
  const offset = Number(fields[1])
  const length = Number(fields[2])
  const start = headerSize + compressedSize + offset
  if (
    result.code !== 0 ||
    result.signal ||
    result.timedOut ||
    result.outputTruncated ||
    fields[0] !== '1' ||
    fields[3] !== 'application/octet-stream' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    start + length > bytes
  ) {
    throw new Error('The Store installer must contain one supported component payload')
  }
  return readAt(descriptor, Math.min(512, length), start)
}

export function verifyMasInstallerPayloadPermissions(packagePath) {
  const descriptor = openSync(packagePath, 'r')
  try {
    const stat = fstatSync(descriptor)
    if (!stat.isFile()) {
      throw new Error('The Store installer must be a regular archive')
    }
    const root = gunzipSync(archivePayload(descriptor, stat.size), {
      finishFlush: constants.Z_SYNC_FLUSH,
      maxOutputLength: 1024 * 1024
    })
    const mode = Number.parseInt(root.toString('ascii', 18, 24), 8)
    const nameSize = Number.parseInt(root.toString('ascii', 59, 65), 8)
    if (
      root.toString('ascii', 0, 6) !== '070707' ||
      nameSize !== 2 ||
      root.toString('ascii', 76, 78) !== '.\0' ||
      (mode & 0o170000) !== 0o040000
    ) {
      throw new Error('The Store installer has an unsupported payload root')
    }
    if ((mode & 0o555) !== 0o555) {
      throw new Error('The Store installer payload root is not publicly readable and traversable')
    }
    return { payloadRootMode: (mode & 0o7777).toString(8) }
  } finally {
    closeSync(descriptor)
  }
}

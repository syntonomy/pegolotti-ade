import { Platform } from 'react-native'
import type { File as FsFile } from 'expo-file-system'
import type { MobileMediaSink } from '../../files/media/mobile-file-media-download'
import { discardUnreturnedMediaFile } from '../media-picking/native-media-device'

export function nativePdfFileSink(file: FsFile): MobileMediaSink {
  file.create({ overwrite: true })
  try {
    const handle = file.open()
    let closed = false
    function close(): void {
      if (!closed) {
        closed = true
        handle.close()
      }
    }
    return {
      append: (bytes) => handle.writeBytesSync(bytes),
      finish: () => {
        close()
        return Platform.OS === 'android' ? file.contentUri : file.uri
      },
      dispose: () => {
        try {
          close()
        } finally {
          discardUnreturnedMediaFile(file)
        }
      }
    }
  } catch (error) {
    discardUnreturnedMediaFile(file)
    throw error
  }
}

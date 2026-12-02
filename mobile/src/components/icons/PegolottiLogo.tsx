import { Image } from 'react-native'

export function PegolottiLogo({ size }: { size: number }) {
  return (
    <Image
      source={require('../../../assets/pegolotti-icon.png')}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  )
}

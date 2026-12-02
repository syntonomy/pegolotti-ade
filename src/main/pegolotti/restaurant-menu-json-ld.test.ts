import { expect, test } from 'vitest'
import { publicRestaurantAddress } from './restaurant-menu-json-ld'
import { restaurantMenuSource } from './restaurant-menu-source'

const source = restaurantMenuSource(
  'https://www.ubereats.com/fr/store/example/Iqk3kldyRJuBt5TF339Cfg'
)

test('resolves the requested restaurant’s linked street address in a graph with other outlets', () => {
  expect(
    publicRestaurantAddress(source, [
      JSON.stringify({
        '@graph': [
          {
            '@type': 'Restaurant',
            url: 'https://www.ubereats.com/fr/store/example/01k3kldyRJuBt5TF339Cfg',
            address: { streetAddress: '5 rue du Port', addressLocality: 'Nantes' }
          },
          {
            '@type': 'http://schema.org/Restaurant',
            url: '/fr/store/example/Iqk3kldyRJuBt5TF339Cfg',
            address: { '@id': '#address' }
          },
          {
            '@id': '#address',
            '@type': 'PostalAddress',
            streetAddress: '12 rue des Écoles',
            addressLocality: 'Lyon',
            postalCode: '69003'
          }
        ]
      })
    ])
  ).toBe('12 rue des Écoles, 69003 Lyon')
})

test('leaves address selection unconfigured when the restaurant identity is ambiguous', () => {
  expect(
    publicRestaurantAddress(source, [
      JSON.stringify({
        '@type': 'Restaurant',
        name: 'Another restaurant',
        address: { streetAddress: '5 rue du Port', addressLocality: 'Nantes' }
      })
    ])
  ).toBeNull()
})

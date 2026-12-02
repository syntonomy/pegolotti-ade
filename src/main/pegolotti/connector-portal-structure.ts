import type { Element } from 'hast'
import { attribute } from './supplier-html'

function nameIsSafe(value: string): boolean {
  return /^[a-z_][a-z0-9_-]{0,29}$/i.test(value) && !/^[a-f0-9]{12,}$/i.test(value)
}

export function describeConnectorPortalStructure(node: Element): string | null {
  if (/^(textarea|input)$/.test(node.tagName)) {
    return null
  }
  const id = attribute(node, 'id')
  const classes = attribute(node, 'class')?.split(/\s+/).filter(nameIsSafe).slice(0, 3) ?? []
  const identifier = id && nameIsSafe(id) ? `#${id}` : ''
  const attributes = Object.keys(node.properties)
    .filter((name) => /^data[A-Z][a-zA-Z]{0,31}$/.test(name))
    .slice(0, 6)
  if (
    !identifier &&
    classes.length === 0 &&
    attributes.length === 0 &&
    !/^(table|th|tbody|select|article|main)$/.test(node.tagName)
  ) {
    return null
  }
  return `${node.tagName}${identifier}${classes.map((name) => `.${name}`).join('')}${attributes.map((name) => `[${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}]`).join('')}`
}

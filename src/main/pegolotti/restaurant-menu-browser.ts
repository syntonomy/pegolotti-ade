import type { BrowserWindow } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { uberMenuSectionTitle } from './restaurant-menu-browser-capture'
import { menuRecord, menuText } from './restaurant-menu-fields'
import { parseRestaurantMenuCapture } from './restaurant-menu-public'
import { RestaurantMenuReadError, type RestaurantMenuSource } from './restaurant-menu-source'
import { configureUberDelivery } from './restaurant-menu-uber-delivery'
import {
  capture,
  createMenuWindow,
  deliveryContextRequired,
  evaluateMenuPage,
  navigate,
  sameRestaurant,
  type MenuWindow
} from './restaurant-menu-window'

const pageReadMs = 7_000
const navigationMs = 18_000
const connectorReadMs = 240_000
const dishLimit = 100
const maxDishReaders = 3

type DishLink = { id: string; name: string; url: string }

function quickViewItem(url: URL): string | undefined {
  const context = url.searchParams.get('modctx')
  if (url.searchParams.get('mod') !== 'quickView' || !context) {
    return undefined
  }
  try {
    return (
      menuText(
        menuRecord(JSON.parse(context.startsWith('%') ? decodeURIComponent(context) : context))
          .itemUuid,
        160
      ) ?? undefined
    )
  } catch {
    return undefined
  }
}

function dishLinks(source: RestaurantMenuSource, value: unknown, location: URL): DishLink[] {
  const observed = new Map<string, DishLink>()
  for (const category of Array.isArray(value) ? value : []) {
    const items = menuRecord(category).items
    for (const value of Array.isArray(items) ? items : []) {
      const item = menuRecord(value)
      const id = menuText(item.id, 160)
      const name = menuText(item.name)
      const url =
        typeof item.detailUrl === 'string' && item.detailUrl.length < 3_000
          ? URL.parse(item.detailUrl)
          : null
      if (
        id &&
        name &&
        url &&
        quickViewItem(url) === id &&
        [...url.searchParams.keys()].every(
          (key) =>
            ['mod', 'modctx', 'ps'].includes(key) ||
            (key === 'diningMode' &&
              ['DELIVERY', 'PICKUP'].includes(url.searchParams.get(key) ?? '')) ||
            (key === 'pl' &&
              (!location.searchParams.has(key) ||
                url.searchParams.get(key) === location.searchParams.get(key)))
        ) &&
        sameRestaurant(source, url.href)
      ) {
        for (const parameter of ['diningMode', 'pl']) {
          const context = location.searchParams.get(parameter)
          if (context) {
            url.searchParams.set(parameter, context)
          }
        }
        observed.set(id, { id, name, url: url.href })
      }
    }
  }
  return [...observed.values()]
}

async function readMenu(opened: MenuWindow, deadline: number): Promise<Record<string, unknown>> {
  let record = await capture(opened, deadline)
  while (
    record.deliveryPrompt !== true &&
    record.addressRequired !== true &&
    (!Array.isArray(record.categories) || !record.categories.length)
  ) {
    if (Date.now() + 350 >= deadline) {
      if (record.addressControl === true) {
        try {
          parseRestaurantMenuCapture(opened.source, record)
        } catch {
          throw deliveryContextRequired()
        }
      }
      break
    }
    await delay(250)
    record = await capture(opened, deadline)
  }
  return record
}

async function readDish(opened: MenuWindow, dish: DishLink, deadline: number) {
  await navigate(opened, dish.url, Math.min(deadline, Date.now() + navigationMs))
  const pageDeadline = Math.min(deadline, Date.now() + pageReadMs)
  let addressControl = false
  while (Date.now() + 250 < pageDeadline) {
    const record = await capture(opened, pageDeadline, dish.name)
    if (record.addressRequired === true || record.deliveryPrompt === true) {
      throw deliveryContextRequired()
    }
    const detail = menuRecord(record.detail)
    const currentUrl = new URL(opened.window.webContents.getURL())
    if (detail.name === dish.name && quickViewItem(currentUrl) === dish.id) {
      return { ...detail, id: dish.id }
    }
    addressControl = record.addressControl === true
    await delay(200)
  }
  if (addressControl) {
    throw deliveryContextRequired()
  }
  return null
}

async function readUberSections(
  opened: MenuWindow,
  menu: Record<string, unknown>,
  deadline: number
): Promise<Record<string, unknown>> {
  const count = typeof menu.sectionCount === 'number' ? menu.sectionCount : 0
  for (let index = 0; index < count && Date.now() + 650 < deadline; index++) {
    await evaluateMenuPage(
      opened,
      `document.querySelectorAll(${JSON.stringify(uberMenuSectionTitle)})[${index}]?.scrollIntoView({block:'center', behavior:'instant'})`,
      deadline
    )
    await delay(350)
  }
  return count > 0 ? capture(opened, deadline) : menu
}

export class RestaurantMenuBrowser {
  private opened: MenuWindow | undefined
  private readonly active = new Set<BrowserWindow>()

  private reader(profileId: string, source: RestaurantMenuSource): MenuWindow {
    const opened = createMenuWindow(profileId, source, false)
    this.active.add(opened.window)
    opened.window.once('closed', () => this.active.delete(opened.window))
    return opened
  }

  close(): void {
    const windows = [...this.active, this.opened?.window]
    for (const window of windows) {
      if (window && !window.isDestroyed()) {
        window.destroy()
      }
    }
  }

  async open(profileId: string, source: RestaurantMenuSource): Promise<void> {
    if (
      this.opened?.profileId === profileId &&
      this.opened.source.url === source.url &&
      !this.opened.window.isDestroyed() &&
      sameRestaurant(source, this.opened.window.webContents.getURL())
    ) {
      return
    }
    if (this.opened && !this.opened.window.isDestroyed()) {
      this.opened.window.destroy()
    }
    const opened = createMenuWindow(profileId, source, true)
    this.opened = opened
    opened.window.once('closed', () => {
      if (this.opened === opened) {
        this.opened = undefined
      }
    })
    try {
      await navigate(opened, source.url, Date.now() + navigationMs)
    } catch (error) {
      if (!opened.window.isDestroyed()) {
        opened.window.destroy()
      }
      throw error
    }
  }

  async readConnector(profileId: string, source: RestaurantMenuSource) {
    const opened = this.reader(profileId, source)
    const readers = [opened]
    const deadline = Date.now() + connectorReadMs
    try {
      await navigate(opened, source.url, Math.min(deadline, Date.now() + navigationMs))
      let menu = await readMenu(opened, Math.min(deadline, Date.now() + pageReadMs))
      if (menu.addressRequired === true || menu.deliveryPrompt === true) {
        if (source.platform !== 'uber-eats') {
          throw deliveryContextRequired()
        }
        await configureUberDelivery(opened, menu, Math.min(deadline, Date.now() + navigationMs))
        menu = await readMenu(opened, Math.min(deadline, Date.now() + pageReadMs))
        if (menu.addressRequired === true || menu.deliveryPrompt === true) {
          throw deliveryContextRequired()
        }
      }
      if (source.platform === 'uber-eats') {
        menu = await readUberSections(opened, menu, Math.min(deadline, Date.now() + 35_000))
      }
      const location = new URL(opened.window.webContents.getURL())
      const links = dishLinks(source, menu.categories, location).slice(0, dishLimit)
      const details: Record<string, unknown>[] = []
      const count = Math.min(maxDishReaders, Math.ceil(links.length / 15))
      for (let index = 1; index < count; index++) {
        readers.push(this.reader(profileId, source))
      }
      let nextDish = 0
      let blocked: RestaurantMenuReadError | undefined
      await Promise.all(
        readers.map(async (reader) => {
          while (!blocked && !reader.window.isDestroyed() && Date.now() + 350 < deadline) {
            const index = nextDish++
            const dish = links[index]
            if (!dish) {
              break
            }
            try {
              const detail = await readDish(reader, dish, deadline)
              if (detail) {
                details[index] = detail
              }
            } catch (error) {
              if (
                error instanceof RestaurantMenuReadError &&
                (error.code === 'delivery-context-required' || error.code === 'access-restricted')
              ) {
                blocked = error
              }
              break
            }
          }
        })
      )
      const observed = details.filter(Boolean)
      if (blocked && !observed.length) {
        throw blocked
      }
      if (opened.window.isDestroyed()) {
        throw new RestaurantMenuReadError(
          'unreachable',
          'La lecture de la carte a été interrompue.'
        )
      }
      return parseRestaurantMenuCapture(source, { ...menu, details: observed })
    } finally {
      for (const reader of readers) {
        if (!reader.window.isDestroyed()) {
          reader.window.destroy()
        }
      }
    }
  }
}

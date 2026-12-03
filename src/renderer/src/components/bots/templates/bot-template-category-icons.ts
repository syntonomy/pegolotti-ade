import {
  CodeXml,
  FileText,
  MessagesSquare,
  Rocket,
  ShoppingBasket,
  UserRoundCheck,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import type { BotTemplateCategory } from '../../../../../shared/bots/bot-templates'

export const botTemplateCategoryIcons = {
  pegolotti: ShoppingBasket,
  coding: CodeXml,
  releases: Rocket,
  support: MessagesSquare,
  planning: FileText,
  ops: Wrench,
  personal: UserRoundCheck
} satisfies Record<BotTemplateCategory, LucideIcon>

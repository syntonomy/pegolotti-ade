// Our own SKILL.md for each template skill, written into a template bot's home.
import type { BotTemplateSkill } from '../../shared/bots/bot-templates'
import { SKILL as bugReproduction } from './bot-template-skills/bug-reproduction'
import { SKILL as ciFailureTriage } from './bot-template-skills/ci-failure-triage'
import { SKILL as dependencyUpgrade } from './bot-template-skills/dependency-upgrade'
import { SKILL as feedbackThemes } from './bot-template-skills/feedback-themes'
import { SKILL as incidentTimeline } from './bot-template-skills/incident-timeline'
import { SKILL as issueTriage } from './bot-template-skills/issue-triage'
import {
  BUILD_SUPPLIER_CONNECTOR,
  CONNECT_SUPPLIER,
  FOLLOW_PRICES,
  FOLLOW_SUPPLIERS,
  READ_INVOICES,
  READ_ORDERS
} from './bot-template-skills/pegolotti-suppliers'
import { SKILL as prReviewChecklist } from './bot-template-skills/pr-review-checklist'
import { MATCH_PRODUCTS } from './bot-template-skills/pegolotti-products'
import { PREPARE_PURCHASES } from './bot-template-skills/pegolotti-purchasing'
import { PREPARE_CONDITIONS } from './bot-template-skills/pegolotti-conditions'
import { READ_STOCKS } from './bot-template-skills/pegolotti-stocks'
import { READ_TREASURY } from './bot-template-skills/pegolotti-treasury'
import { READ_RECIPES } from './bot-template-skills/pegolotti-recipes'
import { IMPORT_DELIVEROO, IMPORT_UBER_EATS } from './bot-template-skills/pegolotti-restaurant-menu'
import { DISCOVER_SUPPLIERS } from './bot-template-skills/pegolotti-discovery'
import { SKILL as releaseNotesStyle } from './bot-template-skills/release-notes-style'
import { SKILL as releaseReadiness } from './bot-template-skills/release-readiness'
import { SKILL as securityChecklist } from './bot-template-skills/security-checklist'
import { SKILL as specFormat } from './bot-template-skills/spec-format'
import { SKILL as statusBrief } from './bot-template-skills/status-brief'
import { SKILL as workspaceHygiene } from './bot-template-skills/workspace-hygiene'

export const BOT_TEMPLATE_SKILL_TEXT: Record<BotTemplateSkill, string> = {
  'bug-reproduction': bugReproduction,
  'ci-failure-triage': ciFailureTriage,
  'dependency-upgrade': dependencyUpgrade,
  'feedback-themes': feedbackThemes,
  'incident-timeline': incidentTimeline,
  'issue-triage': issueTriage,
  'pr-review-checklist': prReviewChecklist,
  'release-notes-style': releaseNotesStyle,
  'release-readiness': releaseReadiness,
  'security-checklist': securityChecklist,
  'spec-format': specFormat,
  'status-brief': statusBrief,
  'workspace-hygiene': workspaceHygiene,
  'pegolotti-connecter-fournisseur': CONNECT_SUPPLIER,
  'pegolotti-developper-connecteur': BUILD_SUPPLIER_CONNECTOR,
  'pegolotti-consulter-factures': READ_INVOICES,
  'pegolotti-consulter-commandes': READ_ORDERS,
  'pegolotti-suivre-fournisseurs': FOLLOW_SUPPLIERS,
  'pegolotti-preparer-achats': PREPARE_PURCHASES,
  'pegolotti-preparer-conditions': PREPARE_CONDITIONS,
  'pegolotti-suivre-prix': FOLLOW_PRICES,
  'pegolotti-rapprocher-produits': MATCH_PRODUCTS,
  'pegolotti-consulter-stocks': READ_STOCKS,
  'pegolotti-consulter-recettes': READ_RECIPES,
  'pegolotti-importer-uber-eats': IMPORT_UBER_EATS,
  'pegolotti-importer-deliveroo': IMPORT_DELIVEROO,
  'pegolotti-rechercher-fournisseurs': DISCOVER_SUPPLIERS,
  'pegolotti-consulter-tresorerie': READ_TREASURY
}

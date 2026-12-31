import { MODEL_COMPARISONS_PATH } from './backend-api/backend-api.js'
import {
  MIGRATION_CONFLICTS,
  kindText
} from './migration-conflict-record-type.js'
import { operatorJourneyRecordHref } from './record-type-helpers.js'

/**
 * The migration conflicts that name a compared application, each with its
 * kind in words and its conflict page. The backend lists them for every
 * outcome, a matching application's included. A kind this service doesn't
 * know is shown as sent and logged.
 *
 * @param {{ id: string, kind: string }[]} conflicts
 * @param {import('pino').Logger} logger
 * @returns {{ id: string, kind: string, href: string }[]}
 */
export const conflictLinks = (conflicts, logger) =>
  conflicts.map(({ id, kind }) => ({
    id,
    kind: kindText(kind, id, logger, MODEL_COMPARISONS_PATH),
    href: operatorJourneyRecordHref(MIGRATION_CONFLICTS, id)
  }))

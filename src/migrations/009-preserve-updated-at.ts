import { SET_UPDATED_AT_FUNCTION } from '../sql.js'

import type { Migration } from './types.js'

/**
 * `set_updated_at` stamped every UPDATE, so a structural re-key (a project rename moving rows to a new
 * id) gave every moved row the same timestamp and lost when it was last modified. The trigger now
 * skips the stamp when the transaction set `thefactory.preserve_updated_at`.
 */
export const migration009: Migration = {
  version: 9,
  id: '009-preserve-updated-at',
  up: async ({ client }) => {
    await client.query(SET_UPDATED_AT_FUNCTION)
  },
}

import type { PoolClient } from 'pg'

import type { DB } from '../connection.js'
import type { Logger } from '../types.js'

/** Runs `work` in one transaction on a connection of its own, rolling back if it throws. */
export async function runInTransaction<T>(
  { db, logger, label }: { db: Pick<DB, 'connect'>; logger: Logger; label: string },
  errorMessage: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await db.connect()
  let releaseError: Error | undefined
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (e) {
    logger.error(errorMessage, e)
    try {
      await client.query('ROLLBACK')
    } catch (rollbackErr) {
      logger.error(`${label}: ROLLBACK failed`, rollbackErr)
      releaseError = rollbackErr as Error
    }
    throw e
  } finally {
    client.release(releaseError)
  }
}

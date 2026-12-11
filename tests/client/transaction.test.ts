import { describe, it, expect, vi } from 'vitest'

import { runInTransaction } from '../../src/client/transaction'

function makeDb(respond: (sql: string) => unknown = () => ({ rows: [] })) {
  const client = { query: vi.fn(async (sql: string) => respond(sql)), release: vi.fn() }
  const db = { connect: vi.fn(async () => client) }
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { db, client, logger }
}

const sqlOf = (client: { query: { mock: { calls: unknown[][] } } }) =>
  client.query.mock.calls.map(([sql]) => sql)

describe('runInTransaction', () => {
  it('commits and returns what the work returns, on one connection it releases', async () => {
    const { db, client, logger } = makeDb()

    const result = await runInTransaction(
      { db: db as any, logger, label: 'things' },
      'boom',
      async (c) => {
        await c.query('SELECT 1')
        return 42
      },
    )

    expect(result).toBe(42)
    expect(sqlOf(client)).toEqual(['BEGIN', 'SELECT 1', 'COMMIT'])
    expect(client.release).toHaveBeenCalledWith(undefined)
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('rolls back, logs and rethrows when the work throws', async () => {
    const { db, client, logger } = makeDb()
    const boom = new Error('bad')

    await expect(
      runInTransaction({ db: db as any, logger, label: 'things' }, 'work failed', async () => {
        throw boom
      }),
    ).rejects.toBe(boom)

    expect(sqlOf(client)).toEqual(['BEGIN', 'ROLLBACK'])
    expect(logger.error).toHaveBeenCalledWith('work failed', boom)
    expect(client.release).toHaveBeenCalledWith(undefined)
  })

  it('releases the connection with the rollback error when ROLLBACK fails too', async () => {
    const rollbackBoom = new Error('gone')
    const { db, client, logger } = makeDb((sql) => {
      if (sql === 'COMMIT') throw new Error('commit failed')
      if (sql === 'ROLLBACK') throw rollbackBoom
      return { rows: [] }
    })

    await expect(
      runInTransaction({ db: db as any, logger, label: 'things' }, 'x', async () => 1),
    ).rejects.toThrow('commit failed')

    expect(logger.error).toHaveBeenCalledWith('things: ROLLBACK failed', rollbackBoom)
    expect(client.release).toHaveBeenCalledWith(rollbackBoom)
  })
})

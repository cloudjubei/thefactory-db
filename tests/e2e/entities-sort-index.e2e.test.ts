import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { buildEntityMatchQuery, buildEntitySortIndexSql } from '../../src/client/entityQuery'
import { openDatabase } from '../../src/index'

const RUN = process.env.RUN_E2E === '1'
const DATABASE_URL = process.env.DATABASE_URL || ''

;(RUN && DATABASE_URL ? describe : describe.skip)('E2E: entity sort index', () => {
  const projectId = `e2e-sort-index-${Date.now()}`
  const type = `e2e-sorted-${Date.now()}`
  const sort = { field: 'at', direction: 'asc' as const, numeric: true }
  const index = buildEntitySortIndexSql(type, sort)
  let db: Awaited<ReturnType<typeof openDatabase>>

  beforeAll(async () => {
    db = await openDatabase({ connectionString: DATABASE_URL, logLevel: 'warn' })
    for (const at of [30, 10, 20]) {
      await db.addEntity({ projectId, type, content: { at, key: 'k' }, shouldEmbed: false })
    }
    await db.addEntity({ projectId, type, content: { at: 'soon', key: 'k' }, shouldEmbed: false })
  })

  afterAll(async () => {
    try {
      await db.raw().query(`DROP INDEX IF EXISTS ${index.name}`)
      await db.clearEntities({ projectIds: [projectId] })
    } finally {
      await db.close()
    }
  })

  async function indexState(): Promise<{ valid: boolean }[]> {
    const r = await db
      .raw()
      .query(
        'SELECT i.indisvalid AS valid FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = $1',
        [index.name],
      )
    return r.rows
  }

  it('builds the index once and leaves it alone after', async () => {
    await db.ensureEntitySortIndex(type, sort)
    await db.ensureEntitySortIndex(type, sort)
    expect(await indexState()).toEqual([{ valid: true }])
  })

  it('serves a range filter and its order on the field from the index', async () => {
    await db.ensureEntitySortIndex(type, sort)
    const q = buildEntityMatchQuery(
      { key: 'k' },
      { types: [type], orderBy: [sort], where: { field: 'at', op: '>=', value: 15 }, limit: 10 },
    )
    const client = await db.raw().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL enable_seqscan = off')
      await client.query('SET LOCAL enable_bitmapscan = off')
      const plan = await client.query(`EXPLAIN ${q.text}`, q.params)
      const lines = plan.rows.map((row: Record<string, string>) => row['QUERY PLAN']).join('\n')
      expect(lines).toContain(`Index Cond:`)
      expect(lines).toContain(`using ${index.name}`)
      expect(lines).not.toContain('Sort Key')
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('reads the same rows through the index: numbers in range, oldest first', async () => {
    await db.ensureEntitySortIndex(type, sort)
    const rows = await db.matchEntities(
      { key: 'k' },
      { types: [type], orderBy: [sort], where: { field: 'at', op: '>=', value: 15 }, limit: 10 },
    )
    expect(rows.map((r) => (r.content as { at: number }).at)).toEqual([20, 30])
  })
})

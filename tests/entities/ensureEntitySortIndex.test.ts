import { describe, it, expect } from 'vitest'

import { setupUnitTestMocks } from '../utils/unitTestMocks'

import { buildEntitySortIndexSql } from '../../src/client/entityQuery'
import { openDatabase } from '../../src/index'

describe('Entities.ensureEntitySortIndex', () => {
  const { mockDbClient } = setupUnitTestMocks()
  const sort = { field: 'recordedAt', direction: 'asc' as const, numeric: true }
  const sql = buildEntitySortIndexSql('ledger-entry', sort)

  function answerIndexState(rows: { valid: boolean }[]) {
    mockDbClient.query.mockImplementation(async (text: string) =>
      text.includes('pg_index') ? { rows } : { rows: [] },
    )
  }

  function statementsRun(): string[] {
    return mockDbClient.query.mock.calls.map((call: unknown[]) => String(call[0]))
  }

  it('builds the index when there is none', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockClear()
    answerIndexState([])
    await db.ensureEntitySortIndex('ledger-entry', sort)
    expect(mockDbClient.query).toHaveBeenCalledWith(expect.stringContaining('pg_index'), [sql.name])
    expect(statementsRun()).toContain(sql.create)
    expect(statementsRun()).not.toContain(sql.reindex)
  })

  it('leaves a ready index alone', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockClear()
    answerIndexState([{ valid: true }])
    await db.ensureEntitySortIndex('ledger-entry', sort)
    expect(statementsRun()).not.toContain(sql.create)
    expect(statementsRun()).not.toContain(sql.reindex)
  })

  it('rebuilds an index a broken build left unusable', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockClear()
    answerIndexState([{ valid: false }])
    await db.ensureEntitySortIndex('ledger-entry', sort)
    expect(statementsRun()).toContain(sql.reindex)
    expect(statementsRun()).not.toContain(sql.create)
  })
})

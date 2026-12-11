import { describe, it, expect, vi } from 'vitest'

import { createProjectApi, ProjectIdRenameConflictError } from '../../src/client/projects'
import { SQL } from '../../src/sql'
import { PROJECT_RENAME_CANDIDATE_FIELDS } from '../../src/utils/projectRenameConstants'

type Result = { rows: unknown[]; rowCount: number | null }
type Responder = (sql: string, params?: unknown[]) => Result | Promise<Result>

const none: Result = { rows: [], rowCount: 0 }

function makeDb(respond: Responder) {
  const tx = {
    query: vi.fn(async (sql: string, params?: unknown[]) => respond(sql, params)),
    release: vi.fn(),
  }
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => respond(sql, params)),
    connect: vi.fn(async () => tx),
  }
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const api = createProjectApi({ db: pool as any, logger })
  return { api, pool, tx, logger }
}

const sqlOf = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.map(([sql]) => sql)

const candidateRows = [
  {
    id: 'e1',
    content: { chatKey: '/projects/old/x', scope: 'old', usd: 1, nested: { title: 'Hi' } },
  },
  { id: 'e2', content: { chatKeys: ['all', '/projects/old', '/projects/oldx'] } },
  { id: 'e3', content: { scope: 'other' } },
  { id: 'e4', content: { chatContext: { projectId: 'old', chatKey: 'projects/old' } } },
]

const writeCounts: Record<string, number | null> = {
  [SQL.updateRenamedEntityContents]: 3,
  [SQL.moveProjectEntities]: 7,
  [SQL.moveProjectDocuments]: 2,
  [SQL.moveProjectDocumentChunks]: 11,
}

const conflictRows = [
  { table: 'documents', src: 'README.md', type: null, externalKey: null },
  { table: 'entities', src: null, type: 'story', externalKey: 'abc' },
]

describe('renameProjectId', () => {
  it.each([
    [{ fromId: '', toId: 'b' }, /fromId/],
    [{ fromId: 'a', toId: '' }, /toId/],
    [{ fromId: 'a', toId: 'a' }, /differ/],
    [{ fromId: 7, toId: 'b' }, /fromId/],
    [{ fromId: 'a', toId: null }, /toId/],
    [{ fromId: 'a', toId: 'b', dryRun: 'yes' }, /dryRun/],
    [null, /input/],
  ])('rejects %j before touching the database', async (input, message) => {
    const { api, pool } = makeDb(() => none)
    await expect(api.renameProjectId(input as any)).rejects.toThrow(message)
    expect(pool.query).not.toHaveBeenCalled()
    expect(pool.connect).not.toHaveBeenCalled()
  })

  it('keeps updated_at, rewrites content keys and content_string, then moves every table, in one transaction', async () => {
    const { api, pool, tx } = makeDb((sql) => {
      if (sql === SQL.selectProjectRenameCandidates) return { rows: candidateRows, rowCount: 4 }
      return sql in writeCounts ? { rows: [], rowCount: writeCounts[sql] } : none
    })

    const counts = await api.renameProjectId({ fromId: 'old', toId: 'new' })

    expect(counts).toEqual({
      entities: 7,
      documents: 2,
      documentChunks: 11,
      contentKeysRewritten: 5,
      conflicts: [],
    })
    expect(pool.query).not.toHaveBeenCalled()
    expect(sqlOf(tx.query)).toEqual([
      'BEGIN',
      SQL.preserveUpdatedAt,
      SQL.findProjectIdRenameConflicts,
      SQL.selectProjectRenameCandidates,
      SQL.updateRenamedEntityContents,
      SQL.moveProjectEntities,
      SQL.moveProjectDocuments,
      SQL.moveProjectDocumentChunks,
      'COMMIT',
    ])
    const params = new Map(tx.query.mock.calls.map(([sql, p]) => [sql, p]))
    expect(params.get(SQL.preserveUpdatedAt)).toBeUndefined()
    expect(params.get(SQL.selectProjectRenameCandidates)).toEqual([
      'old',
      [...PROJECT_RENAME_CANDIDATE_FIELDS],
    ])
    for (const sql of [
      SQL.findProjectIdRenameConflicts,
      SQL.moveProjectEntities,
      SQL.moveProjectDocuments,
      SQL.moveProjectDocumentChunks,
    ]) {
      expect(params.get(sql)).toEqual(['old', 'new'])
    }
    const [payload] = params.get(SQL.updateRenamedEntityContents) as [string]
    expect(JSON.parse(payload)).toEqual([
      {
        id: 'e1',
        content: { chatKey: '/projects/new/x', scope: 'new', usd: 1, nested: { title: 'Hi' } },
        content_string: '/projects/new/x Hi new 1',
      },
      {
        id: 'e2',
        content: { chatKeys: ['all', '/projects/new', '/projects/oldx'] },
        content_string: 'all /projects/new /projects/oldx',
      },
      {
        id: 'e4',
        content: { chatContext: { projectId: 'new', chatKey: 'projects/new' } },
        content_string: 'projects/new new',
      },
    ])
    expect(tx.release).toHaveBeenCalledWith(undefined)
  })

  it('skips the content write when no candidate changes', async () => {
    const { api, tx } = makeDb((sql) =>
      sql === SQL.selectProjectRenameCandidates
        ? { rows: [{ id: 'e3', content: { scope: 'other' } }], rowCount: 1 }
        : none,
    )

    const counts = await api.renameProjectId({ fromId: 'old', toId: 'new' })

    expect(counts.contentKeysRewritten).toBe(0)
    expect(sqlOf(tx.query)).not.toContain(SQL.updateRenamedEntityContents)
    expect(sqlOf(tx.query)).toContain(SQL.moveProjectEntities)
  })

  it('reads a missing rowCount as zero', async () => {
    const { api } = makeDb(() => ({ rows: [], rowCount: null }))
    const counts = await api.renameProjectId({ fromId: 'old', toId: 'new', dryRun: false })
    expect(counts).toEqual({
      entities: 0,
      documents: 0,
      documentChunks: 0,
      contentKeysRewritten: 0,
      conflicts: [],
    })
  })

  it('throws ProjectIdRenameConflictError and writes nothing when a unique key is taken', async () => {
    const { api, tx } = makeDb((sql) =>
      sql === SQL.findProjectIdRenameConflicts ? { rows: conflictRows, rowCount: 2 } : none,
    )

    const error = await api.renameProjectId({ fromId: 'old', toId: 'new' }).catch((e) => e)

    expect(error).toBeInstanceOf(ProjectIdRenameConflictError)
    expect(error.name).toBe('ProjectIdRenameConflictError')
    expect(error.fromId).toBe('old')
    expect(error.toId).toBe('new')
    expect(error.conflicts).toEqual([
      { table: 'documents', src: 'README.md' },
      { table: 'entities', type: 'story', externalKey: 'abc' },
    ])
    expect(error.message).toContain('2 rows')
    expect(error.message).toContain('documents README.md')
    expect(error.message).toContain('entities story/abc')
    expect(sqlOf(tx.query)).toEqual([
      'BEGIN',
      SQL.preserveUpdatedAt,
      SQL.findProjectIdRenameConflicts,
      'ROLLBACK',
    ])
    expect(tx.release).toHaveBeenCalled()
  })

  it('rolls back and rethrows when a move fails part-way', async () => {
    const boom = new Error('unique violation')
    const { api, tx, logger } = makeDb((sql) => {
      if (sql === SQL.moveProjectDocuments) throw boom
      return none
    })

    await expect(api.renameProjectId({ fromId: 'old', toId: 'new' })).rejects.toBe(boom)

    expect(sqlOf(tx.query).at(-1)).toBe('ROLLBACK')
    expect(sqlOf(tx.query)).not.toContain('COMMIT')
    expect(logger.error).toHaveBeenCalledWith('renameProjectId failed, rolling back', boom)
  })

  it('dryRun counts and lists conflicts without a transaction or any write', async () => {
    const { api, pool } = makeDb((sql) => {
      if (sql === SQL.findProjectIdRenameConflicts) return { rows: conflictRows, rowCount: 2 }
      if (sql === SQL.countProjectIdRename)
        return { rows: [{ entities: 5, documents: 4, documentChunks: 9 }], rowCount: 1 }
      if (sql === SQL.selectProjectRenameCandidates) return { rows: candidateRows, rowCount: 4 }
      return none
    })

    const counts = await api.renameProjectId({ fromId: 'old', toId: 'new', dryRun: true })

    expect(counts).toEqual({
      entities: 5,
      documents: 4,
      documentChunks: 9,
      contentKeysRewritten: 5,
      conflicts: [
        { table: 'documents', src: 'README.md' },
        { table: 'entities', type: 'story', externalKey: 'abc' },
      ],
    })
    expect(pool.connect).not.toHaveBeenCalled()
    expect(pool.query.mock.calls).toEqual([
      [SQL.findProjectIdRenameConflicts, ['old', 'new']],
      [SQL.countProjectIdRename, ['old']],
      [SQL.selectProjectRenameCandidates, ['old', [...PROJECT_RENAME_CANDIDATE_FIELDS]]],
    ])
  })

  it('logs its entry line at debug', async () => {
    const { api, logger } = makeDb(() => none)
    await api.renameProjectId({ fromId: 'old', toId: 'new' })
    expect(logger.debug).toHaveBeenCalledWith('renameProjectId', {
      fromId: 'old',
      toId: 'new',
      dryRun: false,
    })
  })
})

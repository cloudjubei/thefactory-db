import { describe, it, expect } from 'vitest'

import { setupUnitTestMocks } from '../utils/unitTestMocks'

import { openDatabase } from '../../src/index'

describe('Entities.searchEntities', () => {
  const { mockDbClient, mockEmbeddingProvider } = setupUnitTestMocks()

  it('should perform a search', async () => {
    const db = await openDatabase({ connectionString: 'test' })

    mockDbClient.query.mockResolvedValue({ rows: [{ id: '1' }] })

    const res = await db.searchEntities({ query: 'q', projectIds: ['p1'] })

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith('q')
    expect(res).toEqual([{ id: '1' }])
  })

  it('returns [] for whitespace-only query', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const callsBefore = mockDbClient.query.mock.calls.length
    const res = await db.searchEntities({ query: '   ' } as any)
    expect(res).toEqual([])
    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    expect(mockDbClient.query.mock.calls.length).toBe(callsBefore)
  })

  it('forwards types/ids/projectIds into the filter JSON', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })

    await db.searchEntities({
      query: 'q',
      types: ['t1'],
      ids: ['e1'],
      projectIds: ['p1'],
    })

    const filterJson = mockDbClient.query.mock.calls.at(-1)[1][3]
    expect(JSON.parse(filterJson)).toEqual({
      types: ['t1'],
      ids: ['e1'],
      projectIds: ['p1'],
    })
  })

  it('omits empty filter arrays', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })

    await db.searchEntities({ query: 'q', types: [], ids: [], projectIds: [] })

    const filterJson = mockDbClient.query.mock.calls.at(-1)[1][3]
    expect(filterJson).toBe(JSON.stringify({}))
  })

  it('defaults the per-lane candidate limit to 100', async () => {
    // Both ranked lanes (full-text and semantic) were hard-capped at LEAST(match_count, 30) * 2 = 60 rows,
    // while the literal-substring lane was uncapped — so past 60 rows per signal the ordering was carried by
    // substring count alone, with no semantic or full-text contribution.
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })
    await db.searchEntities({ query: 'q' })
    expect(mockDbClient.query.mock.calls.at(-1)[1][8]).toBe(100)
  })

  it('passes an explicit candidateLimit through', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })
    await db.searchEntities({ query: 'q', candidateLimit: 1000 })
    expect(mockDbClient.query.mock.calls.at(-1)[1][8]).toBe(1000)
  })

  it('clamps a candidateLimit above the ceiling, and below 1', async () => {
    // The ceiling protects the database: each lane materialises this many rows before the RRF join, so an
    // unbounded value is a way to ask one query to sort the whole table.
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })
    await db.searchEntities({ query: 'q', candidateLimit: 999999 })
    expect(mockDbClient.query.mock.calls.at(-1)[1][8]).toBe(1000)
    await db.searchEntities({ query: 'q', candidateLimit: 0 })
    expect(mockDbClient.query.mock.calls.at(-1)[1][8]).toBe(1)
  })

  it('runs the stored search function, with its nine binds, when no filter is given', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })

    await db.searchEntities({ query: 'q', projectIds: ['p1'] })

    const [text, binds] = mockDbClient.query.mock.calls.at(-1)
    expect(text).toBe('FAKE_SQL')
    expect(binds).toHaveLength(9)
  })

  it('compiles a content filter into the search it runs', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [{ id: '1' }] })

    const res = await db.searchEntities({
      query: 'q',
      projectIds: ['p1'],
      where: { field: 'kind', op: '=', value: 'mug' },
    })

    const [text, binds] = mockDbClient.query.mock.calls.at(-1)
    expect(text).toContain('AND (content #>> $10::text[]) = $11')
    expect(binds.slice(9)).toEqual([['kind'], 'mug'])
    expect(JSON.parse(binds[3])).toEqual({ projectIds: ['p1'] })
    expect(res).toEqual([{ id: '1' }])
  })

  it('refuses a malformed filter rather than searching without it', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const callsBefore = mockDbClient.query.mock.calls.length

    await expect(db.searchEntities({ query: 'q', where: {} as any })).rejects.toThrow(
      /neither a predicate nor and\/or\/not/,
    )
    expect(mockDbClient.query.mock.calls.length).toBe(callsBefore)
  })
})

import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { openDatabase } from '../../src/index'
import type { EntityFilter, EntityWithScore } from '../../src/index'

const RUN = process.env.RUN_E2E === '1'
const DATABASE_URL = process.env.DATABASE_URL || ''

const NOTE = 'kettle xqzvlit'

// Fixture shapes differ on purpose: a field may be missing, of another JSON type, or nested.
const ROWS: Record<string, unknown>[] = [
  {
    name: 'alpha',
    kind: 'mug',
    price: 5,
    inStock: true,
    categoryPaths: [['Outdoor'], ['Kitchen', 'Drinkware', 'Mugs']],
  },
  { name: 'beta', kind: 'mug', price: 10, categoryPaths: [['Kitchen', 'Drinkware']] },
  {
    name: 'gamma',
    kind: 'pan',
    price: 20,
    inStock: false,
    categoryPaths: [['Drinkware', 'Kitchen']],
  },
  { name: 'delta', kind: 'pan', price: 'cheap', categoryPaths: [['Kitchen']] },
  { name: 'epsilon', categoryPaths: ['Kitchen', 'Drinkware'] },
  { name: 'zeta', kind: 'pot', categoryPaths: 'Kitchen' },
  { name: 'eta', kind: 'pot', categoryPaths: [['kitchen', 'drinkware'], []] },
  { name: 'theta', kind: 'pot', categoryPaths: [['Kitchen', 'Drinkware Spares']] },
  { name: 'iota', kind: 'pot', categoryPaths: [['Kitchen_Drinkware'], { path: 'Kitchen' }] },
  { name: 'kappa', kind: 'pot', meta: { categoryPaths: [['Kitchen', 'Drinkware']] } },
]

const PREFIX: EntityFilter = {
  field: 'categoryPaths',
  op: 'hasPrefix',
  value: ['Kitchen', 'Drinkware'],
}

const OPERATORS: [string, EntityFilter, string[]][] = [
  ['= on text', { field: 'kind', op: '=', value: 'mug' }, ['alpha', 'beta']],
  ['= on a number', { field: 'price', op: '=', value: 10 }, ['beta']],
  ['= on a boolean', { field: 'inStock', op: '=', value: true }, ['alpha']],
  ['!= on text', { field: 'kind', op: '!=', value: 'pot' }, ['alpha', 'beta', 'delta', 'gamma']],
  ['!= on a number', { field: 'price', op: '!=', value: 10 }, ['alpha', 'gamma']],
  ['<', { field: 'price', op: '<', value: 10 }, ['alpha']],
  ['<=', { field: 'price', op: '<=', value: 10 }, ['alpha', 'beta']],
  ['>=', { field: 'price', op: '>=', value: 10 }, ['beta', 'gamma']],
  ['>', { field: 'price', op: '>', value: 10 }, ['gamma']],
  [
    'contains',
    { field: 'kind', op: 'contains', value: 'P' },
    ['delta', 'eta', 'gamma', 'iota', 'kappa', 'theta', 'zeta'],
  ],
  ['exists', { field: 'inStock', op: 'exists' }, ['alpha', 'gamma']],
  ['hasPrefix', PREFIX, ['alpha', 'beta']],
  [
    'hasPrefix of one item',
    { ...PREFIX, value: ['Kitchen'] } as EntityFilter,
    ['alpha', 'beta', 'delta', 'theta'],
  ],
  [
    'hasPrefix on a nested field',
    { ...PREFIX, field: 'meta.categoryPaths' } as EntityFilter,
    ['kappa'],
  ],
  [
    'and',
    {
      and: [
        { field: 'kind', op: '=', value: 'mug' },
        { field: 'price', op: '>', value: 5 },
      ],
    },
    ['beta'],
  ],
  [
    'or',
    {
      or: [
        { field: 'price', op: '<', value: 10 },
        { field: 'kind', op: '=', value: 'pan' },
      ],
    },
    ['alpha', 'delta', 'gamma'],
  ],
  ['not', { not: { field: 'kind', op: '=', value: 'pot' } }, ['alpha', 'beta', 'delta', 'gamma']],
  ['an empty and', { and: [] }, ROWS.map((r) => r.name as string).sort()],
  ['an empty or', { or: [] }, []],
]

const LANES: [string, string, (row: EntityWithScore) => boolean][] = [
  ['literal', 'xqzv', (r) => Number(r.textScore) > 0 && r.keywordScore === 0],
  ['full-text', 'kettles', (r) => Number(r.keywordScore) > 0 && r.textScore === 0],
  [
    'semantic',
    'boiling water',
    (r) => Number(r.vecScore) > 0 && r.textScore === 0 && r.keywordScore === 0,
  ],
]

const names = (rows: { content: unknown }[]) =>
  rows.map((r) => (r.content as { name: string }).name).sort()

// Runs against a real Postgres: the unit tests only see the compiled text.
;(RUN && DATABASE_URL ? describe : describe.skip)('E2E: hybrid search with a filter', () => {
  const projectId = `e2e-hybrid-filter-${Date.now()}`
  const ceilingProjectId = `${projectId}-ceiling`
  let db: Awaited<ReturnType<typeof openDatabase>>

  beforeAll(async () => {
    db = await openDatabase({ connectionString: DATABASE_URL, logLevel: 'warn' })
    for (const content of ROWS) {
      await db.addEntity({ projectId, type: 'item', content: { ...content, note: NOTE } })
    }
    await db.addEntity({
      projectId: ceilingProjectId,
      type: 'item',
      content: { name: 'decoy', kind: 'decoy', note: 'kettles kettles kettles boiling water' },
    })
    await db.addEntity({
      projectId: ceilingProjectId,
      type: 'item',
      content: { name: 'target', kind: 'target', note: 'one rusty kettle on a shelf' },
    })
  })

  afterAll(async () => {
    try {
      await db.clearEntities({ projectIds: [projectId, ceilingProjectId] })
    } finally {
      await db.close()
    }
  })

  describe.each(LANES)('%s lane', (_lane, query, hitByLane) => {
    it.each(OPERATORS)('honours %s', async (_op, where, expected) => {
      const rows = await db.searchEntities({ query, projectIds: [projectId], where, limit: 50 })
      expect(names(rows)).toEqual(expected)
      expect(rows.filter((r) => !hitByLane(r))).toEqual([])
    })

    it('finds every row without a filter', async () => {
      const rows = await db.searchEntities({ query, projectIds: [projectId], limit: 50 })
      expect(rows).toHaveLength(ROWS.length)
      expect(rows.filter((r) => !hitByLane(r))).toEqual([])
    })

    it('scores and orders a filtered search exactly as the stored function does', async () => {
      const where: EntityFilter = { field: 'kind', op: '=', value: 'pot' }
      const filtered = await db.searchEntities({ query, projectIds: [projectId], where, limit: 50 })
      const viaIds = await db.searchEntities({
        query,
        projectIds: [projectId],
        ids: filtered.map((r) => r.id),
        limit: 50,
      })
      expect(filtered.length).toBeGreaterThan(1)
      expect(filtered).toEqual(viaIds)
    })

    it('combines a filter with the type and project restrictions', async () => {
      const where: EntityFilter = { field: 'kind', op: '=', value: 'mug' }
      const rows = await db.searchEntities({
        query,
        projectIds: [projectId],
        types: ['other'],
        where,
        limit: 50,
      })
      expect(rows).toEqual([])
    })
  })

  describe.each([
    ['full-text', 'kettles'],
    ['semantic', 'boiling water'],
  ])('%s lane candidate ceiling', (_lane, query) => {
    it('fills the ceiling from filtered rows, not with rows the filter removes', async () => {
      const search = { query, projectIds: [ceilingProjectId], candidateLimit: 1, limit: 5 }
      const unfiltered = await db.searchEntities(search)
      const filtered = await db.searchEntities({
        ...search,
        where: { field: 'kind', op: '=', value: 'target' },
      })
      const unfilteredTarget = unfiltered.find((r) => names([r])[0] === 'target')
      expect(names(filtered)).toEqual(['target'])
      expect(filtered[0].totalScore).toBeGreaterThan(unfilteredTarget!.totalScore)
    })
  })

  it('treats a hostile value as data', async () => {
    const rows = await db.searchEntities({
      query: 'kettles',
      projectIds: [projectId],
      where: { field: 'kind', op: '=', value: `'; DROP TABLE entities; --` },
    })
    expect(rows).toEqual([])
    expect(await db.countEntities(undefined, { projectIds: [projectId] })).toBe(ROWS.length)
  })

  it('treats a hostile prefix item as data', async () => {
    const rows = await db.searchEntities({
      query: 'kettles',
      projectIds: [projectId],
      where: { field: 'categoryPaths', op: 'hasPrefix', value: [`x") || true`] },
    })
    expect(rows).toEqual([])
  })

  it('filters matchEntities and countEntities by hasPrefix too', async () => {
    const options = { projectIds: [projectId], where: PREFIX, limit: 50 }
    expect(names(await db.matchEntities(undefined, options))).toEqual(['alpha', 'beta'])
    expect(await db.countEntities(undefined, options)).toBe(2)
  })
})

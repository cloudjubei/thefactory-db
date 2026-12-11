import Docker from 'dockerode'
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

import { createDatabase, ProjectIdRenameConflictError } from '../../src/index'
import type { DatabaseHandle } from '../../src/runtime'

vi.mock('../../src/utils/embeddings', () => {
  const makeVec = () => new Float32Array(Array.from({ length: 384 }, () => 0.01))
  return {
    createLocalEmbeddingProvider: vi.fn(async () => ({
      name: 'mock-embeddings',
      dimension: 384,
      embed: vi.fn(async () => makeVec()),
      embedBatch: vi.fn(async (texts: string[]) => texts.map(() => makeVec())),
      close: vi.fn(async () => {}),
    })),
  }
})

const RUN = process.env.RUN_E2E === '1'
const DATABASE_SERVER_URL = process.env.DATABASE_SERVER_URL || ''

async function dockerAvailable(): Promise<boolean> {
  try {
    await new Docker().ping()
    return true
  } catch {
    return false
  }
}

const AVAILABLE = RUN && (DATABASE_SERVER_URL !== '' || (await dockerAvailable()))

const FROM = 'old_proj'
const TO = 'new-proj'
const OTHER = 'neighbour'

;(AVAILABLE ? describe : describe.skip)('E2E: renameProjectId (isolated temp database)', () => {
  let handle: DatabaseHandle

  const db = () => handle.client
  const sql = async <T>(text: string, params: unknown[] = []) =>
    (await db().raw().query(text, params)).rows as T[]
  const countsByProject = async () =>
    sql<{ table: string; projectId: string; n: number }>(
      `SELECT 'entities' AS "table", project_id AS "projectId", count(*)::int AS n FROM entities GROUP BY 2
       UNION ALL SELECT 'documents', project_id, count(*)::int FROM documents GROUP BY 2
       UNION ALL SELECT 'document_chunks', project_id, count(*)::int FROM document_chunks GROUP BY 2
       ORDER BY 1, 2`,
    )
  const contentOf = async (id: string) =>
    (
      await sql<{ content: Record<string, unknown> }>(
        `SELECT content FROM entities WHERE id = $1`,
        [id],
      )
    )[0].content

  const rowOf = async (id: string) =>
    (
      await sql<{ contentString: string; updatedAt: string }>(
        `SELECT content_string AS "contentString", updated_at::text AS "updatedAt" FROM entities WHERE id = $1`,
        [id],
      )
    )[0]
  const documentUpdatedAt = async (src: string) =>
    (
      await sql<{ updatedAt: string }>(
        `SELECT updated_at::text AS "updatedAt" FROM documents WHERE src = $1 AND project_id <> $2`,
        [src, OTHER],
      )
    )[0].updatedAt
  const snapshot = async () =>
    sql<{
      id: string
      projectId: string
      content: unknown
      contentString: string
      updatedAt: string
    }>(
      `SELECT id, project_id AS "projectId", content, content_string AS "contentString", updated_at::text AS "updatedAt"
       FROM entities ORDER BY id`,
    )

  const ids: Record<string, string> = {}

  async function seed() {
    await sql('TRUNCATE entities, document_chunks, documents')
    const entity = async (
      key: string,
      projectId: string,
      content: Record<string, unknown>,
      externalKey?: string,
    ) => {
      const e = await db().addEntity({
        projectId,
        type: 'cost',
        content,
        shouldEmbed: false,
        externalKey,
      })
      ids[key] = e.id
    }
    await entity('rootSlash', FROM, { chatKey: `/projects/${FROM}`, usd: 1 })
    await entity('deepSlash', FROM, { chatKey: `/projects/${FROM}/chats/a/b`, usd: 2 })
    await entity('noSlash', FROM, { chatKey: `projects/${FROM}/x`, scope: FROM })
    await entity('noSlashRoot', FROM, { chatKey: `projects/${FROM}` })
    await entity('lookalike', FROM, { chatKey: `/projects/${FROM}x/`, scope: `${FROM}x` })
    await entity('embedded', FROM, { chatKey: `x/projects/${FROM}/y`, nested: { scope: FROM } })
    await entity('nonString', FROM, { chatKey: { path: `/projects/${FROM}` }, scope: 7 })
    await entity('keyed', FROM, { title: 'story' }, 'story-1')
    await entity('ledger', FROM, {
      chatKeys: [
        'all',
        `/projects/${FROM}`,
        `/projects/${FROM}x`,
        `/projects/${FROM}/stories/s/agents/r`,
      ],
      pendingChatKeys: [`/projects/${FROM}/stories/s/agents/r`],
      settlingChatKeys: [],
      chatContext: { projectId: FROM, storyId: 's', agentRunId: 'r' },
      usd: 3,
    })
    await entity('olderLedger', FROM, { chatContext: { chatKey: `/projects/${FROM}` }, usd: 4 })
    await entity('neighbourRef', OTHER, { chatKey: `/projects/${FROM}/chats/z`, scope: FROM })
    await db().upsertDocuments([
      {
        projectId: FROM,
        type: 'md',
        src: 'README.md',
        name: 'README.md',
        content: '# Readme\n\nIntro text.',
      },
      {
        projectId: FROM,
        type: 'ts',
        src: 'src/a.ts',
        name: 'a.ts',
        content: 'export function a() {\n  return 1\n}\n\nexport function b() {\n  return 2\n}\n',
      },
      {
        projectId: OTHER,
        type: 'md',
        src: 'README.md',
        name: 'README.md',
        content: 'Neighbour readme.',
      },
    ])
  }

  beforeAll(async () => {
    handle = await createDatabase(
      DATABASE_SERVER_URL
        ? { connectionString: DATABASE_SERVER_URL, logLevel: 'error' }
        : { logLevel: 'error' },
    )
  }, 120_000)

  afterAll(async () => {
    await handle?.destroy()
  })

  it('dryRun counts what would move and writes nothing', async () => {
    await seed()
    const before = await countsByProject()
    const chunksUnderFrom = before.find(
      (r) => r.table === 'document_chunks' && r.projectId === FROM,
    )?.n

    const counts = await db().renameProjectId({ fromId: FROM, toId: TO, dryRun: true })

    expect(counts).toEqual({
      entities: 10,
      documents: 2,
      documentChunks: chunksUnderFrom,
      contentKeysRewritten: 10,
      conflicts: [],
    })
    expect(chunksUnderFrom).toBeGreaterThan(0)
    expect(await countsByProject()).toEqual(before)
    expect(await contentOf(ids.rootSlash)).toEqual({ chatKey: `/projects/${FROM}`, usd: 1 })
  })

  it('moves all three tables and rewrites only exact chatKey prefixes and scopes', async () => {
    await seed()
    const before = await countsByProject()
    const kept = await rowOf(ids.rootSlash)
    const keptLedger = await rowOf(ids.ledger)
    const keptLookalike = await rowOf(ids.lookalike)
    const keptDocument = await documentUpdatedAt('src/a.ts')
    const chunks = before.find((r) => r.table === 'document_chunks' && r.projectId === FROM)!.n

    const counts = await db().renameProjectId({ fromId: FROM, toId: TO })

    expect(counts).toEqual({
      entities: 10,
      documents: 2,
      documentChunks: chunks,
      contentKeysRewritten: 10,
      conflicts: [],
    })
    expect(await countsByProject()).toEqual([
      {
        table: 'document_chunks',
        projectId: OTHER,
        n: before.find((r) => r.table === 'document_chunks' && r.projectId === OTHER)!.n,
      },
      { table: 'document_chunks', projectId: TO, n: chunks },
      { table: 'documents', projectId: OTHER, n: 1 },
      { table: 'documents', projectId: TO, n: 2 },
      { table: 'entities', projectId: OTHER, n: 1 },
      { table: 'entities', projectId: TO, n: 10 },
    ])

    expect(await contentOf(ids.rootSlash)).toEqual({ chatKey: `/projects/${TO}`, usd: 1 })
    expect(await contentOf(ids.deepSlash)).toEqual({ chatKey: `/projects/${TO}/chats/a/b`, usd: 2 })
    expect(await contentOf(ids.noSlash)).toEqual({ chatKey: `projects/${TO}/x`, scope: TO })
    expect(await contentOf(ids.noSlashRoot)).toEqual({ chatKey: `projects/${TO}` })
    expect(await contentOf(ids.lookalike)).toEqual({
      chatKey: `/projects/${FROM}x/`,
      scope: `${FROM}x`,
    })
    expect(await contentOf(ids.embedded)).toEqual({
      chatKey: `x/projects/${FROM}/y`,
      nested: { scope: FROM },
    })
    expect(await contentOf(ids.nonString)).toEqual({
      chatKey: { path: `/projects/${FROM}` },
      scope: 7,
    })
    expect(await contentOf(ids.neighbourRef)).toEqual({
      chatKey: `/projects/${FROM}/chats/z`,
      scope: FROM,
    })

    expect(await contentOf(ids.ledger)).toEqual({
      chatKeys: [
        'all',
        `/projects/${TO}`,
        `/projects/${FROM}x`,
        `/projects/${TO}/stories/s/agents/r`,
      ],
      pendingChatKeys: [`/projects/${TO}/stories/s/agents/r`],
      settlingChatKeys: [],
      chatContext: { projectId: TO, storyId: 's', agentRunId: 'r' },
      usd: 3,
    })
    expect(await contentOf(ids.olderLedger)).toEqual({
      chatContext: { chatKey: `/projects/${TO}` },
      usd: 4,
    })

    expect(await rowOf(ids.rootSlash)).toEqual({
      contentString: `/projects/${TO} 1`,
      updatedAt: kept.updatedAt,
    })
    expect(await rowOf(ids.ledger)).toEqual({
      contentString: `r ${TO} s all /projects/${TO} /projects/${FROM}x /projects/${TO}/stories/s/agents/r /projects/${TO}/stories/s/agents/r 3`,
      updatedAt: keptLedger.updatedAt,
    })
    expect(await rowOf(ids.lookalike)).toEqual(keptLookalike)
    expect(await documentUpdatedAt('src/a.ts')).toBe(keptDocument)
    expect(
      await db().searchEntitiesForExact({ needles: `/projects/${TO}/stories`, projectIds: [TO] }),
    ).toEqual([ids.ledger])
    expect((await db().getEntityByExternalKey(TO, 'cost', 'story-1'))?.id).toBe(ids.keyed)
    expect((await db().getDocumentBySrc(TO, 'src/a.ts'))?.projectId).toBe(TO)
    const hits = await db().searchDocuments({ query: 'function', projectIds: [TO], limit: 5 })
    expect(hits.map((h) => h.src)).toContain('src/a.ts')
  })

  it('a re-run gives zero counts and changes nothing', async () => {
    await seed()
    await db().renameProjectId({ fromId: FROM, toId: TO })
    const before = await countsByProject()
    const rows = await snapshot()

    const counts = await db().renameProjectId({ fromId: FROM, toId: TO })

    expect(counts).toEqual({
      entities: 0,
      documents: 0,
      documentChunks: 0,
      contentKeysRewritten: 0,
      conflicts: [],
    })
    expect(await countsByProject()).toEqual(before)
    expect(await snapshot()).toEqual(rows)
    expect(rows.filter((r) => r.projectId === TO)).toHaveLength(10)
  })

  it('a conflict throws, lists both kinds of key, and changes nothing', async () => {
    await seed()
    await db().addDocument({
      projectId: TO,
      type: 'md',
      src: 'README.md',
      name: 'README.md',
      content: 'taken',
    })
    await db().addEntity({
      projectId: TO,
      type: 'cost',
      content: { taken: true },
      shouldEmbed: false,
      externalKey: 'story-1',
    })
    await db().addEntity({
      projectId: TO,
      type: 'other',
      content: {},
      shouldEmbed: false,
      externalKey: 'story-2',
    })
    const before = await countsByProject()
    const expected = [
      { table: 'documents', src: 'README.md' },
      { table: 'entities', type: 'cost', externalKey: 'story-1' },
    ]

    const preview = await db().renameProjectId({ fromId: FROM, toId: TO, dryRun: true })
    expect(preview.conflicts).toEqual(expected)

    const error = await db()
      .renameProjectId({ fromId: FROM, toId: TO })
      .catch((e) => e)
    expect(error).toBeInstanceOf(ProjectIdRenameConflictError)
    expect(error.conflicts).toEqual(expected)
    expect(await countsByProject()).toEqual(before)
    expect(await contentOf(ids.rootSlash)).toEqual({ chatKey: `/projects/${FROM}`, usd: 1 })
  })
})

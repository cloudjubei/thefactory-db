import { describe, it, expect } from 'vitest'

import { setupUnitTestMocks } from '../utils/unitTestMocks'

import { openDatabase } from '../../src/index'

describe('Entities.upsertEntity', () => {
  const { mockDbClient, mockEmbeddingProvider } = setupUnitTestMocks()

  it('embeds + passes all eight positional params including externalKey', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const input = { projectId: 'p1', type: 'stock-quote', content: { v: 1 }, externalKey: 'AAPL' }
    const expected = { ...input, id: '123' }
    mockDbClient.query.mockResolvedValue({ rows: [expected] })

    const result = await db.upsertEntity(input as any)

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith(JSON.stringify({ v: 1 }))
    expect(mockDbClient.query).toHaveBeenCalledWith('FAKE_SQL', [
      'p1',
      'stock-quote',
      { v: 1 },
      true,
      JSON.stringify({ v: 1 }),
      '[0.1,0.2,0.3]',
      null,
      'AAPL',
    ])
    expect(result).toEqual(expected)
  })

  it('skips embedding when shouldEmbed is false and passes a null externalKey for keyless input', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const input = { projectId: 'p1', type: 't', content: { v: 1 }, shouldEmbed: false }
    mockDbClient.query.mockResolvedValue({ rows: [{ ...input, id: '1' }] })

    await db.upsertEntity(input as any)

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    const params = mockDbClient.query.mock.calls.at(-1)![1]
    expect(params[5]).toBeNull() // embedding literal
    expect(params[7]).toBeNull() // externalKey
  })

  it('computes the vector from embedText and leaves content_string to the content', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [{ id: '1' }] })

    const content = { gallery: ['https://a.example/1.png'], summary: 'What it is' }

    await db.upsertEntity({ projectId: 'p1', type: 't', content, embedText: 'What it is' })

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledTimes(1)
    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith('What it is')
    const params = mockDbClient.query.mock.calls.at(-1)![1]
    expect(params[4]).toBe(JSON.stringify(content))
    expect(params).toHaveLength(8)
  })

  it('does not embed embedText when shouldEmbed is false', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [{ id: '1' }] })

    await db.upsertEntity({
      projectId: 'p1',
      type: 't',
      content: { v: 1 },
      embedText: 'unused',
      shouldEmbed: false,
    })

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
  })

  it('refuses an embedText that is not a string', async () => {
    const db = await openDatabase({ connectionString: 'test' })

    await expect(
      db.upsertEntity({ projectId: 'p1', type: 't', content: {}, embedText: 7 } as any),
    ).rejects.toThrow('EntityInput.embedText must be a string if provided')
  })

  it('strips U+0000 from content + metadata before the DB write (Postgres rejects null bytes)', async () => {
    const NUL = String.fromCharCode(0)
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [{ id: '1' }] })

    await db.upsertEntity({
      projectId: 'p1',
      type: 'knowledge-analysis',
      externalKey: 'thefactory-tools',
      content: { label: 'tf' + NUL + 'tools', levels: [{ name: 'a' + NUL }] },
      metadata: { note: 'x' + NUL + 'y' },
    } as any)

    const params = mockDbClient.query.mock.calls.at(-1)![1]
    expect(params[2]).toEqual({ label: 'tftools', levels: [{ name: 'a' }] }) // jsonb content
    expect(params[6]).toEqual({ note: 'xy' }) // metadata
    expect(JSON.stringify([params[2], params[4], params[6]])).not.toContain('\\u0000')
  })
})

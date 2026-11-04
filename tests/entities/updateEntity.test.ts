import { describe, it, expect } from 'vitest'

import { setupUnitTestMocks } from '../utils/unitTestMocks'

import { openDatabase } from '../../src/index'

describe('Entities.updateEntity', () => {
  const { mockDbClient, mockLogger, mockEmbeddingProvider } = setupUnitTestMocks()

  it('should update an existing entity (including embedding when content is provided)', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    const patch = { content: { a: 2 } }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] }) // get by id
      .mockResolvedValueOnce({ rows: [updated] }) // update

    const result = await db.updateEntity('123', patch as any)

    expect(mockDbClient.query).toHaveBeenNthCalledWith(1, 'FAKE_SQL', ['123'])
    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith(JSON.stringify({ a: 2 }))
    expect(mockDbClient.query).toHaveBeenNthCalledWith(2, 'FAKE_SQL', [
      '123',
      null,
      { a: 2 },
      null,
      JSON.stringify({ a: 2 }),
      '[0.1,0.2,0.3]',
      null,
    ])
    expect(result).toEqual(updated)
  })

  it('strips U+0000 from patched content + metadata before the DB write (Postgres rejects null bytes)', async () => {
    const NUL = String.fromCharCode(0)
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] }) // get by id
      .mockResolvedValueOnce({ rows: [existing] }) // update

    await db.updateEntity('123', {
      content: { a: 'he' + NUL + 'llo' },
      metadata: { m: 'x' + NUL },
    } as any)

    const params = mockDbClient.query.mock.calls.at(-1)![1]
    expect(params[2]).toEqual({ a: 'hello' }) // newContent
    expect(params[6]).toEqual({ m: 'x' }) // metadata
    expect(JSON.stringify([params[2], params[4], params[6]])).not.toContain('\\u0000')
  })

  it('computes the vector from embedText when content is patched, content_string from the content', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [existing] })

    await db.updateEntity('123', { content: { a: 'stored' }, embedText: 'read' })

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledTimes(1)
    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith('read')
    expect(mockDbClient.query).toHaveBeenLastCalledWith('FAKE_SQL', [
      '123',
      null,
      { a: 'stored' },
      null,
      JSON.stringify({ a: 'stored' }),
      '[0.1,0.2,0.3]',
      null,
    ])
  })

  it('computes the vector from embedText when shouldEmbed flips false→true with no content change', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 'stored' }, shouldEmbed: false }
    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [existing] })

    await db.updateEntity('123', { shouldEmbed: true, embedText: 'read' })

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith('read')
    expect(mockDbClient.query.mock.calls.at(-1)![1][4]).toBeNull()
  })

  it('does not embed embedText on a patch that computes no vector', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [existing] })

    await db.updateEntity('123', { metadata: { m: 1 }, embedText: 'read' })

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    expect(mockDbClient.query.mock.calls.at(-1)![1][5]).toBeNull()
  })

  it('refuses an embedText that is not a string', async () => {
    const db = await openDatabase({ connectionString: 'test' })

    await expect(db.updateEntity('123', { embedText: null } as any)).rejects.toThrow(
      'EntityPatch.embedText must be a string if provided',
    )
  })

  it('should return undefined if entity does not exist', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    mockDbClient.query.mockResolvedValue({ rows: [] })

    const result = await db.updateEntity('123', { content: { a: 2 } } as any)
    expect(result).toBeUndefined()
    expect(mockDbClient.query).toHaveBeenCalledTimes(1)
  })

  it('should update without changing embedding if content is not provided', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    const patch = { type: 'New Type' }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [updated] })

    const result = await db.updateEntity('123', patch as any)

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    expect(mockDbClient.query).toHaveBeenNthCalledWith(2, 'FAKE_SQL', [
      '123',
      'New Type',
      null,
      null,
      null,
      null,
      null,
    ])
    expect(result).toEqual(updated)
  })

  it('should clear embedding if shouldEmbed is updated to false', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    const patch = { shouldEmbed: false }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [updated] })

    const result = await db.updateEntity('123', patch as any)

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    expect(mockDbClient.query).toHaveBeenNthCalledWith(2, 'FAKE_SQL', [
      '123',
      null,
      null,
      false,
      null,
      null,
      null,
    ])
    expect(result).toEqual(updated)
  })

  it('should return undefined if update returns no rows', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    const patch = { content: { a: 2 } }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [] })

    const result = await db.updateEntity('123', patch as any)
    expect(result).toBeUndefined()
    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('should re-embed existing content when shouldEmbed flips false→true with no content change', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: false }
    const patch = { shouldEmbed: true }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [updated] })

    const result = await db.updateEntity('123', patch as any)

    expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith(JSON.stringify({ a: 1 }))
    expect(mockDbClient.query).toHaveBeenNthCalledWith(2, 'FAKE_SQL', [
      '123',
      null,
      null,
      true,
      null,
      '[0.1,0.2,0.3]',
      null,
    ])
    expect(result).toEqual(updated)
  })

  it('should not re-embed when shouldEmbed stays true with no content change', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: true }
    const patch = { shouldEmbed: true }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [updated] })

    await db.updateEntity('123', patch as any)

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
  })

  it('should not embed when content is patched but effective shouldEmbed is false', async () => {
    const db = await openDatabase({ connectionString: 'test' })
    const existing = { id: '123', content: { a: 1 }, shouldEmbed: false }
    const patch = { content: { a: 2 } }
    const updated = { ...existing, ...patch }

    mockDbClient.query
      .mockResolvedValueOnce({ rows: [existing] })
      .mockResolvedValueOnce({ rows: [updated] })

    await db.updateEntity('123', patch as any)

    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled()
    expect(mockDbClient.query).toHaveBeenNthCalledWith(2, 'FAKE_SQL', [
      '123',
      null,
      { a: 2 },
      null,
      JSON.stringify({ a: 2 }),
      null,
      null,
    ])
  })
})

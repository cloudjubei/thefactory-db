import type { DB } from '../connection.js'
import { resolveCandidateLimit, SQL } from '../sql.js'
import type {
  Logger,
  Entity,
  EntityInput,
  EntityPatch,
  EntitySort,
  EntityWithScore,
  MatchParams,
  SearchEntitiesForExactArgs,
  SearchEntitiesForKeywordsArgs,
  SearchParams,
} from '../types.js'
import type { EmbeddingProvider } from '../utils/embeddings.js'
import { stringifyJsonValues, stripNullChars } from '../utils/json.js'
import { prepareQuery, toTokens, toVectorLiteral } from '../utils.js'
import {
  assertEntityInput,
  assertEntityPatch,
  assertMatchParams,
  assertSearchEntitiesForExactArgs,
  assertSearchEntitiesForKeywordsArgs,
  assertSearchParams,
} from '../validation.js'

import {
  buildEntityCountQuery,
  buildEntityMatchQuery,
  buildEntitySearchQuery,
  buildEntitySortIndexSql,
  ENTITY_INDEX_STATE_SQL,
} from './entityQuery.js'

export function createEntityApi({
  db,
  logger,
  embeddingProvider,
}: {
  db: DB
  logger: Logger
  embeddingProvider: EmbeddingProvider
}) {
  async function addEntity(e: EntityInput): Promise<Entity> {
    assertEntityInput(e)
    logger.debug('addEntity', { projectId: e.projectId, type: e.type })
    // Postgres jsonb/text reject U+0000; strip it from content + metadata before they hit the columns.
    const content = stripNullChars(e.content)
    const metadata = e.metadata != null ? stripNullChars(e.metadata) : null
    const stringContent = stringifyJsonValues(content)
    const shouldEmbed = e.shouldEmbed ?? true
    const embedding = shouldEmbed
      ? await embeddingProvider.embed(e.embedText ?? stringContent)
      : null
    const embeddingLiteral = embedding ? toVectorLiteral(embedding) : null

    const out = await db.query(SQL.insertEntity, [
      e.projectId,
      e.type,
      content,
      shouldEmbed,
      stringContent,
      embeddingLiteral,
      metadata,
      e.externalKey ?? null,
    ])
    return out.rows[0]
  }

  async function upsertEntity(e: EntityInput): Promise<Entity> {
    assertEntityInput(e)
    logger.debug('upsertEntity', { projectId: e.projectId, type: e.type })
    // Postgres jsonb/text reject U+0000; strip it from content + metadata before they hit the columns.
    const content = stripNullChars(e.content)
    const metadata = e.metadata != null ? stripNullChars(e.metadata) : null
    const stringContent = stringifyJsonValues(content)
    const shouldEmbed = e.shouldEmbed ?? true
    const embedding = shouldEmbed
      ? await embeddingProvider.embed(e.embedText ?? stringContent)
      : null
    const embeddingLiteral = embedding ? toVectorLiteral(embedding) : null

    const out = await db.query(SQL.upsertEntity, [
      e.projectId,
      e.type,
      content,
      shouldEmbed,
      stringContent,
      embeddingLiteral,
      metadata,
      e.externalKey ?? null,
    ])
    return out.rows[0]
  }

  async function getEntityById(id: string): Promise<Entity | undefined> {
    logger.debug('getEntityById', { id })
    const r = await db.query(SQL.getEntityById, [id])
    const row = r.rows[0]
    if (!row) return undefined
    return row
  }

  async function getEntityByExternalKey(
    projectId: string,
    type: string,
    externalKey: string,
  ): Promise<Entity | undefined> {
    logger.debug('getEntityByExternalKey', { projectId, type })
    const r = await db.query(SQL.getEntityByExternalKey, [projectId, type, externalKey])
    const row = r.rows[0]
    if (!row) return undefined
    return row
  }

  async function updateEntity(id: string, patch: EntityPatch): Promise<Entity | undefined> {
    assertEntityPatch(patch)
    logger.debug('updateEntity', { id, keys: Object.keys(patch) })
    const exists = await getEntityById(id)
    if (!exists) return

    let embeddingLiteral = null
    let newContent = null
    let newContentString = null
    const shouldEmbed = patch.shouldEmbed

    if (patch.content !== undefined) {
      // Postgres jsonb/text reject U+0000; strip it before the content hits the columns.
      newContent = stripNullChars(patch.content)
      newContentString = stringifyJsonValues(newContent)

      const effectiveShouldEmbed = shouldEmbed ?? exists.shouldEmbed
      if (effectiveShouldEmbed) {
        const emb = await embeddingProvider.embed(patch.embedText ?? newContentString)
        embeddingLiteral = toVectorLiteral(emb)
      }
    } else {
      // Content didn't change.
      // If shouldEmbed changed to true, we need to embed the EXISTING content.
      if (shouldEmbed === true && exists.shouldEmbed === false) {
        // We need to re-embed existing content
        const contentStr = patch.embedText ?? stringifyJsonValues(exists.content)
        const emb = await embeddingProvider.embed(contentStr)
        embeddingLiteral = toVectorLiteral(emb)
      }
      // If shouldEmbed changed to false, embeddingLiteral is null (default) and SQL handles clearing it.
    }

    const r = await db.query(SQL.updateEntity, [
      id,
      patch.type ?? null,
      newContent,
      shouldEmbed ?? null,
      newContentString,
      embeddingLiteral,
      patch.metadata != null ? stripNullChars(patch.metadata) : null,
    ])
    const row = r.rows[0]
    if (!row) return undefined
    return row
  }

  async function deleteEntity(id: string): Promise<boolean> {
    logger.debug('deleteEntity', { id })
    const r = await db.query(SQL.deleteEntity, [id])
    return (r.rowCount ?? 0) > 0
  }

  async function searchEntities(params: SearchParams): Promise<EntityWithScore[]> {
    assertSearchParams(params)
    logger.debug('searchEntities', params)
    const rawQuery = params.query.trim()
    if (rawQuery.length === 0) return []

    const query = prepareQuery(rawQuery)
    const qvecArr = await embeddingProvider.embed(query)
    const qvec = toVectorLiteral(qvecArr)
    const textWeight = Math.min(1, Math.max(0, params.textWeight ?? 0.5)) / 2
    const keywordWeight = textWeight
    const semWeight = 1 - (textWeight + keywordWeight)
    const limit = Math.max(1, params.limit ?? 20)

    const filter: { types?: string[]; ids?: string[]; projectIds?: string[] } = {}
    if (params.types && params.types.length > 0) filter.types = params.types
    if (params.ids && params.ids.length > 0) filter.ids = params.ids
    if (params.projectIds && params.projectIds.length > 0) filter.projectIds = params.projectIds

    const binds = [
      query,
      qvec,
      limit,
      Object.keys(filter).length ? JSON.stringify(filter) : JSON.stringify({}),
      textWeight,
      keywordWeight,
      semWeight,
      50,
      resolveCandidateLimit(params.candidateLimit),
    ]
    if (params.where) {
      const built = buildEntitySearchQuery(binds, params.where)
      const r = await db.query(built.text, built.params)
      return r.rows
    }
    const r = await db.query(SQL.searchEntitiesQuery, binds)
    return r.rows
  }

  async function matchEntities(
    criteria: Record<string, unknown> | undefined,
    options?: MatchParams,
  ): Promise<Entity[]> {
    assertMatchParams(options)
    logger.debug('matchEntities', {
      criteria,
      options,
    })

    // The composable filter / content-field ordering / offset / projection path compiles dynamic SQL;
    // the plain type/id/projectId path keeps the static query (and its null-criteria index optimisation).
    // `omit` must force the dynamic path too — otherwise the static SELECT reads full content off the
    // socket and the omit is silently lost (the heavy-jsonb OOM).
    if (options && (options.where || options.orderBy || options.offset || options.omit?.length)) {
      const built = buildEntityMatchQuery(criteria, options)
      const r = await db.query(built.text, built.params)
      return r.rows
    }

    const filter: { types?: string[]; ids?: string[]; projectIds?: string[] } = {}
    if (options?.types && options.types.length > 0) filter.types = options.types
    if (options?.ids && options.ids.length > 0) filter.ids = options.ids
    if (options?.projectIds && options.projectIds.length > 0) filter.projectIds = options.projectIds

    // When the caller has no criteria, pass NULL for $1 so the SQL skips the
    // `content @> $1::jsonb` predicate entirely. `'{}'` is semantically a
    // no-op but still forces a per-row jsonb evaluation; on large projects
    // that's the difference between a sort-on-millions and an index walk.
    const hasCriteria =
      criteria !== undefined &&
      criteria !== null &&
      typeof criteria === 'object' &&
      Object.keys(criteria).length > 0

    const limit = Math.max(1, options?.limit ?? 20)
    const r = await db.query(SQL.matchEntities, [
      hasCriteria ? JSON.stringify(criteria) : null,
      Object.keys(filter).length ? JSON.stringify(filter) : null,
      limit,
    ])
    return r.rows
  }

  async function countEntities(
    criteria: Record<string, unknown> | undefined,
    options?: MatchParams,
  ): Promise<number> {
    assertMatchParams(options)
    logger.debug('countEntities', { criteria, options })
    const built = buildEntityCountQuery(criteria, options)
    const r = await db.query(built.text, built.params)
    return Number(r.rows?.[0]?.count ?? 0)
  }

  async function clearEntities(filter: { projectIds: string[]; types?: string[] }): Promise<void> {
    if (!filter?.projectIds || filter.projectIds.length === 0) {
      throw new Error('clearEntities: projectIds is required and must be non-empty')
    }
    const projectIds = filter.projectIds
    const types = filter.types && filter.types.length > 0 ? filter.types : undefined
    logger.debug('clearEntities', { projectIds: projectIds.length, types: types?.length || 0 })
    if (types) {
      await db.query(SQL.clearEntitiesByProjectAndType, [projectIds, types])
    } else {
      await db.query(SQL.clearEntitiesByProject, [projectIds])
    }
  }

  async function searchEntitiesForKeywords(args: SearchEntitiesForKeywordsArgs): Promise<string[]> {
    assertSearchEntitiesForKeywordsArgs(args)
    logger.debug('searchEntitiesForKeywords', {
      projectIdsCount: args.projectIds.length,
      matchMode: args.matchMode,
      typesCount: args.types?.length ?? 0,
      limit: args.limit,
    })

    const tokens = toTokens(args.keywords)
    if (tokens.length === 0) return []
    const matchMode = args.matchMode ?? 'any'
    const limit = Math.max(1, args.limit ?? 20)
    const r = await db.query(SQL.searchEntitiesForKeywords, [
      args.projectIds,
      tokens,
      matchMode,
      args.types && args.types.length > 0 ? args.types : null,
      limit,
    ])
    return ((r.rows ?? []) as Array<{ id: string }>).map((x) => x.id)
  }

  async function searchEntitiesForExact(args: SearchEntitiesForExactArgs): Promise<string[]> {
    assertSearchEntitiesForExactArgs(args)
    logger.debug('searchEntitiesForExact', {
      projectIdsCount: args.projectIds.length,
      matchMode: args.matchMode,
      caseSensitive: args.caseSensitive,
      typesCount: args.types?.length ?? 0,
      limit: args.limit,
    })

    const tokens = toTokens(args.needles)
    if (tokens.length === 0) return []
    const matchMode = args.matchMode ?? 'any'
    const caseSensitive = args.caseSensitive ?? true
    const limit = Math.max(1, args.limit ?? 20)
    const r = await db.query(SQL.searchEntitiesForExact, [
      args.projectIds,
      tokens,
      matchMode,
      caseSensitive,
      args.types && args.types.length > 0 ? args.types : null,
      limit,
    ])
    return ((r.rows ?? []) as Array<{ id: string }>).map((x) => x.id)
  }

  async function ensureEntitySortIndex(type: string, sort: EntitySort): Promise<void> {
    const index = buildEntitySortIndexSql(type, sort)
    const r = await db.query(ENTITY_INDEX_STATE_SQL, [index.name])
    const state = (r.rows as Array<{ valid: boolean }>)[0]
    if (state?.valid) return
    logger.info('ensureEntitySortIndex', {
      type,
      field: sort.field,
      name: index.name,
      rebuild: !!state,
    })
    await db.query(state ? index.reindex : index.create)
  }

  return {
    addEntity,
    upsertEntity,
    getEntityById,
    getEntityByExternalKey,
    updateEntity,
    deleteEntity,
    searchEntities,
    matchEntities,
    countEntities,
    clearEntities,
    ensureEntitySortIndex,
    searchEntitiesForKeywords,
    searchEntitiesForExact,
  }
}

// Runtime validation helpers for public API inputs

import {
  MatchParams,
  SearchEntitiesForKeywordsArgs,
  SearchEntitiesForExactArgs,
  SearchParams,
  SearchDocumentsForExactArgs,
  SearchDocumentsForKeywordsArgs,
  SearchDocumentsForPathsArgs,
} from './types'

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function assertString(v: unknown, name: string): void {
  if (typeof v !== 'string') {
    throw new TypeError(`${name} must be a string`)
  }
}

function assertOptionalString(v: unknown, name: string): void {
  if (v !== undefined && typeof v !== 'string') {
    throw new TypeError(`${name} must be a string if provided`)
  }
}

function assertOptionalInt(v: unknown, name: string): void {
  if (v !== undefined && !Number.isInteger(v)) {
    throw new TypeError(`${name} must be an integer if provided`)
  }
}

function assertStringOrStringArray(v: unknown, name: string): void {
  const ok = typeof v === 'string' || isStringArray(v)
  if (!ok) throw new TypeError(`${name} must be a string or an array of strings`)
}

function assertMatchMode(v: unknown, name: string): void {
  if (v === undefined) return
  if (v !== 'any' && v !== 'all') {
    throw new TypeError(`${name} must be 'any' or 'all' if provided`)
  }
}

export function assertDocumentInput(input: unknown): void {
  if (!isRecord(input)) throw new TypeError('DocumentInput must be an object')
  if (typeof input.projectId !== 'string' || input.projectId.length === 0)
    throw new TypeError('DocumentInput.projectId must be a non-empty string')
  if (typeof input.type !== 'string' || input.type.length === 0)
    throw new TypeError('DocumentInput.type must be a non-empty string')
  if (typeof input.name !== 'string' || input.name.length === 0)
    throw new TypeError('DocumentInput.name must be a non-empty string')
  if (typeof input.src !== 'string' || input.src.length === 0)
    throw new TypeError('DocumentInput.src must be a non-empty string')
  if (input.content !== undefined && typeof input.content !== 'string')
    throw new TypeError('DocumentInput.content must be a string if provided')
  if (input.metadata !== undefined && !isPlainObject(input.metadata))
    throw new TypeError('DocumentInput.metadata must be an object if provided')
  if (input.fingerprint !== undefined && typeof input.fingerprint !== 'string')
    throw new TypeError('DocumentInput.fingerprint must be a string if provided')
}

export function assertDocumentPatch(patch: unknown): void {
  if (!isRecord(patch)) throw new TypeError('Document patch must be an object')
  if (patch.projectId !== undefined) throw new TypeError('Document.projectId cannot be changed')
  if (patch.type !== undefined && typeof patch.type !== 'string')
    throw new TypeError('DocumentPatch.type must be a string if provided')
  if (patch.name !== undefined && typeof patch.name !== 'string' && patch.name !== null)
    throw new TypeError('DocumentPatch.name must be a string or null if provided')
  if (patch.content !== undefined && typeof patch.content !== 'string' && patch.content !== null)
    throw new TypeError('DocumentPatch.content must be a string or null if provided')
  if (patch.src !== undefined && typeof patch.src !== 'string' && patch.src !== null)
    throw new TypeError('DocumentPatch.src must be a string or null if provided')
  if (patch.metadata !== undefined && !isPlainObject(patch.metadata) && patch.metadata !== null)
    throw new TypeError('DocumentPatch.metadata must be an object or null if provided')
}

export function assertEntityInput(input: unknown): void {
  if (!isRecord(input)) throw new TypeError('EntityInput must be an object')
  if (typeof input.projectId !== 'string' || input.projectId.length === 0)
    throw new TypeError('EntityInput.projectId must be a non-empty string')
  if (typeof input.type !== 'string' || input.type.length === 0)
    throw new TypeError('EntityInput.type must be a non-empty string')
  const c = input.content
  const isObjectOrArray = isRecord(c) || Array.isArray(c)
  if (!isObjectOrArray) throw new TypeError('EntityInput.content must be an object or array')
  if (
    input.externalKey !== undefined &&
    input.externalKey !== null &&
    typeof input.externalKey !== 'string'
  )
    throw new TypeError('EntityInput.externalKey must be a string or null if provided')
  if (input.embedText !== undefined && typeof input.embedText !== 'string')
    throw new TypeError('EntityInput.embedText must be a string if provided')
  if (input.metadata !== undefined && !isPlainObject(input.metadata))
    throw new TypeError('EntityInput.metadata must be an object if provided')
}

export function assertEntityPatch(patch: unknown): void {
  if (!isRecord(patch)) throw new TypeError('Entity patch must be an object')
  if (patch.projectId !== undefined) throw new TypeError('Entity.projectId cannot be changed')
  if (patch.type !== undefined && typeof patch.type !== 'string' && patch.type !== null)
    throw new TypeError('EntityPatch.type must be a string or null if provided')
  if (patch.content !== undefined) {
    const c = patch.content
    const ok = c === null || isRecord(c) || Array.isArray(c)
    if (!ok) throw new TypeError('EntityPatch.content must be object/array/null if provided')
  }
  if (patch.embedText !== undefined && typeof patch.embedText !== 'string')
    throw new TypeError('EntityPatch.embedText must be a string if provided')
  if (patch.metadata !== undefined && !isPlainObject(patch.metadata) && patch.metadata !== null)
    throw new TypeError('EntityPatch.metadata must be an object or null if provided')
}

export function assertMatchParams(opts?: MatchParams): void {
  if (opts === undefined) return
  if (!isRecord(opts)) throw new TypeError('Match options must be an object')
  if (opts.limit !== undefined && !Number.isInteger(opts.limit))
    throw new TypeError('Match options.limit must be an integer if provided')
  if (opts.offset !== undefined && (!Number.isInteger(opts.offset) || opts.offset < 0))
    throw new TypeError('Match options.offset must be a non-negative integer if provided')
  if (opts.types !== undefined && !isStringArray(opts.types))
    throw new TypeError('Match options.types must be an array of strings if provided')
  if (opts.ids !== undefined && !isStringArray(opts.ids))
    throw new TypeError('Match options.ids must be an array of strings if provided')
  if (opts.projectIds !== undefined && !isStringArray(opts.projectIds))
    throw new TypeError('Match options.projectIds must be an array of strings if provided')
  if (opts.where !== undefined && !isRecord(opts.where))
    throw new TypeError('Match options.where must be a filter object if provided')
  if (opts.orderBy !== undefined) {
    if (!Array.isArray(opts.orderBy))
      throw new TypeError('Match options.orderBy must be an array if provided')
    for (const sort of opts.orderBy) {
      if (!isRecord(sort) || typeof sort.field !== 'string')
        throw new TypeError('Match options.orderBy entries must be { field, direction?, numeric? }')
      if (sort.direction !== undefined && sort.direction !== 'asc' && sort.direction !== 'desc')
        throw new TypeError("Match options.orderBy.direction must be 'asc' or 'desc'")
    }
  }
  if (opts.omit !== undefined && !isStringArray(opts.omit))
    throw new TypeError('Match options.omit must be an array of strings if provided')
}

export function assertSearchParams(params: SearchParams): void {
  if (params === undefined) throw new TypeError('Params must be present')
  if (!isRecord(params)) throw new TypeError('Search params must be an object')
  if (params.query === undefined || typeof params.query !== 'string')
    throw new TypeError('Search params.query must be a string')
  if (params.textWeight !== undefined && typeof params.textWeight !== 'number')
    throw new TypeError('Search params.textWeight must be a number if provided')
  if (params.candidateLimit !== undefined && typeof params.candidateLimit !== 'number')
    throw new TypeError('Search params.candidateLimit must be a number if provided')
  assertMatchParams(params)
}

// ------------------------------
// Improved document search APIs
// ------------------------------

export function assertSearchDocumentsForPathsArgs(args: SearchDocumentsForPathsArgs): void {
  if (!isRecord(args)) throw new TypeError('Args must be an object')
  if (!isStringArray(args.projectIds) || args.projectIds.length === 0)
    throw new TypeError('Args.projectIds must be a non-empty array of strings')
  assertString(args.query, 'Args.query')
  assertOptionalInt(args.limit, 'Args.limit')
  assertOptionalString(args.pathPrefix, 'Args.pathPrefix')
}

export function assertSearchDocumentsForKeywordsArgs(args: SearchDocumentsForKeywordsArgs): void {
  if (!isRecord(args)) throw new TypeError('Args must be an object')
  if (!isStringArray(args.projectIds) || args.projectIds.length === 0)
    throw new TypeError('Args.projectIds must be a non-empty array of strings')
  assertStringOrStringArray(args.keywords, 'Args.keywords')
  assertMatchMode(args.matchMode, 'Args.matchMode')
  assertOptionalInt(args.limit, 'Args.limit')
  assertOptionalString(args.pathPrefix, 'Args.pathPrefix')
}

export function assertSearchDocumentsForExactArgs(args: SearchDocumentsForExactArgs): void {
  if (!isRecord(args)) throw new TypeError('Args must be an object')
  if (!isStringArray(args.projectIds) || args.projectIds.length === 0)
    throw new TypeError('Args.projectIds must be a non-empty array of strings')
  assertStringOrStringArray(args.needles, 'Args.needles')
  assertMatchMode(args.matchMode, 'Args.matchMode')
  if (args.caseSensitive !== undefined && typeof args.caseSensitive !== 'boolean') {
    throw new TypeError('Args.caseSensitive must be a boolean if provided')
  }
  assertOptionalInt(args.limit, 'Args.limit')
  assertOptionalString(args.pathPrefix, 'Args.pathPrefix')
}

// ------------------------------
// Improved entity search APIs
// ------------------------------

export function assertSearchEntitiesForKeywordsArgs(args: SearchEntitiesForKeywordsArgs): void {
  if (!isRecord(args)) throw new TypeError('Args must be an object')
  if (!isStringArray(args.projectIds) || args.projectIds.length === 0)
    throw new TypeError('Args.projectIds must be a non-empty array of strings')
  assertStringOrStringArray(args.keywords, 'Args.keywords')
  assertMatchMode(args.matchMode, 'Args.matchMode')
  assertOptionalInt(args.limit, 'Args.limit')
  if (args.types !== undefined && !isStringArray(args.types)) {
    throw new TypeError('Args.types must be an array of strings if provided')
  }
}

export function assertSearchEntitiesForExactArgs(args: SearchEntitiesForExactArgs): void {
  if (!isRecord(args)) throw new TypeError('Args must be an object')
  if (!isStringArray(args.projectIds) || args.projectIds.length === 0)
    throw new TypeError('Args.projectIds must be a non-empty array of strings')
  assertStringOrStringArray(args.needles, 'Args.needles')
  assertMatchMode(args.matchMode, 'Args.matchMode')
  if (args.caseSensitive !== undefined && typeof args.caseSensitive !== 'boolean') {
    throw new TypeError('Args.caseSensitive must be a boolean if provided')
  }
  assertOptionalInt(args.limit, 'Args.limit')
  if (args.types !== undefined && !isStringArray(args.types)) {
    throw new TypeError('Args.types must be an array of strings if provided')
  }
}

export function assertRenameProjectIdInput(input: unknown): void {
  if (!isPlainObject(input)) throw new TypeError('renameProjectId input must be an object')
  const { fromId, toId, dryRun } = input
  if (typeof fromId !== 'string' || fromId.length === 0)
    throw new TypeError('fromId must be a non-empty string')
  if (typeof toId !== 'string' || toId.length === 0)
    throw new TypeError('toId must be a non-empty string')
  if (fromId === toId) throw new TypeError('toId must differ from fromId')
  if (dryRun !== undefined && typeof dryRun !== 'boolean')
    throw new TypeError('dryRun must be a boolean if provided')
}

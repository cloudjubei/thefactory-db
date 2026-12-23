import { createHash } from 'node:crypto'

import { entitySelectColumns, filteredEntitySearchQuery } from '../sql.js'
import type { EntityFieldPredicate, EntityFilter, EntitySort, MatchParams } from '../types.js'

/** A compiled SQL statement: parameterised text plus its positional bind values. */
export type BuiltQuery = { text: string; params: unknown[] }

/** The statements that keep one sort index on `entities`: its name, how to build it, how to rebuild it. */
export type EntitySortIndexSql = { name: string; create: string; reindex: string }

/** Whether the index named `$1` exists, and whether a finished build left it usable. */
export const ENTITY_INDEX_STATE_SQL =
  'SELECT i.indisvalid AS valid FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = $1'

const ENTITY_TYPE_LITERAL = /^[A-Za-z0-9_.:-]+$/

const NUMERIC_OPS = new Set(['<', '<=', '>=', '>'])
const KNOWN_OPS = new Set(['<', '<=', '=', '!=', '>=', '>', 'contains', 'exists', 'hasPrefix'])
// A content dot-path is split on '.'; each segment must be a plain identifier so the path can never
// inject SQL (it is also sent as a bound param, this is belt-and-braces + a clear error).
const FIELD_SEGMENT = /^[A-Za-z0-9_]+$/

function fieldPath(field: string): string[] {
  const segs = String(field).split('.').filter(Boolean)
  if (segs.length === 0) throw new Error(`entity filter: empty field path`)
  for (const seg of segs) {
    if (!FIELD_SEGMENT.test(seg)) throw new Error(`entity filter: unsafe field segment "${seg}"`)
  }
  return segs
}

/** A stable tiebreak so pagination never repeats or drops a row between pages. */
const SORT_TIEBREAK = ['updated_at DESC', 'id ASC']

/**
 * The one numeric reading of a content field: queries compare and order by this exact expression, and a
 * sort index is built on it, so the planner can answer a range filter and its ordering from that index.
 */
function numericFieldSql(path: string): string {
  return `(CASE WHEN jsonb_typeof(content #> ${path}::text[]) = 'number' THEN (content #>> ${path}::text[])::numeric END)`
}

function sortTermSql(sort: EntitySort, path: string): string {
  const expr = sort.numeric ? numericFieldSql(path) : `(content #>> ${path}::text[])`
  return `${expr} ${sort.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`
}

function isFieldPredicate(filter: EntityFilter): filter is EntityFieldPredicate {
  return typeof (filter as EntityFieldPredicate).field === 'string'
}

/** Accumulates bind params and hands back the `$n` placeholder for each. */
class Params {
  readonly values: unknown[] = []
  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

// Strict mode, so an item that is not an array, or is shorter than the prefix, simply does not match.
// The jsonpath text holds only indexes: the prefix items travel as a bound jsonb variable.
function compileHasPrefix(path: string, prefix: unknown, params: Params): string {
  if (!Array.isArray(prefix) || !prefix.length || !prefix.every((i) => typeof i === 'string'))
    throw new Error(`entity filter: operator "hasPrefix" needs a non-empty array of strings`)
  const items = prefix.map((_, i) => `@[${i}] == $prefix[${i}]`).join(' && ')
  const jsonPath = params.add(`strict $[*] ? (${items})`)
  const vars = params.add(JSON.stringify({ prefix }))
  return `jsonb_path_exists(content #> ${path}::text[], ${jsonPath}::jsonpath, ${vars}::jsonb, true)`
}

/**
 * A number test is bare at heart, unknown for a field that is not a number, which a WHERE drops the same
 * as false, and the bare form is what lets the planner read the range off a sort index. Under a NOT the
 * two part ways, so there the field must also be a number, as it always had to be.
 */
function compilePredicate(pred: EntityFieldPredicate, params: Params, negated: boolean): string {
  if (!KNOWN_OPS.has(pred.op)) throw new Error(`entity filter: unknown operator "${pred.op}"`)
  const path = params.add(fieldPath(pred.field))
  if (pred.op === 'hasPrefix') return compileHasPrefix(path, pred.value, params)
  if (pred.op === 'exists') return `(content #> ${path}::text[]) IS NOT NULL`
  if (pred.op === 'contains') {
    const v = params.add(String(pred.value ?? ''))
    return `(content #>> ${path}::text[]) ILIKE '%' || ${v} || '%'`
  }
  const numeric = NUMERIC_OPS.has(pred.op) || typeof pred.value === 'number'
  if (numeric) {
    const v = params.add(Number(pred.value))
    const cmp = pred.op === '=' ? '=' : pred.op === '!=' ? '<>' : pred.op
    const test = `${numericFieldSql(path)} ${cmp} ${v}::numeric`
    return negated
      ? `(jsonb_typeof(content #> ${path}::text[]) = 'number' AND ${test})`
      : `(${test})`
  }
  const v = params.add(typeof pred.value === 'boolean' ? String(pred.value) : pred.value)
  if (pred.op === '=') return `(content #>> ${path}::text[]) = ${v}`
  if (pred.op === '!=')
    return `((content #>> ${path}::text[]) IS NOT NULL AND (content #>> ${path}::text[]) <> ${v})`
  throw new Error(`entity filter: operator "${pred.op}" needs a numeric value`)
}

function compileFilter(filter: EntityFilter, params: Params, negated = false): string {
  if (isFieldPredicate(filter)) return compilePredicate(filter, params, negated)
  if ('and' in filter) {
    if (!filter.and.length) return '(TRUE)'
    return `(${filter.and.map((f) => compileFilter(f, params, negated)).join(' AND ')})`
  }
  if ('or' in filter) {
    if (!filter.or.length) return '(FALSE)'
    return `(${filter.or.map((f) => compileFilter(f, params, negated)).join(' OR ')})`
  }
  if ('not' in filter) return `(NOT ${compileFilter(filter.not, params, true)})`
  throw new Error('entity filter: node is neither a predicate nor and/or/not')
}

// The WHERE conditions shared by the match + count queries, in a fixed param order:
// projectIds, types, ids, jsonb-containment criteria, then the composable `where` predicate.
function buildConditions(
  criteria: unknown,
  options: MatchParams | undefined,
  params: Params,
): string[] {
  const conds: string[] = []
  if (options?.projectIds?.length)
    conds.push(`project_id = ANY(${params.add(options.projectIds)}::text[])`)
  if (options?.types?.length) conds.push(`type = ANY(${params.add(options.types)}::text[])`)
  if (options?.ids?.length) conds.push(`id = ANY(${params.add(options.ids)}::uuid[])`)
  const hasCriteria =
    criteria !== undefined &&
    criteria !== null &&
    typeof criteria === 'object' &&
    Object.keys(criteria as object).length > 0
  if (hasCriteria) conds.push(`content @> ${params.add(JSON.stringify(criteria))}::jsonb`)
  if (options?.where) conds.push(compileFilter(options.where, params))
  return conds
}

// Build the `content` SELECT expression that drops each `omit` dot-path via jsonb `#-`, so the heavy
// subtrees are never read off the socket. Mirrors the JS `omitPaths` semantics exactly: only object
// content is touched (the outer CASE), and a nested path is removed only when EVERY ancestor node is an
// object (JS refuses to descend into an array/scalar at any level) — so a path leading through a
// non-object is a no-op, not a jsonb path error. Every path is a bound `text[]` param (never
// interpolated); returns bare `content` when nothing is omitted.
function buildContentProjection(omit: string[] | undefined, params: Params): string {
  if (!omit || omit.length === 0) return 'content'
  let expr = 'content'
  for (const path of omit) {
    const segs = fieldPath(path)
    if (segs.length === 1) {
      expr = `(${expr} #- ${params.add(segs)}::text[])`
    } else {
      const guards = segs
        .slice(0, -1)
        .map(
          (_, i) =>
            `jsonb_typeof(content #> ${params.add(segs.slice(0, i + 1))}::text[]) = 'object'`,
        )
      const full = params.add(segs)
      expr = `(CASE WHEN ${guards.join(' AND ')} THEN ${expr} #- ${full}::text[] ELSE ${expr} END)`
    }
  }
  return `(CASE WHEN jsonb_typeof(content) = 'object' THEN ${expr} ELSE content END)`
}

function orderByClause(orderBy: EntitySort[] | undefined, params: Params): string {
  const terms: string[] = []
  for (const sort of orderBy ?? []) {
    const path = params.add(fieldPath(sort.field))
    terms.push(sortTermSql(sort, path))
  }
  terms.push(...SORT_TIEBREAK)
  return terms.join(', ')
}

/**
 * The partial index that lets a match on one entity type, ordered by `sort` alone, walk rows in order
 * instead of sorting them, and answer a numeric range filter on the same field. Its terms are the match
 * query's own ORDER BY terms with the path written out, so the planner recognises them. Built
 * concurrently, so writes to `entities` carry on meanwhile.
 */
export function buildEntitySortIndexSql(type: string, sort: EntitySort): EntitySortIndexSql {
  if (!ENTITY_TYPE_LITERAL.test(type)) throw new Error(`entity sort index: unsafe type "${type}"`)
  const path = `'{${fieldPath(sort.field).join(',')}}'`
  const key = JSON.stringify([type, sort.field, sort.direction === 'asc', Boolean(sort.numeric)])
  const name = `entities_sort_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`
  const terms = [sortTermSql(sort, path), ...SORT_TIEBREAK].join(', ')
  return {
    name,
    create: `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON entities (${terms}) WHERE type = '${type}'`,
    reindex: `REINDEX INDEX CONCURRENTLY ${name}`,
  }
}

/**
 * Compile a parameterised entity-match query from composable filters, content-field ordering, and
 * limit/offset pagination. Field paths and values are always bound parameters — never interpolated.
 */
export function buildEntityMatchQuery(criteria: unknown, options?: MatchParams): BuiltQuery {
  const params = new Params()
  // Compile the content projection first so its omit params take the leading `$n` positions.
  const contentExpr = buildContentProjection(options?.omit, params)
  const conds = buildConditions(criteria, options, params)
  const where = conds.length ? `\nWHERE ${conds.join('\n  AND ')}` : ''
  const orderBy = orderByClause(options?.orderBy, params)
  const limit = Math.max(1, options?.limit ?? 100)
  let tail = `\nLIMIT ${params.add(limit)}`
  if (options?.offset && options.offset > 0)
    tail += ` OFFSET ${params.add(Math.floor(options.offset))}`
  const text = `SELECT${entitySelectColumns(contentExpr)}\nFROM entities${where}\nORDER BY ${orderBy}${tail};`
  return { text, params: params.values }
}

/**
 * Compile a COUNT over the same conditions as {@link buildEntityMatchQuery} (no order/limit/offset)
 * so a caller can report the total matching rows for pagination.
 */
export function buildEntityCountQuery(criteria: unknown, options?: MatchParams): BuiltQuery {
  const params = new Params()
  const conds = buildConditions(criteria, options, params)
  const where = conds.length ? `\nWHERE ${conds.join('\n  AND ')}` : ''
  return { text: `SELECT count(*)::int AS count FROM entities${where};`, params: params.values }
}

/**
 * Compile the hybrid entity search with a content filter: `binds` are the nine search inputs, in the
 * order `SQL.searchEntitiesQuery` takes them, and the filter's paths and values are bound after them.
 */
export function buildEntitySearchQuery(binds: unknown[], where: EntityFilter): BuiltQuery {
  const params = new Params()
  binds.forEach((bind) => params.add(bind))
  const condition = compileFilter(where, params)
  return { text: filteredEntitySearchQuery(condition), params: params.values }
}

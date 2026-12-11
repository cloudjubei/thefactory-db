import type { DB } from '../connection.js'
import { SQL } from '../sql.js'
import type {
  Logger,
  ProjectIdRenameConflict,
  ProjectIdRenameCounts,
  RenameProjectIdInput,
} from '../types.js'
import { stringifyJsonValues } from '../utils/json.js'
import { renameProjectInContent } from '../utils/projectRename.js'
import { PROJECT_RENAME_CANDIDATE_FIELDS } from '../utils/projectRenameConstants.js'
import { assertRenameProjectIdInput } from '../validation.js'

import { runInTransaction } from './transaction.js'

type ConflictRow = {
  table: 'documents' | 'entities'
  src: string | null
  type: string | null
  externalKey: string | null
}

type CountRow = Pick<ProjectIdRenameCounts, 'entities' | 'documents' | 'documentChunks'>

type CandidateRow = { id: string; content: unknown }

type ContentRewrite = { id: string; content: Record<string, unknown>; content_string: string }

type Queryable = Pick<DB, 'query'>

function toConflict(row: ConflictRow): ProjectIdRenameConflict {
  return row.table === 'documents'
    ? { table: 'documents', src: row.src as string }
    : { table: 'entities', type: row.type as string, externalKey: row.externalKey as string }
}

function describeConflict(c: ProjectIdRenameConflict): string {
  return c.table === 'documents' ? `documents ${c.src}` : `entities ${c.type}/${c.externalKey}`
}

/** Thrown when rows under `fromId` would collide with rows already under `toId`; nothing is written. */
export class ProjectIdRenameConflictError extends Error {
  readonly fromId: string
  readonly toId: string
  readonly conflicts: ProjectIdRenameConflict[]

  constructor(fromId: string, toId: string, conflicts: ProjectIdRenameConflict[]) {
    super(
      `Cannot rename project ${fromId} to ${toId}: ${conflicts.length} rows already exist under ${toId} (${conflicts.map(describeConflict).join(', ')})`,
    )
    this.name = 'ProjectIdRenameConflictError'
    this.fromId = fromId
    this.toId = toId
    this.conflicts = conflicts
  }
}

async function planContentRewrites(
  db: Queryable,
  fromId: string,
  toId: string,
): Promise<{ rewrites: ContentRewrite[]; rewritten: number }> {
  const found = await db.query<CandidateRow>(SQL.selectProjectRenameCandidates, [
    fromId,
    [...PROJECT_RENAME_CANDIDATE_FIELDS],
  ])
  const rewrites: ContentRewrite[] = []
  let rewritten = 0
  for (const row of found.rows) {
    const renamed = renameProjectInContent(row.content, fromId, toId)
    if (!renamed) continue
    rewritten += renamed.rewritten
    rewrites.push({
      id: row.id,
      content: renamed.content,
      content_string: stringifyJsonValues(renamed.content),
    })
  }
  return { rewrites, rewritten }
}

export function createProjectApi({ db, logger }: { db: DB; logger: Logger }) {
  /**
   * Moves every entity, document and document chunk from `fromId` to `toId` in one transaction, keeping
   * each row's `updated_at`, and rewrites the project references in the moved entities' content (see
   * `renameProjectInContent`) together with their `content_string`. `dryRun` only counts. A re-run is a no-op.
   */
  async function renameProjectId(input: RenameProjectIdInput): Promise<ProjectIdRenameCounts> {
    assertRenameProjectIdInput(input)
    const { fromId, toId } = input
    const dryRun = input.dryRun ?? false
    logger.debug('renameProjectId', { fromId, toId, dryRun })
    const ids = [fromId, toId]

    if (dryRun) {
      const found = await db.query<ConflictRow>(SQL.findProjectIdRenameConflicts, ids)
      const counted = await db.query<CountRow>(SQL.countProjectIdRename, [fromId])
      const { rewritten } = await planContentRewrites(db, fromId, toId)
      return {
        ...counted.rows[0],
        contentKeysRewritten: rewritten,
        conflicts: found.rows.map(toConflict),
      }
    }

    return runInTransaction(
      { db, logger, label: 'projects' },
      'renameProjectId failed, rolling back',
      async (client) => {
        await client.query(SQL.preserveUpdatedAt)
        const found = await client.query<ConflictRow>(SQL.findProjectIdRenameConflicts, ids)
        if (found.rows.length > 0)
          throw new ProjectIdRenameConflictError(fromId, toId, found.rows.map(toConflict))

        const run = async (sql: string) => (await client.query(sql, ids)).rowCount ?? 0
        const { rewrites, rewritten } = await planContentRewrites(client, fromId, toId)
        if (rewrites.length > 0)
          await client.query(SQL.updateRenamedEntityContents, [JSON.stringify(rewrites)])
        const entities = await run(SQL.moveProjectEntities)
        const documents = await run(SQL.moveProjectDocuments)
        const documentChunks = await run(SQL.moveProjectDocumentChunks)
        return {
          entities,
          documents,
          documentChunks,
          contentKeysRewritten: rewritten,
          conflicts: [],
        }
      },
    )
  }

  return { renameProjectId }
}

const deleteEntity = `DELETE FROM entities WHERE id = $1;`

const getEntityById = `
SELECT
  id,
  project_id AS "projectId",
  type,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  content,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM entities
WHERE id = $1;
`

const getEntityByExternalKey = `
SELECT
  id,
  project_id AS "projectId",
  type,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  content,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM entities
WHERE project_id = $1 AND type = $2 AND external_key = $3
LIMIT 1;
`

const insertEntity = `
INSERT INTO entities (project_id, type, content, should_embed, content_string, embedding, metadata, external_key)
VALUES ($1, $2, $3::jsonb, $4::boolean, $5, $6::vector, $7::jsonb, $8)
RETURNING
  id,
  project_id AS "projectId",
  type,
  content,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

const upsertEntity = `
INSERT INTO entities (project_id, type, content, should_embed, content_string, embedding, metadata, external_key)
VALUES ($1, $2, $3::jsonb, $4::boolean, $5, $6::vector, $7::jsonb, $8)
ON CONFLICT (project_id, type, external_key) DO UPDATE SET
  content = EXCLUDED.content,
  should_embed = EXCLUDED.should_embed,
  content_string = EXCLUDED.content_string,
  embedding = EXCLUDED.embedding,
  metadata = EXCLUDED.metadata
RETURNING
  id,
  project_id AS "projectId",
  type,
  content,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

const updateEntity = `
UPDATE entities SET
  type = COALESCE($2, type),
  content = COALESCE($3::jsonb, content),
  content_string = COALESCE($5, content_string),
  should_embed = COALESCE($4::boolean, should_embed),
  embedding = CASE
    WHEN COALESCE($4::boolean, should_embed) = false THEN NULL
    ELSE COALESCE($6::vector, embedding)
  END,
  metadata = COALESCE($7::jsonb, metadata)
WHERE id = $1
RETURNING
  id,
  project_id AS "projectId",
  type,
  content,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

// -------------------------------
// CRUD SQL for Documents (text)
// -------------------------------
const deleteDocument = `DELETE FROM documents WHERE id = $1;`

const listDocumentSrcs = `SELECT src FROM documents WHERE project_id = $1;`

const deleteDocumentsBySrc = `DELETE FROM documents WHERE project_id = $1 AND src = ANY($2::text[]);`

const getDocumentById = `
SELECT 
  id,
  project_id AS "projectId",
  type,
  name,
  content,
  src,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM documents
WHERE id = $1;
`

const getDocumentBySrc = `
SELECT 
  id,
  project_id AS "projectId",
  type,
  name,
  content,
  src,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM documents
WHERE project_id = $1 AND src = $2;
`

const getChangingDocuments = `
WITH input_docs(src, content_hash) AS (
  SELECT * FROM unnest($2::text[], $3::text[])
)
SELECT i.src
FROM input_docs i
LEFT JOIN documents d ON d.project_id = $1 AND d.src = i.src
WHERE d.id IS NULL
   OR d.content_hash IS DISTINCT FROM i.content_hash
   OR ($4::int IS NOT NULL AND d.chunk_version IS DISTINCT FROM $4::int);
`

/** Records the new fingerprint of a source whose content did not change, so it is not read again. */
const refreshDocumentFingerprints = `
UPDATE documents d
SET fingerprint = i.fingerprint
FROM unnest($2::text[], $3::text[], $4::text[]) AS i(src, content_hash, fingerprint)
WHERE d.project_id = $1
  AND d.src = i.src
  AND d.content_hash = i.content_hash
  AND d.fingerprint IS DISTINCT FROM i.fingerprint;
`

const findStaleDocumentSrcs = `
SELECT i.src
FROM unnest($2::text[], $3::text[]) AS i(src, fingerprint)
LEFT JOIN documents d ON d.project_id = $1 AND d.src = i.src
WHERE d.id IS NULL
   OR d.fingerprint IS DISTINCT FROM i.fingerprint
   OR ($4::int IS NOT NULL AND d.chunk_version IS DISTINCT FROM $4::int);
`

const upsertDocument = `
INSERT INTO documents (project_id, type, src, name, content, embedding, metadata, fingerprint, chunk_version)
VALUES ($1, $2, $3, $4, $5, $6::vector, $7::jsonb, $8, $9)
ON CONFLICT (project_id, src)
DO UPDATE SET
  type = EXCLUDED.type,
  name = EXCLUDED.name,
  content = EXCLUDED.content,
  embedding = EXCLUDED.embedding,
  metadata = EXCLUDED.metadata,
  fingerprint = EXCLUDED.fingerprint,
  chunk_version = EXCLUDED.chunk_version,
  non_indexable_reason = NULL,
  updated_at = now()
WHERE documents.content_hash IS DISTINCT FROM encode(digest(EXCLUDED.content, 'sha1'), 'hex')
   OR documents.chunk_version IS DISTINCT FROM EXCLUDED.chunk_version
RETURNING
  id,
  project_id AS "projectId",
  type,
  src,
  name,
  content,
  content_hash as "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

const insertDocument = `
INSERT INTO documents (project_id, type, src, name, content, embedding, metadata, fingerprint, chunk_version)
VALUES ($1, $2, $3, $4, $5, $6::vector, $7::jsonb, $8, $9)
RETURNING 
  id,
  project_id AS "projectId",
  type,
  src,
  name,
  content,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

/**
 * Stores a document Postgres cannot index: no content and no embedding, so its full-text entry holds
 * only the name. `content_hash` is the hash of the content given ($5), which keeps an unchanged
 * document from being embedded and rejected again on every ingestion.
 */
const upsertNonIndexableDocument = `
INSERT INTO documents (project_id, type, src, name, content, content_hash, embedding, metadata, non_indexable_reason, fingerprint, chunk_version)
VALUES ($1, $2, $3, $4, '', encode(digest($5, 'sha1'), 'hex'), NULL, $6::jsonb, $7, $8, $9)
ON CONFLICT (project_id, src)
DO UPDATE SET
  type = EXCLUDED.type,
  name = EXCLUDED.name,
  content = '',
  content_hash = EXCLUDED.content_hash,
  embedding = NULL,
  metadata = EXCLUDED.metadata,
  non_indexable_reason = EXCLUDED.non_indexable_reason,
  fingerprint = EXCLUDED.fingerprint,
  chunk_version = EXCLUDED.chunk_version,
  updated_at = now()
WHERE documents.content_hash IS DISTINCT FROM EXCLUDED.content_hash
   OR documents.non_indexable_reason IS DISTINCT FROM EXCLUDED.non_indexable_reason
   OR documents.chunk_version IS DISTINCT FROM EXCLUDED.chunk_version
RETURNING
  id,
  project_id AS "projectId",
  type,
  src,
  name,
  content,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

const deleteDocumentChunks = `DELETE FROM document_chunks WHERE document_id = $1;`

/** One row per chunk from parallel arrays; `$9` holds each embedding as vector text (`[0.1,…]`). */
const insertDocumentChunks = `
INSERT INTO document_chunks
  (document_id, project_id, ord, kind, start_line, end_line, start_char, end_char, content_hash, embedding)
SELECT $1, $2, ord, kind, start_line, end_line, start_char, end_char, content_hash, e::vector
FROM unnest($3::int[], $4::text[], $5::int[], $6::int[], $7::int[], $8::int[], $10::text[], $9::text[])
  AS t(ord, kind, start_line, end_line, start_char, end_char, content_hash, e);
`

/** A stored embedding for each chunk hash already embedded anywhere, so identical chunks are not embedded twice. */
const findChunkEmbeddings = `
SELECT DISTINCT ON (content_hash) content_hash, embedding::text AS embedding
FROM document_chunks
WHERE content_hash = ANY($1::text[]);
`

const updateDocument = `
UPDATE documents SET
  type = COALESCE($2, type),
  src = COALESCE($3, src),
  name = COALESCE($4, name),
  content = COALESCE($5, content),
  embedding = COALESCE($6::vector, embedding),
  metadata = COALESCE($7::jsonb, metadata),
  non_indexable_reason = CASE WHEN $5::text IS NULL THEN non_indexable_reason ELSE NULL END,
  chunk_version = CASE WHEN $5::text IS NULL THEN chunk_version ELSE $8::int END
WHERE id = $1
RETURNING 
  id,
  project_id AS "projectId",
  type,
  src,
  name,
  content,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata;
`

// ----------------------------------------------------------
// Explicit entity searches (MVP: ids only)
// - Operates on entities.content_string (stringified JSON content)
// - Supports matchMode: 'any'|'all'
// ----------------------------------------------------------

const searchEntitiesForKeywords = `
WITH tokens AS (
  SELECT unnest($2::text[]) AS token
),
base AS (
  SELECT e.id, e.content_string
  FROM entities e
  WHERE e.project_id = ANY($1::text[])
    AND (
      $4::text[] IS NULL
      OR e.type = ANY($4::text[])
    )
)
SELECT
  b.id::text AS id,
  (
    SELECT COALESCE(
      sum(
        CASE
          WHEN position(lower(t.token) in lower(b.content_string)) > 0 THEN 1
          ELSE 0
        END
      ),
      0
    )
    FROM tokens t
  )::int AS score
FROM base b
WHERE (
  CASE
    WHEN COALESCE($3::text, 'any') = 'all' THEN (
      SELECT bool_and(position(lower(t.token) in lower(b.content_string)) > 0) FROM tokens t
    )
    ELSE (
      SELECT bool_or(position(lower(t.token) in lower(b.content_string)) > 0) FROM tokens t
    )
  END
)
ORDER BY score DESC, b.id ASC
LIMIT COALESCE($5::int, 20);
`

const searchEntitiesForExact = `
WITH tokens AS (
  SELECT unnest($2::text[]) AS token
),
base AS (
  SELECT e.id, e.content_string
  FROM entities e
  WHERE e.project_id = ANY($1::text[])
    AND (
      $5::text[] IS NULL
      OR e.type = ANY($5::text[])
    )
)
SELECT
  b.id::text AS id,
  (
    SELECT COALESCE(
      sum(
        CASE
          WHEN COALESCE($4::boolean, true) = true THEN
            CASE
              WHEN position(t.token in b.content_string) > 0 THEN 1
              ELSE 0
            END
          ELSE
            CASE
              WHEN position(lower(t.token) in lower(b.content_string)) > 0 THEN 1
              ELSE 0
            END
        END
      ),
      0
    )
    FROM tokens t
  )::int AS score
FROM base b
WHERE (
  CASE
    WHEN COALESCE($4::boolean, true) = true THEN (
      CASE
        WHEN COALESCE($3::text, 'any') = 'all' THEN (
          SELECT bool_and(position(t.token in b.content_string) > 0) FROM tokens t
        )
        ELSE (
          SELECT bool_or(position(t.token in b.content_string) > 0) FROM tokens t
        )
      END
    )
    ELSE (
      CASE
        WHEN COALESCE($3::text, 'any') = 'all' THEN (
          SELECT bool_and(position(lower(t.token) in lower(b.content_string)) > 0) FROM tokens t
        )
        ELSE (
          SELECT bool_or(position(lower(t.token) in lower(b.content_string)) > 0) FROM tokens t
        )
      END
    )
  END
)
ORDER BY score DESC, b.id ASC
LIMIT COALESCE($6::int, 20);
`

const searchDocumentsForPaths = `
SELECT
  src
FROM documents
WHERE project_id = ANY($1::text[])
  AND (
    $2::text = ''
    OR lower(src) LIKE '%' || lower($2) || '%' ESCAPE '\\'
    OR lower(name) LIKE '%' || lower($2) || '%' ESCAPE '\\'
  )
  AND (
    $3::text IS NULL
    OR lower(src) LIKE lower($3) || '%' ESCAPE '\\'
  )
ORDER BY src ASC
LIMIT COALESCE($4::int, 20);
`

// ----------------------------------------------------------
// Ranked keyword + literal searches (paths only)
// - Uses DB functions defined in @docs/SEARCH_IMPROVED.md
//   keyword_search_documents(query_text, match_count, filter_jsonb, include_name_and_src)
//   literal_search_documents(query_text, match_count, filter_jsonb, include_name_and_src, case_sensitive)
// ----------------------------------------------------------
const keywordSearchDocumentsForPaths = `
SELECT src
FROM keyword_search_documents(
  $2::text,
  COALESCE($5::int, 20),
  jsonb_build_object('projectIds', to_jsonb($1::text[])),
  COALESCE($4::boolean, true)
)
WHERE (
  $3::text IS NULL
  OR lower(src) LIKE lower($3) || '%' ESCAPE '\\'
)
ORDER BY rrf_score DESC, keyword_score DESC, src ASC;
`

const literalSearchDocumentsForPaths = `
SELECT src
FROM literal_search_documents(
  $2::text,
  COALESCE($6::int, 20),
  jsonb_build_object('projectIds', to_jsonb($1::text[])),
  COALESCE($4::boolean, true),
  COALESCE($5::boolean, true)
)
WHERE (
  $3::text IS NULL
  OR lower(src) LIKE lower($3) || '%' ESCAPE '\\'
)
ORDER BY literal_score DESC, src ASC;
`

// Params: $1=projectIds, $2=tokens, $3=matchMode, $4=escapedPrefix, $5=limit
const searchDocumentsForKeywords = `
WITH doc_base AS (
  SELECT
    src,
    name,
    content
  FROM documents
  WHERE project_id = ANY($1::text[])
    AND (
      $4::text IS NULL
      OR lower(src) LIKE lower($4) || '%' ESCAPE '\\'
    )
)
SELECT
  src,
  (
    SELECT COALESCE(
      sum(
        CASE
          WHEN (
            lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
            OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
            OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
          ) THEN 1
          ELSE 0
        END
      ),
      0
    )
    FROM unnest($2::text[]) AS tok
  )::int AS score
FROM doc_base
WHERE (
  ($3::text = 'all' AND (
    SELECT bool_and(
      lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
      OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
      OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
    )
    FROM unnest($2::text[]) AS tok
  ))
  OR
  ($3::text <> 'all' AND (
    SELECT bool_or(
      lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
      OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
      OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
    )
    FROM unnest($2::text[]) AS tok
  ))
)
ORDER BY score DESC, src ASC
LIMIT COALESCE($5::int, 20);
`

// Params: $1=projectIds, $2=tokens, $3=matchMode, $4=caseSensitive, $5=escapedPrefix, $6=limit
const searchDocumentsForExact = `
WITH doc_base AS (
  SELECT
    src,
    name,
    content
  FROM documents
  WHERE project_id = ANY($1::text[])
    AND (
      $5::text IS NULL
      OR lower(src) LIKE lower($5) || '%' ESCAPE '\\'
    )
)
SELECT
  src,
  (
    SELECT COALESCE(
      sum(
        CASE
          WHEN $4::boolean THEN
            CASE
              WHEN (
                coalesce(content, '') LIKE '%' || tok || '%' ESCAPE '\\'
                OR coalesce(name, '') LIKE '%' || tok || '%' ESCAPE '\\'
                OR src LIKE '%' || tok || '%' ESCAPE '\\'
              ) THEN 1
              ELSE 0
            END
          ELSE
            CASE
              WHEN (
                lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
                OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
                OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
              ) THEN 1
              ELSE 0
            END
        END
      ),
      0
    )
    FROM unnest($2::text[]) AS tok
  )::int AS score
FROM doc_base
WHERE (
  ($3::text = 'all' AND (
    SELECT bool_and(
      CASE WHEN $4::boolean THEN
        (coalesce(content, '') LIKE '%' || tok || '%' ESCAPE '\\'
          OR coalesce(name, '') LIKE '%' || tok || '%' ESCAPE '\\'
          OR src LIKE '%' || tok || '%' ESCAPE '\\')
      ELSE
        (lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
          OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
          OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\')
      END
    )
    FROM unnest($2::text[]) AS tok
  ))
  OR
  ($3::text <> 'all' AND (
    SELECT bool_or(
      CASE WHEN $4::boolean THEN
        (coalesce(content, '') LIKE '%' || tok || '%' ESCAPE '\\'
          OR coalesce(name, '') LIKE '%' || tok || '%' ESCAPE '\\'
          OR src LIKE '%' || tok || '%' ESCAPE '\\')
      ELSE
        (lower(coalesce(content, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
          OR lower(coalesce(name, '')) LIKE '%' || lower(tok) || '%' ESCAPE '\\'
          OR lower(src) LIKE '%' || lower(tok) || '%' ESCAPE '\\')
      END
    )
    FROM unnest($2::text[]) AS tok
  ))
)
ORDER BY score DESC, src ASC
LIMIT COALESCE($6::int, 20);
`

/**
 * Hashes a document's content on write. A non-indexable row keeps the hash it was written with (that
 * of content it does not store); migration 006 installs this same definition on existing databases.
 */
export const DOCUMENT_CONTENT_HASH_FUNCTION = `CREATE OR REPLACE FUNCTION set_document_content_hash()
RETURNS trigger AS $$
BEGIN
  IF NEW.content IS NOT NULL AND NEW.non_indexable_reason IS NULL THEN
    NEW.content_hash = encode(digest(NEW.content, 'sha1'), 'hex');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`

/**
 * One row per embedded piece of a document (see `src/chunking`): its span in the document's content
 * (JS string offsets), the hash of the text embedded, and the vector. Deleting a document deletes
 * its chunks; the semantic search lane ranks documents by their best chunk.
 *
 * There is deliberately no ANN index on `embedding`. Search always narrows to a few projects first,
 * and an approximate index searched globally then filtered can leave a small project's chunks out
 * of the candidates altogether; an HNSW index also made every chunk insert slower as the table grew.
 */
export const DOCUMENT_CHUNKS_TABLE = `CREATE TABLE IF NOT EXISTS document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  project_id text NOT NULL,
  ord integer NOT NULL,
  kind text NOT NULL,
  start_line integer NOT NULL,
  end_line integer NOT NULL,
  start_char integer NOT NULL,
  end_char integer NOT NULL,
  content_hash text NOT NULL,
  embedding vector(384) NOT NULL
);
CREATE INDEX IF NOT EXISTS document_chunks_document_idx ON document_chunks (document_id);
CREATE INDEX IF NOT EXISTS document_chunks_content_hash_idx ON document_chunks (content_hash);`

/**
 * Stamps `updated_at` on every UPDATE, unless the transaction ran `preserveUpdatedAt` (a structural
 * re-key such as a project rename moves rows without modifying them).
 */
export const SET_UPDATED_AT_FUNCTION = `CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  IF current_setting('thefactory.preserve_updated_at', true) = 'on' THEN
    RETURN NEW;
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`

// ----------------------------------------------------------
const schema = `
-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE OR REPLACE FUNCTION tokenize_code(input_text text)
RETURNS text AS $$
BEGIN
  -- Convert camelCase and PascalCase to space-separated words
  input_text := regexp_replace(input_text, '([a-z])([A-Z])', '\\1 \\2', 'g');
  
  -- Replace underscores, hyphens, and dots with spaces
  input_text := regexp_replace(input_text, '[-._]', ' ', 'g');
  
  RETURN input_text;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Documents table
CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL,
  type text NOT NULL,
  src text NOT NULL,
  name text NOT NULL,
  content text,
  content_hash text,
  non_indexable_reason text,
  fingerprint text,
  chunk_version integer,
  fts tsvector GENERATED ALWAYS AS (
    to_tsvector('english', tokenize_code(name)) || to_tsvector('english', coalesce(tokenize_code(content), ''))
  ) STORED,
  embedding vector(384),
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Basic indexes for documents
CREATE UNIQUE INDEX IF NOT EXISTS documents_project_src_unique_idx ON documents (project_id, src);
CREATE INDEX IF NOT EXISTS documents_type_idx ON documents USING btree(type);
CREATE INDEX IF NOT EXISTS documents_fts_idx ON documents USING GIN(fts);
-- Vector index HNSW preferred, fallback to IVFFLAT
DO $$
BEGIN
  EXECUTE 'CREATE INDEX IF NOT EXISTS documents_embedding_hnsw_idx ON documents USING hnsw (embedding vector_cosine_ops)';
EXCEPTION WHEN undefined_object THEN
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS documents_embedding_ivfflat_idx ON documents USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)';
  EXCEPTION WHEN others THEN
    NULL;
  END;
END$$;

-- Trigger to update updated_at on row modification
${SET_UPDATED_AT_FUNCTION}

DROP TRIGGER IF EXISTS documents_set_updated_at ON documents;
CREATE TRIGGER documents_set_updated_at
BEFORE UPDATE ON documents
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

${DOCUMENT_CONTENT_HASH_FUNCTION}

DROP TRIGGER IF EXISTS documents_set_content_hash ON documents;
CREATE TRIGGER documents_set_content_hash
BEFORE INSERT OR UPDATE ON documents
FOR EACH ROW EXECUTE FUNCTION set_document_content_hash();

${DOCUMENT_CHUNKS_TABLE}

-- Entities table
-- NOTE: Schema changes in this project are applied via 'CREATE TABLE IF NOT EXISTS'.
-- For existing databases (including long-lived local dev DBs), new columns must be added
-- with 'ALTER TABLE ... ADD COLUMN IF NOT EXISTS' to keep e2e tests and upgrades working.
ALTER TABLE entities
  ADD COLUMN IF NOT EXISTS should_embed boolean NOT NULL DEFAULT true;
ALTER TABLE entities
  ADD COLUMN IF NOT EXISTS external_key text;

CREATE TABLE IF NOT EXISTS entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL,
  type text NOT NULL,
  content jsonb NOT NULL,
  should_embed boolean NOT NULL DEFAULT true,
  external_key text,
  content_string text NOT NULL,
  fts tsvector GENERATED ALWAYS AS (
    CASE WHEN content_string IS NULL OR content_string = '' THEN NULL ELSE to_tsvector('english', content_string) END
  ) STORED,
  embedding vector(384),
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Updated_at trigger for entities (fts is a GENERATED column)
DROP TRIGGER IF EXISTS entities_set_updated_at ON entities;
CREATE TRIGGER entities_set_updated_at
BEFORE UPDATE ON entities
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Indexes for entities
CREATE INDEX IF NOT EXISTS entities_project_id_idx ON entities USING btree(project_id);
-- Composite index supports the matchEntities hot path:
--   WHERE project_id = ANY(...) ORDER BY updated_at DESC LIMIT N
-- With this in place the planner walks the index in order and stops at
-- LIMIT, instead of materialising the whole project's rowset and sorting.
CREATE INDEX IF NOT EXISTS entities_project_id_updated_at_idx
  ON entities (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS entities_type_idx ON entities USING btree(type);
CREATE UNIQUE INDEX IF NOT EXISTS entities_project_type_external_key_uniq
  ON entities (project_id, type, external_key);
CREATE INDEX IF NOT EXISTS entities_fts_idx ON entities USING GIN(fts);
DO $$
BEGIN
  EXECUTE 'CREATE INDEX IF NOT EXISTS entities_embedding_hnsw_idx ON entities USING hnsw (embedding vector_cosine_ops)';
EXCEPTION WHEN undefined_object THEN
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS entities_embedding_ivfflat_idx ON entities USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)';
  EXCEPTION WHEN others THEN
    NULL;
  END;
END$$;
`

// ----------------------------------------------------------
// Hybrid search functions for documents and entities
// - Filters with jsonb: { ids: [uuid], types: [text], projectIds: [text] }
// ----------------------------------------------------------
/**
 * Per-LANE candidate ceiling for hybrid search. Each ranked lane (full-text, semantic) materialises at most
 * this many rows before the reciprocal-rank join, so it bounds the work a single query can ask of the
 * database.
 *
 * It was previously hardcoded to 60 rows whatever the caller asked for, while the literal-substring lane
 * stayed uncapped — so past 60 rows per signal, ordering was carried by raw substring count alone, with no
 * semantic or full-text contribution. It is now a parameter, so a caller that genuinely needs deep recall
 * can ask for it, with a hard ceiling so it can never be unbounded.
 */
export const HYBRID_CANDIDATE_LIMIT_DEFAULT = 100
export const HYBRID_CANDIDATE_LIMIT_MAX = 1000

/**
 * How many nearest chunks per document candidate the semantic lane reads before keeping each
 * document's best: a document with several close chunks would otherwise crowd out the rest.
 */
const CHUNK_CANDIDATE_FACTOR = 4

/**
 * Clamp a caller's per-lane candidate limit into the same bound the SQL enforces. Mirrored in TS so the
 * value bound into the query is the value that will be used — a caller reading the parameter back gets the
 * truth, rather than a number the database silently overrode.
 */
export function resolveCandidateLimit(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return HYBRID_CANDIDATE_LIMIT_DEFAULT
  return Math.min(HYBRID_CANDIDATE_LIMIT_MAX, Math.max(1, Math.floor(value)))
}

/** Clamp applied INSIDE the SQL, so a direct `raw()` caller is bounded exactly like the typed API. */
function candidateLimitSql(input: string): string {
  return `LEAST(GREATEST(COALESCE(${input}, ${HYBRID_CANDIDATE_LIMIT_DEFAULT}), 1), ${HYBRID_CANDIDATE_LIMIT_MAX})`
}

const CANDIDATE_LIMIT_SQL = candidateLimitSql('candidate_limit')

export const HYBRID_SEARCH_DOCUMENTS_FUNCTION = `
-- Documents
-- The OLD signature must be dropped: CREATE OR REPLACE cannot change an argument list, so adding
-- candidate_limit would create a SECOND overload and, both having defaults, an 8-arg call would then
-- fail as ambiguous rather than resolving.
DROP FUNCTION IF EXISTS hybrid_search_documents(text, vector, integer, jsonb, float, float, float, float, integer);
-- A RETURNS TABLE change (the best chunk's span) cannot go through CREATE OR REPLACE either.
DROP FUNCTION IF EXISTS hybrid_search_documents(text, vector, integer, jsonb, float, float, float, float, integer, integer);
-- Migration 005 installs this same definition before 008 creates document_chunks; the body is
-- checked when it runs, not when an older migration installs it.
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION hybrid_search_documents(
  query_text        text,
  query_embedding   vector,
  match_count       integer,
  filter            jsonb DEFAULT '{}'::jsonb,
  name_weight       float  DEFAULT 1.0,
  literal_weight    float  DEFAULT 0.3,
  full_text_weight  float  DEFAULT 0.3,
  semantic_weight   float  DEFAULT 0.4,
  rrf_k             integer DEFAULT 50,
  candidate_limit   integer DEFAULT 100
)
RETURNS TABLE (
  id uuid,
  project_id text,
  type text,
  name text,
  content text,
  src text,
  created_at timestamptz,
  updated_at timestamptz,
  metadata jsonb,
  rrf_score double precision,
  similarity float,
  cosine_similarity float,
  keyword_score float,
  literal_score float,
  chunk_start_line integer,
  chunk_end_line integer,
  chunk_start_char integer,
  chunk_end_char integer
)
LANGUAGE sql
AS
$$
WITH base_documents AS (
  SELECT *
  FROM documents
  WHERE (
    (NOT filter ? 'ids') OR id = ANY (
      ARRAY(SELECT jsonb_array_elements_text(filter->'ids')::uuid)
    )
  )
  AND (
    (NOT filter ? 'types') OR type = ANY (
      ARRAY(SELECT jsonb_array_elements_text(filter->'types'))
    )
  )
  AND (
    (NOT filter ? 'projectIds') OR project_id = ANY (
      ARRAY(SELECT jsonb_array_elements_text(filter->'projectIds'))
    )
  )
),
-- This CTE sanitizes the query for the full-text search
sanitized_query AS (
  SELECT regexp_replace(trim(coalesce(query_text, '')), '[^[:alnum:] ]+', '', 'g') AS cleaned_text
),
-- This CTE creates the OR-based tsquery from the sanitized text
or_ts_query AS (
  SELECT 
    CASE WHEN query_tokens.cleaned_text = '' THEN NULL ELSE to_tsquery('english', string_agg(lexeme, ' | ')) END AS ts_query
  FROM (
    SELECT t.cleaned_text, unnest(string_to_array(t.cleaned_text, ' ')) AS lexeme
    FROM sanitized_query t
  ) AS query_tokens
  WHERE lexeme <> ''
  GROUP BY query_tokens.cleaned_text
),
-- The CTE for the full-text (OR) search and ranking
token_scores AS (
  SELECT d.id, d.name, d.updated_at,
         ts_rank_cd(d.fts, t.ts_query) AS token_score
  FROM base_documents d
  CROSS JOIN or_ts_query t
  WHERE t.ts_query IS NOT NULL AND d.fts @@ t.ts_query
),
-- CTE for literal match counts and ranking
literal_search AS (
  SELECT d.id,
         COALESCE(SUM((LENGTH(d.content) - LENGTH(REPLACE(d.content, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) +
         COALESCE(SUM((LENGTH(d.name) - LENGTH(REPLACE(d.name, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) AS literal_count,
         dense_rank() OVER (ORDER BY (
            COALESCE(SUM((LENGTH(d.content) - LENGTH(REPLACE(d.content, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) +
            COALESCE(SUM((LENGTH(d.name) - LENGTH(REPLACE(d.name, t.lexeme, ''))) / LENGTH(t.lexeme)), 0)
         ) DESC) AS rank_ix
  FROM base_documents d
  CROSS JOIN (
    SELECT unnest(string_to_array(trim(coalesce(query_text, '')), ' ')) AS lexeme
  ) AS t
  WHERE LENGTH(t.lexeme) > 0
  GROUP BY d.id
),
-- Rank documents based on full-text score
full_text as (  
  SELECT ts.id,
    row_number() over (
      ORDER BY ts.token_score DESC, ts.name ASC, ts.updated_at ASC
    ) as rank_ix
  FROM token_scores ts
  limit ${CANDIDATE_LIMIT_SQL}
),
-- The filtered documents' chunks, materialised so they are ranked exactly, never through an index
filtered_chunks AS MATERIALIZED (
  SELECT c.document_id, c.start_line, c.end_line, c.start_char, c.end_char, c.embedding
  FROM document_chunks c
  JOIN base_documents bd ON bd.id = c.document_id
  WHERE query_embedding IS NOT NULL
),
-- The chunks nearest the query
chunk_hits AS (
  SELECT fc.document_id, fc.start_line, fc.end_line, fc.start_char, fc.end_char,
         fc.embedding <=> query_embedding AS distance
  FROM filtered_chunks fc
  ORDER BY distance
  LIMIT ${CANDIDATE_LIMIT_SQL} * ${CHUNK_CANDIDATE_FACTOR}
),
-- Each document's best chunk (MaxP: a document matches as well as its best passage)
best_chunks AS (
  SELECT DISTINCT ON (ch.document_id) ch.*
  FROM chunk_hits ch
  ORDER BY ch.document_id, ch.distance
),
-- Rank documents by their best chunk
semantic AS (
  SELECT document_id AS id,
         row_number() OVER (ORDER BY distance) AS rank_ix
  FROM best_chunks
  ORDER BY distance
  LIMIT ${CANDIDATE_LIMIT_SQL}
),
-- Combine ranks using RRF
scored AS (
  SELECT COALESCE(ft.id, s.id, ls.id) AS id,
         COALESCE(1.0 / (rrf_k + ft.rank_ix), 0.0) * full_text_weight +
         COALESCE(1.0 / (rrf_k + s.rank_ix), 0.0) * semantic_weight +
         COALESCE(1.0 / (rrf_k + ls.rank_ix), 0.0) * literal_weight AS rrf_score
  FROM full_text ft
  FULL JOIN semantic s ON ft.id = s.id
  FULL JOIN literal_search ls ON ls.id = COALESCE(ft.id, s.id)
)
-- Final result with combined keyword score and name-based boost
SELECT d.id,
       d.project_id,
       d.type,
       d.name,
       d.content,
       d.src,
       d.created_at,
       d.updated_at,
       d.metadata,
       -- apply name boost if the query matches the document name tokens
       (scored.rrf_score + CASE WHEN EXISTS (
         SELECT 1 FROM or_ts_query t
         WHERE t.ts_query IS NOT NULL AND to_tsvector('english', tokenize_code(d.name)) @@ t.ts_query
       ) THEN name_weight ELSE 0 END) AS rrf_score,
       (scored.rrf_score + CASE WHEN EXISTS (
         SELECT 1 FROM or_ts_query t
         WHERE t.ts_query IS NOT NULL AND to_tsvector('english', tokenize_code(d.name)) @@ t.ts_query
       ) THEN name_weight ELSE 0 END)
       / ((full_text_weight + semantic_weight + literal_weight) / (rrf_k + 1)::float) AS similarity,
       COALESCE(1 - bc.distance / 2, 0) AS cosine_similarity,
       COALESCE(ts.token_score, 0.0) AS keyword_score,
       COALESCE(ls.literal_count, 0) AS literal_score,
       bc.start_line AS chunk_start_line,
       bc.end_line AS chunk_end_line,
       bc.start_char AS chunk_start_char,
       bc.end_char AS chunk_end_char
FROM scored
JOIN base_documents d ON d.id = scored.id
LEFT JOIN token_scores ts ON ts.id = d.id
LEFT JOIN literal_search ls ON ls.id = d.id
LEFT JOIN best_chunks bc ON bc.document_id = d.id
ORDER BY rrf_score DESC, cosine_similarity DESC, keyword_score DESC, literal_score DESC, d.name ASC, d.updated_at DESC
LIMIT match_count;
$$;


-- Entities content
`

/** The SQL expressions the entity search reads its inputs through. */
type EntitySearchInputs = {
  queryText: string
  queryEmbedding: string
  matchCount: string
  filter: string
  literalWeight: string
  fullTextWeight: string
  semanticWeight: string
  rrfK: string
  candidateLimit: string
}

/**
 * The entity search as one statement, so the stored function and the filtered query stay the same
 * search. `baseCondition` restricts the rows all three lanes read, so each lane fills its candidate
 * ceiling from rows the caller can actually get back.
 */
function entitySearchStatement(inputs: EntitySearchInputs, baseCondition: string = ''): string {
  return `WITH base_entities AS (
  SELECT *
  FROM entities
  WHERE (
    (NOT ${inputs.filter} ? 'ids') OR id = ANY (
      ARRAY(SELECT jsonb_array_elements_text(${inputs.filter}->'ids')::uuid)
    )
  )
  AND (
    (NOT ${inputs.filter} ? 'types') OR type = ANY (
      ARRAY(SELECT jsonb_array_elements_text(${inputs.filter}->'types'))
    )
  )
  AND (
    (NOT ${inputs.filter} ? 'projectIds') OR project_id = ANY (
      ARRAY(SELECT jsonb_array_elements_text(${inputs.filter}->'projectIds'))
    )
  )${baseCondition}
),
-- This CTE sanitizes the query for the full-text search
sanitized_query AS (
  SELECT regexp_replace(trim(coalesce(${inputs.queryText}, '')), '[^[:alnum:] ]+', '', 'g') AS cleaned_text
),
-- This CTE creates the OR-based tsquery from the sanitized text
or_ts_query AS (
  SELECT 
    CASE WHEN query_tokens.cleaned_text = '' THEN NULL ELSE to_tsquery('english', string_agg(lexeme, ' | ')) END AS ts_query
  FROM (
    SELECT t.cleaned_text, unnest(string_to_array(t.cleaned_text, ' ')) AS lexeme
    FROM sanitized_query t
  ) AS query_tokens
  WHERE lexeme <> ''
  GROUP BY query_tokens.cleaned_text
),
-- The CTE for the full-text (OR) search and ranking
token_scores AS (
  SELECT e.id, e.type, e.updated_at,
         ts_rank_cd(e.fts, t.ts_query) AS token_score
  FROM base_entities e
  CROSS JOIN or_ts_query t
  WHERE e.fts @@ t.ts_query
),
-- CTE for literal match counts and ranking
literal_search AS (
  SELECT e.id,
         COALESCE(SUM((LENGTH(e.content::text) - LENGTH(REPLACE(e.content::text, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) +
         COALESCE(SUM((LENGTH(e.type) - LENGTH(REPLACE(e.type, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) AS literal_count,
         dense_rank() OVER (ORDER BY (
            COALESCE(SUM((LENGTH(e.content::text) - LENGTH(REPLACE(e.content::text, t.lexeme, ''))) / LENGTH(t.lexeme)), 0) +
            COALESCE(SUM((LENGTH(e.type) - LENGTH(REPLACE(e.type, t.lexeme, ''))) / LENGTH(t.lexeme)), 0)
         ) DESC) AS rank_ix

  FROM base_entities e
  CROSS JOIN (
    SELECT unnest(string_to_array(trim(coalesce(${inputs.queryText}, '')), ' ')) AS lexeme
  ) AS t
  WHERE LENGTH(t.lexeme) > 0
  GROUP BY e.id
),
full_text as (  
  SELECT ts.id,
    row_number() over (
      ORDER BY ts.token_score DESC, ts.type ASC, ts.updated_at DESC
    ) as rank_ix
  FROM token_scores ts
  limit ${candidateLimitSql(inputs.candidateLimit)}
),
semantic AS (
  SELECT id,
         row_number() OVER (
           ORDER BY embedding <#> ${inputs.queryEmbedding}
         ) AS rank_ix
  FROM base_entities
  WHERE embedding IS NOT NULL
  LIMIT ${candidateLimitSql(inputs.candidateLimit)}
),
scored AS (
  SELECT COALESCE(ft.id, s.id, ls.id) AS id,
         COALESCE(1.0 / (${inputs.rrfK} + ft.rank_ix), 0.0) * ${inputs.fullTextWeight} +
         COALESCE(1.0 / (${inputs.rrfK} + s.rank_ix), 0.0) * ${inputs.semanticWeight} +
         COALESCE(1.0 / (${inputs.rrfK} + ls.rank_ix), 0.0) * ${inputs.literalWeight} AS rrf_score
  FROM full_text ft
  FULL JOIN semantic s ON ft.id = s.id
  FULL JOIN literal_search ls ON ls.id = COALESCE(ft.id, s.id)
)
SELECT e.id,
       e.project_id,
       e.type,
       e.content,
       e.should_embed,
       e.external_key,
       e.created_at,
       e.updated_at,
       e.metadata,
       scored.rrf_score,
       scored.rrf_score / ((${inputs.fullTextWeight} + ${inputs.semanticWeight} + ${inputs.literalWeight}) / (${inputs.rrfK} + 1)::float) AS similarity,
       -- Entities may not be embedded (embedding can be NULL). Guard vector ops to avoid
       -- 'operator does not exist: vector <=> null' / undefined behavior.
       CASE WHEN e.embedding IS NULL OR ${inputs.queryEmbedding} IS NULL THEN 0
            ELSE (1 - (e.embedding <=> ${inputs.queryEmbedding}) / 2)
       END AS cosine_similarity,
       COALESCE(ts.token_score, 0.0) AS keyword_score,
       COALESCE(ls.literal_count, 0) AS literal_score
FROM scored
JOIN base_entities e ON e.id = scored.id
LEFT JOIN token_scores ts ON ts.id = e.id
LEFT JOIN literal_search ls ON ls.id = e.id
ORDER BY similarity DESC, cosine_similarity DESC, keyword_score DESC, literal_score DESC, e.type ASC, e.updated_at DESC
LIMIT ${inputs.matchCount}`
}

export const HYBRID_SEARCH_ENTITIES_FUNCTION = `
DROP FUNCTION IF EXISTS hybrid_search_entities(text, vector, integer, jsonb, float, float, float, integer);

CREATE OR REPLACE FUNCTION hybrid_search_entities(
  query_text        text,
  query_embedding   vector,
  match_count       integer,
  filter            jsonb DEFAULT '{}'::jsonb,
  literal_weight    float  DEFAULT 0.3,
  full_text_weight  float  DEFAULT 0.3,
  semantic_weight   float  DEFAULT 0.4,
  rrf_k             integer DEFAULT 50,
  candidate_limit   integer DEFAULT 100
)
RETURNS TABLE (
  id uuid,
  project_id text,
  type text,
  content jsonb,
  should_embed boolean,
  external_key text,
  created_at timestamptz,
  updated_at timestamptz,
  metadata jsonb,
  rrf_score double precision,
  similarity float,
  cosine_similarity float,
  keyword_score float,
  literal_score float
)
LANGUAGE sql AS
$$
${entitySearchStatement({
  queryText: 'query_text',
  queryEmbedding: 'query_embedding',
  matchCount: 'match_count',
  filter: 'filter',
  literalWeight: 'literal_weight',
  fullTextWeight: 'full_text_weight',
  semanticWeight: 'semantic_weight',
  rrfK: 'rrf_k',
  candidateLimit: 'candidate_limit',
})};
$$;
`

/** Both hybrid-search functions, for the reference export and for migration 005. */
export const hybridSearch = `${HYBRID_SEARCH_DOCUMENTS_FUNCTION}\n${HYBRID_SEARCH_ENTITIES_FUNCTION}`

// ----------------------------------------------------------
// Search query wrappers calling hybrid_search_* functions
// ----------------------------------------------------------
function entitySearchSelect(source: string, scoreCast: string = ''): string {
  return `
SELECT
  id,
  project_id AS "projectId",
  type,
  content,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata,
  literal_score${scoreCast} as "textScore",
  keyword_score${scoreCast} as "keywordScore",
  cosine_similarity${scoreCast} as "vecScore",
  similarity${scoreCast} as "totalScore"
FROM ${source};
`
}

const searchEntitiesQuery = entitySearchSelect(
  'hybrid_search_entities($1, $2::vector, $3::int, $4::jsonb, $5::float, $6::float, $7::float, $8::int, $9::int)',
)

/**
 * The entity search with a compiled `condition` over `entities` columns, taking the same nine binds
 * as `searchEntitiesQuery`. It runs inline because a stored function cannot take a compiled
 * predicate without building SQL inside the database, and a search with no filter never pays for
 * it. The casts stand in for the function's `RETURNS TABLE` types: pg hands a bare bigint back as a
 * string.
 */
export function filteredEntitySearchQuery(condition: string): string {
  const statement = entitySearchStatement(
    {
      queryText: '$1::text',
      queryEmbedding: '$2::vector',
      matchCount: '$3::int',
      filter: '$4::jsonb',
      literalWeight: '$5::float',
      fullTextWeight: '$6::float',
      semanticWeight: '$7::float',
      rrfK: '$8::int',
      candidateLimit: '$9::int',
    },
    `\n  AND ${condition}`,
  )
  return entitySearchSelect(`(\n${statement}\n) AS hits`, '::float')
}

const searchDocumentsQuery = `
SELECT
  h.id,
  h.project_id AS "projectId",
  h.type,
  h.name,
  h.content,
  h.src,
  d.content_hash AS "contentHash",
  d.non_indexable_reason AS "nonIndexableReason",
  to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(h.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(h.metadata) AS metadata,
  h.literal_score as "textScore",
  h.keyword_score as "keywordScore",
  h.cosine_similarity as "vecScore",
  h.similarity as "totalScore",
  h.chunk_start_line AS "chunkStartLine",
  h.chunk_end_line AS "chunkEndLine",
  h.chunk_start_char AS "chunkStartChar",
  h.chunk_end_char AS "chunkEndChar"
FROM hybrid_search_documents($1, $2::vector, $3::int, $4::jsonb, $5::float, $6::float, $7::float, $8::float, $9::int, $10::int) WITH ORDINALITY AS h
JOIN documents d ON d.id = h.id
ORDER BY h.ordinality;
`

// ----------------------------------------------------------
// Direct name/src search for documents with OR-splitting
// Ranks: exact equality (3) > prefix (2) > contains (1). Top-10 cap.
//   $1: query_text
//   $2: limit (requested); capped to 10 internally
//   $3: jsonb filter { ids?: string[], types?: string[], projectIds?: string[] }
// ----------------------------------------------------------
const searchDocumentsByName = `
WITH base_documents AS (
  SELECT * FROM documents d
  WHERE (
    (NOT ($3 ? 'ids')) OR id = ANY (ARRAY(SELECT jsonb_array_elements_text($3->'ids')::uuid))
  )
  AND (
    (NOT ($3 ? 'types')) OR type = ANY (ARRAY(SELECT jsonb_array_elements_text($3->'types')))
  )
  AND (
    (NOT ($3 ? 'projectIds')) OR project_id = ANY (ARRAY(SELECT jsonb_array_elements_text($3->'projectIds')))
  )
),
-- Input-only normalization
raw_input AS (
  SELECT lower(trim(coalesce($1, ''))) AS raw
),
full_raw AS (
  SELECT raw FROM raw_input WHERE raw <> ''
),
last_seg AS (
  SELECT regexp_replace(raw, '^.*[\\/]', '') AS seg FROM raw_input
),
base_raw AS (
  SELECT lower(regexp_replace(seg, '\\.[^.]+$', '')) AS base FROM last_seg WHERE seg <> ''
),
normalized_query AS (
  SELECT regexp_replace(regexp_replace(ri.raw, '[-._/]+', ' ', 'g'), '[^[:alnum:] ]+', '', 'g') AS cleaned_text
  FROM raw_input ri
),
query_tokens AS (
  SELECT unnest(string_to_array(nq.cleaned_text, ' ')) AS tok
  FROM normalized_query nq
  WHERE nq.cleaned_text <> ''
),
scored AS (
  SELECT 
    d.id,
    d.project_id,
    d.type,
    d.name,
    d.content,
    d.src,
    d.content_hash,
    d.non_indexable_reason,
    d.created_at,
    d.updated_at,
    d.metadata,
    -- token-based strengths (best across tokens, name/src)
    GREATEST(
      COALESCE(MAX(CASE WHEN qt.tok IS NOT NULL AND lower(d.name) = qt.tok THEN 3 WHEN qt.tok IS NOT NULL AND lower(d.name) LIKE qt.tok || '%' THEN 2 WHEN qt.tok IS NOT NULL AND lower(d.name) LIKE '%' || qt.tok || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN qt.tok IS NOT NULL AND lower(d.src)  = qt.tok THEN 3 WHEN qt.tok IS NOT NULL AND lower(d.src)  LIKE qt.tok || '%' THEN 2 WHEN qt.tok IS NOT NULL AND lower(d.src)  LIKE '%' || qt.tok || '%' THEN 1 ELSE 0 END), 0)
    ) AS token_strength,
    -- full_raw strengths (best across name/src)
    GREATEST(
      COALESCE(MAX(CASE WHEN fr.raw IS NOT NULL AND lower(d.name) = fr.raw THEN 3 WHEN fr.raw IS NOT NULL AND lower(d.name) LIKE fr.raw || '%' THEN 2 WHEN fr.raw IS NOT NULL AND lower(d.name) LIKE '%' || fr.raw || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN fr.raw IS NOT NULL AND lower(d.src)  = fr.raw THEN 3 WHEN fr.raw IS NOT NULL AND lower(d.src)  LIKE fr.raw || '%' THEN 2 WHEN fr.raw IS NOT NULL AND lower(d.src)  LIKE '%' || fr.raw || '%' THEN 1 ELSE 0 END), 0)
    ) AS full_raw_strength,
    -- base_raw strengths (best across name/src)
    GREATEST(
      COALESCE(MAX(CASE WHEN br.base IS NOT NULL AND lower(d.name) = br.base THEN 3 WHEN br.base IS NOT NULL AND lower(d.name) LIKE br.base || '%' THEN 2 WHEN br.base IS NOT NULL AND lower(d.name) LIKE '%' || br.base || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN br.base IS NOT NULL AND lower(d.src)  = br.base THEN 3 WHEN br.base IS NOT NULL AND lower(d.src)  LIKE br.base || '%' THEN 2 WHEN br.base IS NOT NULL AND lower(d.src)  LIKE '%' || br.base || '%' THEN 1 ELSE 0 END), 0)
    ) AS base_strength,
    -- best strength by side
    GREATEST(
      COALESCE(MAX(CASE WHEN qt.tok IS NOT NULL AND lower(d.name) = qt.tok THEN 3 WHEN qt.tok IS NOT NULL AND lower(d.name) LIKE qt.tok || '%' THEN 2 WHEN qt.tok IS NOT NULL AND lower(d.name) LIKE '%' || qt.tok || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN fr.raw IS NOT NULL AND lower(d.name) = fr.raw THEN 3 WHEN fr.raw IS NOT NULL AND lower(d.name) LIKE fr.raw || '%' THEN 2 WHEN fr.raw IS NOT NULL AND lower(d.name) LIKE '%' || fr.raw || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN br.base IS NOT NULL AND lower(d.name) = br.base THEN 3 WHEN br.base IS NOT NULL AND lower(d.name) LIKE br.base || '%' THEN 2 WHEN br.base IS NOT NULL AND lower(d.name) LIKE '%' || br.base || '%' THEN 1 ELSE 0 END), 0)
    ) AS name_best_strength,
    GREATEST(
      COALESCE(MAX(CASE WHEN qt.tok IS NOT NULL AND lower(d.src) = qt.tok THEN 3 WHEN qt.tok IS NOT NULL AND lower(d.src) LIKE qt.tok || '%' THEN 2 WHEN qt.tok IS NOT NULL AND lower(d.src) LIKE '%' || qt.tok || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN fr.raw IS NOT NULL AND lower(d.src) = fr.raw THEN 3 WHEN fr.raw IS NOT NULL AND lower(d.src) LIKE fr.raw || '%' THEN 2 WHEN fr.raw IS NOT NULL AND lower(d.src) LIKE '%' || fr.raw || '%' THEN 1 ELSE 0 END), 0),
      COALESCE(MAX(CASE WHEN br.base IS NOT NULL AND lower(d.src) = br.base THEN 3 WHEN br.base IS NOT NULL AND lower(d.src) LIKE br.base || '%' THEN 2 WHEN br.base IS NOT NULL AND lower(d.src) LIKE '%' || br.base || '%' THEN 1 ELSE 0 END), 0)
    ) AS src_best_strength,
    length(d.name) AS name_len
  FROM base_documents d
  LEFT JOIN query_tokens qt ON TRUE
  LEFT JOIN full_raw fr ON TRUE
  LEFT JOIN base_raw br ON TRUE
  GROUP BY d.id, d.project_id, d.type, d.name, d.content, d.src, d.content_hash, d.non_indexable_reason, d.created_at, d.updated_at, d.metadata
)
SELECT
  id,
  project_id AS "projectId",
  type,
  name,
  content,
  src,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata,
  NULL::float AS "textScore",
  NULL::float AS "keywordScore",
  NULL::float AS "vecScore",
  GREATEST(name_best_strength, src_best_strength)::float AS "totalScore"
FROM scored
WHERE GREATEST(name_best_strength, src_best_strength) > 0
ORDER BY
  GREATEST(name_best_strength, src_best_strength) DESC,
  (full_raw_strength > 0)::int DESC,
  (token_strength > 0)::int DESC,
  (base_strength > 0)::int DESC,
  (CASE WHEN name_best_strength >= src_best_strength THEN 1 ELSE 0 END) DESC,
  name_len ASC,
  name ASC,
  updated_at DESC
LIMIT LEAST(COALESCE($2::int, 10), 10);
`

// ----------------------------------------------------------
// Match entities by JSON content containment with filters
//   $1: jsonb pattern to match (content @> $1)
//   $2: jsonb filter { ids?: string[], types?: string[], projectIds?: string[] }
//   $3: int limit (optional)
// ----------------------------------------------------------
const matchEntities = `
SELECT
  id,
  project_id AS "projectId",
  type,
  content,
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM entities
WHERE ($1::jsonb IS NULL OR content @> $1::jsonb)
  AND (
    $2::jsonb IS NULL
    OR (
      (NOT ($2 ? 'ids') OR id = ANY (ARRAY(SELECT jsonb_array_elements_text($2->'ids')::uuid)))
      AND (NOT ($2 ? 'types') OR type = ANY (ARRAY(SELECT jsonb_array_elements_text($2->'types'))))
      AND (NOT ($2 ? 'projectIds') OR project_id = ANY (ARRAY(SELECT jsonb_array_elements_text($2->'projectIds'))))
    )
  )
ORDER BY updated_at DESC
LIMIT COALESCE($3::int, 100);
`

// ----------------------------------------------------------
// Match documents by filters only (types/ids/projectIds)
//   $1: jsonb filter { ids?: string[], types?: string[], projectIds?: string[] } | null
//   $2: int limit (optional)
// ----------------------------------------------------------
const matchDocuments = `
SELECT
  id,
  project_id AS "projectId",
  type,
  src,
  name,
  content,
  content_hash AS "contentHash",
  non_indexable_reason AS "nonIndexableReason",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata
FROM documents
WHERE (
  $1::jsonb IS NULL
  OR (
    (NOT ($1 ? 'ids') OR id = ANY (ARRAY(SELECT jsonb_array_elements_text($1->'ids')::uuid)))
    AND (NOT ($1 ? 'types') OR type = ANY (ARRAY(SELECT jsonb_array_elements_text($1->'types'))))
    AND (NOT ($1 ? 'projectIds') OR project_id = ANY (ARRAY(SELECT jsonb_array_elements_text($1->'projectIds'))))
  )
)
ORDER BY updated_at DESC
LIMIT COALESCE($2::int, 100);
`

// Clear helpers
const clearDocuments = `TRUNCATE TABLE document_chunks, documents RESTART IDENTITY;`
const clearDocumentsByProject = `DELETE FROM documents WHERE project_id = ANY($1::text[]);`
const clearEntitiesByProject = `DELETE FROM entities WHERE project_id = ANY($1::text[]);`
const clearEntitiesByProjectAndType = `DELETE FROM entities WHERE project_id = ANY($1::text[]) AND type = ANY($2::text[]);`

// Project id rename: $1 is the id rows move from, $2 the id they move to.
const findProjectIdRenameConflicts = `
SELECT 'documents' AS "table", f.src, NULL::text AS type, NULL::text AS "externalKey"
FROM documents f
WHERE f.project_id = $1::text
  AND EXISTS (SELECT 1 FROM documents t WHERE t.project_id = $2::text AND t.src = f.src)
UNION ALL
SELECT 'entities' AS "table", NULL::text AS src, f.type, f.external_key AS "externalKey"
FROM entities f
WHERE f.project_id = $1::text
  AND f.external_key IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM entities t
    WHERE t.project_id = $2::text AND t.type = f.type AND t.external_key = f.external_key
  )
ORDER BY 1, 2, 3, 4;
`

const countProjectIdRename = `
SELECT
  (SELECT count(*) FROM entities WHERE project_id = $1::text)::int AS entities,
  (SELECT count(*) FROM documents WHERE project_id = $1::text)::int AS documents,
  (SELECT count(*) FROM document_chunks WHERE project_id = $1::text)::int AS "documentChunks";
`

const preserveUpdatedAt = `SET LOCAL thefactory.preserve_updated_at = 'on';`

// $1: project id, $2: text[] of top-level content keys that may hold a project reference.
const selectProjectRenameCandidates = `
SELECT id, content FROM entities WHERE project_id = $1::text AND content ?| $2::text[];
`

// $1: jsonb array of { id, content, content_string }.
const updateRenamedEntityContents = `
UPDATE entities e
SET content = v.content, content_string = v.content_string
FROM jsonb_to_recordset($1::jsonb) AS v(id uuid, content jsonb, content_string text)
WHERE e.id = v.id;
`

const moveProjectEntities = `UPDATE entities SET project_id = $2::text WHERE project_id = $1::text;`
const moveProjectDocuments = `UPDATE documents SET project_id = $2::text WHERE project_id = $1::text;`
const moveProjectDocumentChunks = `UPDATE document_chunks SET project_id = $2::text WHERE project_id = $1::text;`

// The full entity-shaped projection (every field on the published `Entity` type), shared by the
// dynamic entity-query builder so its rows match the static SELECTs. Keep in sync with the column
// list the static entity queries project (asserted by tests/sql-projections.test.ts).
// `contentExpr` lets the dynamic builder swap the `content` column for a projected jsonb expression
// (e.g. `content #- '{series}'`) so an omit is applied in SQL — the heavy jsonb is never read off
// the socket — instead of being dropped in JS after every row is fully materialised.
export function entitySelectColumns(contentExpr: string = 'content'): string {
  const contentCol = contentExpr === 'content' ? 'content' : `${contentExpr} AS content`
  return `
  id,
  project_id AS "projectId",
  type,
  ${contentCol},
  should_embed AS "shouldEmbed",
  external_key AS "externalKey",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
  to_jsonb(metadata) AS metadata`
}

export const ENTITY_SELECT_COLUMNS = entitySelectColumns()

export const SQL = {
  schema,
  hybridSearch,

  deleteEntity,
  getEntityById,
  getEntityByExternalKey,
  insertEntity,
  upsertEntity,
  updateEntity,
  searchEntitiesQuery,
  matchEntities,
  clearEntitiesByProject,
  clearEntitiesByProjectAndType,
  // Improved entity searches (ids only)
  searchEntitiesForKeywords,
  searchEntitiesForExact,

  // Documents
  deleteDocument,
  listDocumentSrcs,
  deleteDocumentsBySrc,
  getDocumentById,
  getDocumentBySrc,
  getChangingDocuments,
  refreshDocumentFingerprints,
  deleteDocumentChunks,
  insertDocumentChunks,
  findChunkEmbeddings,
  findStaleDocumentSrcs,
  upsertDocument,
  upsertNonIndexableDocument,
  insertDocument,
  keywordSearchDocumentsForPaths,
  literalSearchDocumentsForPaths,
  updateDocument,
  searchDocumentsForPaths,
  searchDocumentsForKeywords,
  searchDocumentsForExact,
  searchDocumentsQuery,
  searchDocumentsByName,
  matchDocuments,
  clearDocuments,
  clearDocumentsByProject,

  // Project id rename
  findProjectIdRenameConflicts,
  countProjectIdRename,
  preserveUpdatedAt,
  selectProjectRenameCandidates,
  updateRenamedEntityContents,
  moveProjectEntities,
  moveProjectDocuments,
  moveProjectDocumentChunks,
}

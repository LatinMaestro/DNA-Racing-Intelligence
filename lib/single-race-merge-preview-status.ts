const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// Reservations are minted by PostgreSQL md5(...)::uuid, without RFC version bits.
const uploadBatchIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const sha = /^[0-9a-f]{64}$/u;
const runtimeRolePattern = /^[a-z_][a-z0-9_]{0,62}$/u;

export type SingleRaceMergePreviewReference = Readonly<{
  uploadBatchId: string;
  uploadRequestFingerprint: string;
}>;

export type SingleRaceMergePreviewFileReference = Readonly<{
  uploadIdempotencyKey: string;
  uploadRequestFingerprint: string;
}>;

type PreviewReference =
  SingleRaceMergePreviewReference | SingleRaceMergePreviewFileReference;

export type SingleRaceMergePreviewSummary = Readonly<{
  sourceRows: number;
  acceptedRows: number;
  rejectedRows: number;
  warningRows: number;
}>;

export type SingleRaceMergePreviewStatus =
  | Readonly<{
      status: "unavailable" | "not_found" | "queued" | "processing" | "failed";
    }>
  | Readonly<{ status: "ready"; summary?: SingleRaceMergePreviewSummary }>
  | Readonly<{
      status: "blocked";
      blockingIssueCount: number;
      summary?: SingleRaceMergePreviewSummary;
    }>;

type DatabaseInput = Readonly<{
  databaseUrl: string;
  databaseOwnerId: string;
  authenticatedOwnerId: string;
  runtimeRole: string;
}> &
  Readonly<{
    uploadBatchId: string | null;
    uploadIdempotencyKey: string | null;
    uploadRequestFingerprint: string;
  }>;

const readStatusSql = `
SELECT dispatch.state AS dispatch_state, processing.state AS processing_state,
       prepared.confirmable, prepared.blocking_issue_count,
       staged.source_rows::text, staged.accepted_rows::text,
       staged.rejected_rows::text, staged.warning_rows::text
FROM dna.import_upload_batch upload
JOIN dna.app_owner owner
  ON owner.id = upload.owner_id AND owner.clerk_user_id = $2
JOIN pg_catalog.pg_roles role
  ON role.rolname = session_user AND role.rolname = $5
  AND current_user = session_user
  AND NOT (role.rolsuper OR role.rolbypassrls OR role.rolcreaterole OR role.rolcreatedb)
LEFT JOIN dna.import_preview_dispatch dispatch
  ON dispatch.owner_id = upload.owner_id AND dispatch.upload_batch_id = upload.id
  AND dispatch.upload_request_fingerprint_sha256 = upload.request_fingerprint_sha256
LEFT JOIN dna.import_preview_processing processing
  ON processing.owner_id = dispatch.owner_id AND processing.preview_dispatch_id = dispatch.id
  AND processing.upload_batch_id = upload.id
  AND processing.upload_request_fingerprint_sha256 = upload.request_fingerprint_sha256
LEFT JOIN dna.import_prepared_preview prepared
  ON prepared.owner_id = processing.owner_id AND prepared.preview_dispatch_id = processing.preview_dispatch_id
  AND prepared.upload_batch_id = upload.id
  AND prepared.upload_request_fingerprint_sha256 = upload.request_fingerprint_sha256
  AND prepared.upload_manifest_fingerprint_sha256 = processing.upload_manifest_fingerprint_sha256
LEFT JOIN LATERAL (
  SELECT min(batch.source_rows) AS source_rows,
    min(batch.accepted_rows) AS accepted_rows,
    min(batch.rejected_rows) AS rejected_rows,
    min(batch.warning_rows) AS warning_rows
  FROM dna.import_verified_upload_object object
  JOIN dna.import_upload_file file
    ON file.owner_id = object.owner_id AND file.id = object.upload_file_id
    AND file.upload_batch_id = upload.id AND file.source_family = 'race_merge'
    AND object.advertised_byte_length = file.byte_length
    AND (object.provider_sha256 IS NULL OR object.provider_sha256 = file.sha256)
  JOIN dna.import_batch batch
    ON batch.owner_id = file.owner_id AND batch.id = file.id
    AND batch.source_type = file.source_family AND batch.checksum_sha256 = file.sha256
    AND batch.raw_object_key = object.object_id AND batch.status = 'validating'
  WHERE object.owner_id = prepared.owner_id
    AND object.upload_batch_id = prepared.upload_batch_id
    AND object.preview_dispatch_id = prepared.preview_dispatch_id
    AND prepared.file_count = 1 AND prepared.source_family_count = 1
  HAVING count(*) = 1
) staged ON true
WHERE upload.owner_id = $1::uuid
  AND (
    ($3::uuid IS NOT NULL AND $6::text IS NULL AND upload.id = $3::uuid)
    OR ($3::uuid IS NULL AND $6::text IS NOT NULL AND upload.idempotency_key = $6::text)
  )
  AND upload.request_fingerprint_sha256 = $4::character(64)
  AND upload.idempotency_key ~ '^single-race-merge-begin-[0-9a-f]{64}$'
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_class table_class
    WHERE table_class.oid IN (
      'dna.import_upload_batch'::regclass,
      'dna.import_preview_dispatch'::regclass,
      'dna.import_preview_processing'::regclass,
      'dna.import_prepared_preview'::regclass,
      'dna.import_verified_upload_object'::regclass,
      'dna.import_upload_file'::regclass,
      'dna.import_batch'::regclass
    )
    AND NOT (table_class.relrowsecurity AND table_class.relforcerowsecurity)
  )
  AND NOT COALESCE(pg_has_role(session_user, (
    SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'neon_superuser'
  ), 'MEMBER'), false)
LIMIT 1
`;

async function readStatusRows(
  input: DatabaseInput,
): Promise<readonly unknown[]> {
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(input.databaseUrl);
  const [, rows] = await sql.transaction(
    (transaction) => [
      transaction.query("SELECT set_config('app.owner_id', $1, true)", [
        input.databaseOwnerId,
      ]),
      transaction.query(readStatusSql, [
        input.databaseOwnerId,
        input.authenticatedOwnerId,
        input.uploadBatchId,
        input.uploadRequestFingerprint,
        input.runtimeRole,
        input.uploadIdempotencyKey,
      ]),
    ],
    {
      isolationLevel: "RepeatableRead",
      readOnly: true,
      fetchOptions: { signal: AbortSignal.timeout(10_000) },
    },
  );
  if (!rows) throw new Error("Preview status read returned no result set.");
  return rows;
}

function readPreparedSummary(
  row: Record<string, unknown>,
): SingleRaceMergePreviewSummary | null {
  function count(value: unknown): number {
    return typeof value === "string" && /^(0|[1-9][0-9]{0,15})$/u.test(value)
      ? Number(value)
      : Number.NaN;
  }
  const sourceRows = count(row.source_rows);
  const acceptedRows = count(row.accepted_rows);
  const rejectedRows = count(row.rejected_rows);
  const warningRows = count(row.warning_rows);
  if (
    ![sourceRows, acceptedRows, rejectedRows, warningRows].every(
      Number.isSafeInteger,
    ) ||
    acceptedRows + rejectedRows !== sourceRows ||
    warningRows > sourceRows
  )
    return null;
  return { sourceRows, acceptedRows, rejectedRows, warningRows };
}

export async function readSingleRaceMergePreviewStatus(
  resolveReference: () => PreviewReference,
  dependencies: Readonly<{
    enabled: boolean;
    configuredOwnerId: string | undefined;
    resolveAuthenticatedOwnerId: () => Promise<string | null>;
    databaseUrl: string | undefined;
    databaseOwnerId: string | undefined;
    runtimeRole: string | undefined;
    readRows?: (input: DatabaseInput) => Promise<readonly unknown[]>;
  }>,
): Promise<SingleRaceMergePreviewStatus> {
  if (!dependencies.enabled || !dependencies.configuredOwnerId)
    return { status: "unavailable" };
  try {
    const authenticatedOwnerId =
      await dependencies.resolveAuthenticatedOwnerId();
    if (authenticatedOwnerId !== dependencies.configuredOwnerId)
      return { status: "unavailable" };

    let reference;
    try {
      reference = resolveReference();
    } catch {
      return { status: "not_found" };
    }
    if (!reference || typeof reference !== "object")
      return { status: "not_found" };
    const batchId =
      "uploadBatchId" in reference ? reference.uploadBatchId : null;
    const idempotencyKey =
      "uploadIdempotencyKey" in reference
        ? reference.uploadIdempotencyKey
        : null;
    if (
      (batchId !== null
        ? typeof batchId !== "string" ||
          !uploadBatchIdPattern.test(batchId) ||
          idempotencyKey !== null
        : typeof idempotencyKey !== "string" ||
          !/^single-race-merge-begin-[0-9a-f]{64}$/u.test(idempotencyKey)) ||
      typeof reference.uploadRequestFingerprint !== "string" ||
      !sha.test(reference.uploadRequestFingerprint)
    )
      return { status: "not_found" };

    const { databaseOwnerId, databaseUrl, runtimeRole } = dependencies;
    if (
      !databaseUrl ||
      !databaseOwnerId ||
      !uuid.test(databaseOwnerId) ||
      !runtimeRole ||
      !runtimeRolePattern.test(runtimeRole)
    )
      return { status: "unavailable" };

    const rows = await (dependencies.readRows ?? readStatusRows)({
      uploadBatchId: batchId,
      uploadIdempotencyKey: idempotencyKey,
      uploadRequestFingerprint: reference.uploadRequestFingerprint,
      databaseOwnerId,
      databaseUrl,
      runtimeRole,
      authenticatedOwnerId,
    });
    if (rows.length === 0) return { status: "not_found" };
    if (rows.length !== 1 || !rows[0] || typeof rows[0] !== "object")
      return { status: "unavailable" };
    const row = rows[0] as Record<string, unknown>;
    if (row.processing_state === "complete") {
      const summary = readPreparedSummary(row);
      const counts = summary === null ? {} : { summary };
      if (row.confirmable === true && row.blocking_issue_count === 0)
        return { status: "ready", ...counts };
      if (
        row.confirmable === false &&
        typeof row.blocking_issue_count === "number" &&
        Number.isSafeInteger(row.blocking_issue_count) &&
        row.blocking_issue_count > 0
      )
        return {
          status: "blocked",
          blockingIssueCount: row.blocking_issue_count,
          ...counts,
        };
      return { status: "unavailable" };
    }
    if (row.processing_state === "failed" || row.dispatch_state === "failed")
      return { status: "failed" };
    if (row.processing_state === "processing") return { status: "processing" };
    if (row.dispatch_state === "pending" || row.dispatch_state === "queued")
      return { status: "queued" };
    return { status: "not_found" };
  } catch {
    return { status: "unavailable" };
  }
}

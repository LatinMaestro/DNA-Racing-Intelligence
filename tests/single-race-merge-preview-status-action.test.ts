import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkSingleRaceMergePreviewStatusAction,
  recoverSingleRaceMergePreviewStatusAction,
} from "../app/(private)/imports/actions";

const { auth, query, transaction, connect } = vi.hoisted(() => {
  const auth = vi.fn();
  const query = vi.fn();
  const transaction = vi.fn();
  const connect = vi.fn(() => ({ transaction }));
  return { auth, query, transaction, connect };
});
vi.mock("../lib/clerk-owner-session", () => ({
  authenticatedClerkOwnerId: auth,
}));
vi.mock("@neondatabase/serverless", () => ({ neon: connect }));

// A deterministic import reservation UUID is not constrained by RFC version/variant bits.
const batch = "10000000-0000-f000-1000-000000000001";
const owner = "10000000-0000-4000-8000-000000000002";
const reference = {
  uploadBatchId: batch,
  uploadRequestFingerprint: "a".repeat(64),
};
const testSeal = "b".repeat(64);
const testCandidate = {
  clientFileId: "single-race-merge-" + testSeal,
  sourceFamily: "race_merge" as const,
  originalFileName: "preview.csv",
  contentType: "text/csv",
  byteLength: 42,
  sha256: testSeal,
};
const privateCopy = "DO NOT LEAK private path or owner";
function setEnvironment(target = "preview") {
  vi.stubEnv("VERCEL_ENV", target);
  vi.stubEnv("ENABLE_PHASE0_REVIEW", "true");
  vi.stubEnv("DNA_SINGLE_RACE_MERGE_PREVIEW_ENABLED", "true");
  vi.stubEnv("AUTHORIZED_CLERK_USER_ID", "local-owner");
  vi.stubEnv("DATABASE_URL", "unused-local-unit-test");
  vi.stubEnv("DNA_DATABASE_OWNER_ID", owner);
  vi.stubEnv("DNA_DATABASE_RUNTIME_ROLE", "dna_app_runtime");
  auth.mockResolvedValue("local-owner");
}
function replyWith(rows: unknown[]) {
  transaction.mockImplementation(async (callback) => {
    callback({ query });
    return [[], rows];
  });
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  connect.mockImplementation(() => ({ transaction }));
});

describe("check private single-CSV preview status", () => {
  it("gates Preview before auth and rejects missing or wrong identity before database", async () => {
    setEnvironment("production");
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({ status: "unavailable" });
    expect(auth).not.toHaveBeenCalled();
    setEnvironment();
    for (const identity of [null, "other-owner"]) {
      auth.mockResolvedValue(identity);
      await expect(
        checkSingleRaceMergePreviewStatusAction(reference),
      ).resolves.toEqual({ status: "unavailable" });
    }
    expect(connect).not.toHaveBeenCalled();
  });
  it("does not open the database for a malformed batch or fingerprint", async () => {
    setEnvironment();
    for (const request of [
      { ...reference, uploadBatchId: "invalid" },
      { ...reference, uploadRequestFingerprint: "a".repeat(65) },
    ])
      await expect(
        checkSingleRaceMergePreviewStatusAction(request),
      ).resolves.toEqual({ status: "not_found" });
    expect(connect).not.toHaveBeenCalled();
  });
  it.each([
    [{ dispatch_state: "pending" }, { status: "queued" }],
    [{ dispatch_state: "queued" }, { status: "queued" }],
    [{ dispatch_state: "failed" }, { status: "failed" }],
    [
      { dispatch_state: "queued", processing_state: "processing" },
      { status: "processing" },
    ],
    [
      { dispatch_state: "queued", processing_state: "failed" },
      { status: "failed" },
    ],
    [
      {
        dispatch_state: "queued",
        processing_state: "complete",
        confirmable: true,
        blocking_issue_count: 0,
      },
      { status: "ready" },
    ],
    [
      {
        dispatch_state: "queued",
        processing_state: "complete",
        confirmable: false,
        blocking_issue_count: 2,
      },
      { status: "blocked", blockingIssueCount: 2 },
    ],
    [
      {
        dispatch_state: "queued",
        processing_state: "complete",
        confirmable: true,
        blocking_issue_count: 2,
      },
      { status: "unavailable" },
    ],
  ])("returns only sanitized status for %j", async (row, output) => {
    setEnvironment();
    replyWith([
      { ...row, preview_id: privateCopy, failure_reason: privateCopy },
    ]);
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual(output);
    expect(transaction.mock.calls[0]?.[1]).toMatchObject({
      readOnly: true,
      isolationLevel: "RepeatableRead",
    });
    expect(query.mock.calls[0]?.[1]).toEqual([owner]);
    expect(query.mock.calls[1]?.[1]).toEqual([
      owner,
      "local-owner",
      batch,
      reference.uploadRequestFingerprint,
      "dna_app_runtime",
      null,
    ]);
    expect(query.mock.calls[1]?.[0]).toContain(
      "upload.request_fingerprint_sha256 = $4::character(64)",
    );
    expect(query.mock.calls[1]?.[0]).toContain("AND owner.clerk_user_id = $2");
    expect(query.mock.calls[1]?.[0]).toContain(
      "prepared.upload_manifest_fingerprint_sha256 = processing.upload_manifest_fingerprint_sha256",
    );
  });
  it("returns only reconciled parser counts on an exact completed preview", async () => {
    setEnvironment();
    const counts = {
      source_rows: "6",
      accepted_rows: "4",
      rejected_rows: "2",
      warning_rows: "1",
    };
    const ready = {
      dispatch_state: "queued",
      processing_state: "complete",
      confirmable: true,
      blocking_issue_count: 0,
    };
    const expected = {
      sourceRows: 6,
      acceptedRows: 4,
      rejectedRows: 2,
      warningRows: 1,
    };
    replyWith([{ ...ready, ...counts, preview_id: privateCopy }]);
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({ status: "ready", summary: expected });
    const [sql] = query.mock.calls[1]!;
    expect(sql).toContain(
      "object.preview_dispatch_id = prepared.preview_dispatch_id",
    );
    expect(sql).toContain("batch.checksum_sha256 = file.sha256");
    expect(sql).toContain("HAVING count(*) = 1");
    for (const invalid of [
      { accepted_rows: "5" },
      { warning_rows: "7" },
      { source_rows: "9007199254740992" },
      { accepted_rows: null },
    ]) {
      replyWith([{ ...ready, ...counts, ...invalid }]);
      await expect(
        checkSingleRaceMergePreviewStatusAction(reference),
      ).resolves.toEqual({ status: "ready" });
    }
    replyWith([{ ...ready, ...counts, processing_state: "processing" }]);
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({ status: "processing" });
    replyWith([
      { ...ready, ...counts, confirmable: false, blocking_issue_count: 2 },
    ]);
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({
      status: "blocked",
      blockingIssueCount: 2,
      summary: expected,
    });
  });

  it("treats no matched owner or batch/fingerprint as not found and sanitizes read errors", async () => {
    setEnvironment();
    replyWith([]);
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({ status: "not_found" });
    transaction.mockRejectedValue(new Error(privateCopy));
    await expect(
      checkSingleRaceMergePreviewStatusAction(reference),
    ).resolves.toEqual({ status: "unavailable" });
  });
});

describe("recover the existing preview from the exact local file", () => {
  it("does not inspect the selected file or open the database before owner auth", async () => {
    setEnvironment();
    auth.mockResolvedValue("other-owner");
    const adversarialCandidate = {
      ...testCandidate,
      get sha256(): string {
        throw new Error("must not inspect");
      },
    };
    await expect(
      recoverSingleRaceMergePreviewStatusAction(adversarialCandidate),
    ).resolves.toEqual({ status: "unavailable" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("derives the owner-scoped exact retry lookup and performs no write", async () => {
    setEnvironment();
    replyWith([{ dispatch_state: "queued" }]);
    await expect(
      recoverSingleRaceMergePreviewStatusAction(testCandidate),
    ).resolves.toEqual({ status: "queued" });
    expect(transaction.mock.calls[0]?.[1]).toMatchObject({ readOnly: true });
    expect(query).toHaveBeenCalledTimes(2);
    const [sql, args] = query.mock.calls[1]!;
    expect(sql).toContain("upload.idempotency_key = $6::text");
    expect(args).toMatchObject([
      owner,
      "local-owner",
      null,
      expect.stringMatching(/^[0-9a-f]{64}$/),
      "dna_app_runtime",
      "single-race-merge-begin-" + testSeal,
    ]);
    await recoverSingleRaceMergePreviewStatusAction({
      ...testCandidate,
      originalFileName: "renamed.csv",
    });
    const otherArgs = query.mock.calls[3]?.[1];
    expect(otherArgs[3]).not.toBe(args[3]);
    expect(otherArgs[5]).toBe(args[5]);
  });
});

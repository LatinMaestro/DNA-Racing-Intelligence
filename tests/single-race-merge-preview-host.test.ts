import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginSingleRaceMergePreviewAction,
  completeSingleRaceMergePreviewAction,
} from "../app/(private)/imports/actions";
import { importUploadRequestFingerprint } from "../lib/import-upload-intake-service";
import { singleRaceMergeUploadKeys } from "../lib/single-race-merge-preview-policy";

const { begin, complete } = vi.hoisted(() => ({
  begin: vi.fn(async () => ({ status: "identity_not_connected" })),
  complete: vi.fn(async () => ({ status: "identity_not_connected" })),
}));
vi.mock("../lib/import-owner-action-service", () => ({
  beginOwnerImportUpload: begin,
  completeOwnerImportUpload: complete,
}));

const sha256 = "a".repeat(64);
const keys = singleRaceMergeUploadKeys(sha256);
const candidate = {
  clientFileId: keys.clientFileId,
  sourceFamily: "race_merge" as const,
  originalFileName: "private.csv",
  contentType: "text/csv",
  byteLength: 62000739,
  sha256,
};
const request = { files: [candidate], idempotencyKey: keys.begin };
const completion = {
  uploadBatchId: "batch-1",
  uploadRequestFingerprint: importUploadRequestFingerprint(request),
  idempotencyKey: keys.complete,
  candidate,
};

function setEnvironment(target = "preview") {
  vi.stubEnv("VERCEL_ENV", target);
  vi.stubEnv("ENABLE_PHASE0_REVIEW", "true");
  vi.stubEnv("DNA_SINGLE_RACE_MERGE_PREVIEW_ENABLED", "true");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("private single-CSV host actions", () => {
  it("keeps production and unarmed preview off before invoking any importer", async () => {
    setEnvironment("production");
    await expect(beginSingleRaceMergePreviewAction(request)).resolves.toEqual({
      status: "not_configured",
    });
    await expect(
      completeSingleRaceMergePreviewAction(completion),
    ).resolves.toEqual({
      status: "not_configured",
    });
    setEnvironment();
    vi.stubEnv("DNA_SINGLE_RACE_MERGE_PREVIEW_ENABLED", "");
    await expect(beginSingleRaceMergePreviewAction(request)).resolves.toEqual({
      status: "not_configured",
    });
    expect(begin).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("reuses the existing owner-checked services for the same exact single-file fingerprint", async () => {
    setEnvironment();
    await expect(beginSingleRaceMergePreviewAction(request)).resolves.toEqual({
      status: "identity_not_connected",
    });
    await expect(
      completeSingleRaceMergePreviewAction(completion),
    ).resolves.toEqual({
      status: "identity_not_connected",
    });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("rejects other source files or mismatched fingerprints before the completion service", async () => {
    setEnvironment();
    await expect(
      beginSingleRaceMergePreviewAction({
        ...request,
        files: [candidate, candidate],
      }),
    ).rejects.toThrow("Select one");
    for (const altered of [
      { ...completion, uploadRequestFingerprint: "b".repeat(64) },
      {
        ...completion,
        candidate: { ...candidate, byteLength: candidate.byteLength + 1 },
      },
      {
        ...completion,
        candidate: { ...candidate, sourceFamily: "core_details" as const },
      },
    ]) {
      await expect(
        completeSingleRaceMergePreviewAction(altered),
      ).rejects.toThrow();
    }
    expect(begin).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });
});

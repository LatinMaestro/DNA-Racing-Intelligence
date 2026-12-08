"use client";

import { useRef, useState } from "react";
import {
  beginSingleRaceMergePreviewAction,
  checkSingleRaceMergePreviewStatusAction,
  completeSingleRaceMergePreviewAction,
  recoverSingleRaceMergePreviewStatusAction,
} from "@/app/(private)/imports/actions";
import { uploadReservedImportFiles } from "@/lib/import-direct-upload-client";
import {
  singleRaceMergeMaximumBytes,
  singleRaceMergeUploadKeys,
} from "@/lib/single-race-merge-preview-policy";

import type { ImportUploadCandidate } from "@/lib/import-upload-intake-service";
import type {
  SingleRaceMergePreviewReference,
  SingleRaceMergePreviewStatus,
  SingleRaceMergePreviewSummary,
} from "@/lib/single-race-merge-preview-status";

export function SingleRaceMergePreview() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [summary, setSummary] = useState<SingleRaceMergePreviewSummary | null>(
    null,
  );
  const pending = useRef(false);
  const [previewReference, setPreviewReference] =
    useState<SingleRaceMergePreviewReference | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [recoveryCandidate, setRecoveryCandidate] =
    useState<ImportUploadCandidate | null>(null);

  function showStatus(result: SingleRaceMergePreviewStatus) {
    setSummary("summary" in result ? (result.summary ?? null) : null);
    switch (result.status) {
      case "queued":
        setStatus("Your CSV is still queued for private preview.");
        break;
      case "processing":
        setStatus("Private preview is processing.");
        break;
      case "ready":
        setStatus(
          "Private preview prepared. This status check does not show whether it was applied to race history.",
        );
        break;
      case "blocked":
        setStatus(
          `Private preview found ${result.blockingIssueCount} blocking issues.`,
        );
        break;
      case "failed":
        setStatus("Private preview could not be prepared.");
        break;
      default:
        setStatus("Private preview status is unavailable.");
    }
  }

  async function checkStatus() {
    if ((!previewReference && !recoveryCandidate) || pending.current) return;
    setSummary(null);
    pending.current = true;
    setBusy(true);
    try {
      if (previewReference) {
        showStatus(
          await checkSingleRaceMergePreviewStatusAction(previewReference),
        );
      } else if (recoveryCandidate) {
        showStatus(
          await recoverSingleRaceMergePreviewStatusAction(recoveryCandidate),
        );
      }
    } catch {
      setStatus("Private preview status is unavailable.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function prepare() {
    if (!file || pending.current) return;
    if (
      file.size < 1 ||
      file.size > singleRaceMergeMaximumBytes ||
      !/\.csv$/iu.test(file.name)
    ) {
      setStatus("Select one non-empty Race Merge CSV of 100 MB or less.");
      return;
    }
    setSummary(null);
    pending.current = true;
    setBusy(true);
    setStatus("Checking the selected file…");
    try {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        await file.arrayBuffer(),
      );
      const sha256 = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const keys = singleRaceMergeUploadKeys(sha256);
      const candidate = {
        clientFileId: keys.clientFileId,
        sourceFamily: "race_merge" as const,
        originalFileName: file.name,
        contentType: "text/csv",
        byteLength: file.size,
        sha256,
      };
      const existing =
        await recoverSingleRaceMergePreviewStatusAction(candidate);
      if (existing.status !== "not_found") {
        if (existing.status !== "unavailable") {
          setRecoveryCandidate(candidate);
          setFile(null);
          if (fileInput.current) fileInput.current.value = "";
        }
        showStatus(existing);
        return;
      }
      const reservation = await beginSingleRaceMergePreviewAction({
        idempotencyKey: keys.begin,
        files: [candidate],
      });
      if (reservation.status !== "ready") {
        setStatus("The private upload is unavailable. No preview was started.");
        return;
      }
      setStatus("Preparing a private import preview…");
      const result = await uploadReservedImportFiles({
        reservation,
        candidates: [candidate],
        files: [{ clientFileId: keys.clientFileId, body: file }],
        completionIdempotencyKey: keys.complete,
        now: new Date(),
        transport: {
          async putPrivateObject({ targetToken, method, contentType, body }) {
            const target = new URL(targetToken);
            if (
              target.protocol !== "https:" ||
              target.username ||
              target.password ||
              target.port ||
              target.hash ||
              !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/u.test(
                target.hostname,
              )
            ) {
              throw new Error("Unexpected private upload destination.");
            }
            const response = await fetch(target, {
              method,
              headers: { "Content-Type": contentType },
              body,
              credentials: "omit",
              redirect: "error",
              referrerPolicy: "no-referrer",
            });
            if (!response.ok)
              throw new Error("Private upload did not complete.");
          },
        },
        completion: {
          completeUpload: (input) =>
            completeSingleRaceMergePreviewAction({ ...input, candidate }),
        },
      });

      if (
        result.status === "completed" &&
        result.completion.status === "queued_for_preview"
      ) {
        setStatus(
          "Your CSV is queued for private review. Race history has not changed.",
        );
        setPreviewReference({
          uploadBatchId: reservation.uploadBatchId,
          uploadRequestFingerprint: reservation.requestFingerprint,
        });
        setFile(null);
        if (fileInput.current) fileInput.current.value = "";
      } else {
        setStatus(
          "A preview was not confirmed. Retry the same file after checking the import service.",
        );
      }
    } catch {
      setStatus(
        "Could not confirm a preview. No race history was activated by this request.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="single-race-merge-heading"
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] p-6"
    >
      <h2 className="text-lg font-semibold" id="single-race-merge-heading">
        Preview one Race Merge CSV
      </h2>
      <p className="mt-3 text-sm">
        The existing importer checks the file privately. This step does not
        update race history.
      </p>
      <label
        htmlFor="single-race-merge-file"
        className="mt-4 block text-sm font-semibold"
      >
        Race Merge CSV
      </label>
      <input
        ref={fileInput}
        id="single-race-merge-file"
        accept=".csv,text/csv"
        type="file"
        disabled={busy}
        onChange={(event) => {
          setSummary(null);
          setPreviewReference(null);
          setRecoveryCandidate(null);
          setFile(event.currentTarget.files?.item(0) ?? null);
          setStatus("");
        }}
      />
      <button
        type="button"
        disabled={busy || !file}
        onClick={() => void prepare()}
        className="ml-2 rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold disabled:opacity-60"
      >
        Prepare or resume private preview
      </button>
      {summary ? (
        <div className="mt-3 text-sm">
          <p className="font-semibold">CSV validation summary</p>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1">
            <dt>Rows checked</dt>
            <dd>{summary.sourceRows}</dd>
            <dt>Passed validation</dt>
            <dd>{summary.acceptedRows}</dd>
            <dt>Did not pass validation</dt>
            <dd>{summary.rejectedRows}</dd>
            <dt>Rows with warnings</dt>
            <dd>{summary.warningRows}</dd>
          </dl>
          <p className="mt-1">
            These are CSV row counts, not races added to history.
          </p>
        </div>
      ) : null}
      {previewReference || recoveryCandidate ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void checkStatus()}
          className="ml-2 rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          Check preview status
        </button>
      ) : null}
      <p role="status" className="mt-3 text-sm">
        {status}
      </p>
    </section>
  );
}

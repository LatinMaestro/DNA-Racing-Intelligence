"use client";

import { useRef, useState } from "react";
import {
  beginSingleRaceMergePreviewAction,
  completeSingleRaceMergePreviewAction,
} from "@/app/(private)/imports/actions";
import { uploadReservedImportFiles } from "@/lib/import-direct-upload-client";
import {
  singleRaceMergeMaximumBytes,
  singleRaceMergeUploadKeys,
} from "@/lib/single-race-merge-preview-policy";

export function SingleRaceMergePreview() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const pending = useRef(false);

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
        setFile(null);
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
        id="single-race-merge-file"
        accept=".csv,text/csv"
        type="file"
        disabled={busy}
        onChange={(event) => {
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
        {busy ? "Preparing…" : "Prepare private preview"}
      </button>
      <p role="status" className="mt-3 text-sm">
        {status}
      </p>
    </section>
  );
}

/** The one-file UI is for private staging/preview, never Production activation. */
export function singleRaceMergePreviewEnabled(
  environment: NodeJS.ProcessEnv,
): boolean {
  return (
    environment.VERCEL_ENV === "preview" &&
    environment.ENABLE_PHASE0_REVIEW === "true" &&
    environment.DNA_SINGLE_RACE_MERGE_PREVIEW_ENABLED === "true"
  );
}

export const singleRaceMergeMaximumBytes = 100_000_000;

export function singleRaceMergeUploadKeys(sha256: string) {
  return {
    clientFileId: `single-race-merge-${sha256}`,
    begin: `single-race-merge-begin-${sha256}`,
    complete: `single-race-merge-complete-${sha256}`,
  };
}

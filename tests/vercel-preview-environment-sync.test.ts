import { describe, expect, it, vi } from "vitest";

import {
  preflightVercelPreviewAccess,
  previewEnvironmentSpecification,
  syncPreviewEnvironment,
} from "../scripts/vercel-preview-environment-sync.mjs";
import type {
  PreviewEnvironmentFetcher,
  PreviewEnvironmentRunner,
} from "../scripts/vercel-preview-environment-sync.mjs";

const validEnvironment = {
  AUTHORIZED_CLERK_USER_ID: "user_owner-value",
  DATABASE_URL:
    "postgresql://dna_app_runtime:private@ep-misty-paper-a796pgn0-pooler.ap-southeast-2.aws.neon.tech/neondb?sslmode=require",
  DNA_DATABASE_OWNER_ID: "database-owner-id",
  DNA_DATABASE_RUNTIME_ROLE: "dna_app_runtime",
  ENABLE_PHASE0_REVIEW: "true",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "cloudflare-private-token",
  CLOUDFLARE_ANALYTICS_API_TOKEN: "cloudflare-analytics-private-token",
  DNA_R2_ACCESS_KEY_ID: "private-r2-access-key",
  DNA_R2_SECRET_ACCESS_KEY: "private-r2-secret-key",
  DNA_RACE_MERGE_EVIDENCE_BRIDGE_ENABLED: "true",
  DNA_RACE_MERGE_EVIDENCE_BRIDGE_NONCE: "b".repeat(64),
  DNA_R2_BUCKET_NAME: "dna-racing-import-preview",
  DNA_IMPORT_QUEUE_ID: "df7408e1d697475db4dbcdda1aa3e247",
  DNA_IMPORT_QUEUE_NAME: "dna-racing-import-preview",
  DNA_IMPORT_DEAD_LETTER_QUEUE_NAME: "dna-racing-import-preview-dlq",
  DNA_IMPORT_LIMIT_R2_STORAGE_BYTES: "9500000000",
  DNA_IMPORT_LIMIT_R2_CLASS_A_OPERATIONS: "800000",
  DNA_IMPORT_LIMIT_R2_CLASS_B_OPERATIONS: "8000000",
  DNA_IMPORT_LIMIT_NEON_STORAGE_BYTES: "950000000",
  DNA_IMPORT_LIMIT_QUEUE_BACKLOG_MESSAGES: "1",
  DNA_IMPORT_MINIMUM_HEADROOM_BASIS_POINTS: "0",
  DNA_IMPORT_MAXIMUM_MEASUREMENT_AGE_MILLISECONDS: "300000",
  VERCEL_TOKEN: "vercel-private-token",
  VERCEL_ORG_ID: "team_example",
  VERCEL_PROJECT_ID: "prj_example",
};

const inheritedEntries = [
  {
    id: "env_publishable",
    key: "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    target: ["production"],
    gitBranch: null,
  },
  {
    id: "env_secret",
    key: "CLERK_SECRET_KEY",
    target: ["production"],
    gitBranch: null,
  },
];

const sharedClerkEntries = inheritedEntries.map((entry) => ({
  ...entry,
  target: ["production", "preview"],
}));

const directPreviewEntries = previewEnvironmentSpecification(
  validEnvironment,
).map(({ name }, index) => ({
  id: `preview_${index}`,
  key: name,
  target: ["preview"],
  gitBranch: null,
}));

function response(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Vercel Preview environment synchronization", () => {
  it("preflights read-only project environment access without requiring downstream provider settings", async () => {
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async () =>
      response({ envs: sharedClerkEntries }),
    );

    await expect(
      preflightVercelPreviewAccess({
        environment: {
          VERCEL_TOKEN: validEnvironment.VERCEL_TOKEN,
          VERCEL_ORG_ID: validEnvironment.VERCEL_ORG_ID,
          VERCEL_PROJECT_ID: validEnvironment.VERCEL_PROJECT_ID,
        },
        fetcher,
      }),
    ).resolves.toEqual({ environmentVariableCount: 2 });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.vercel.com/v9/projects/prj_example/env?teamId=team_example&decrypt=false",
    );
    expect(fetcher.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it("reports an actionable preflight denial without exposing the token", async () => {
    const token = validEnvironment.VERCEL_TOKEN;
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(
      async () => new Response(`${token} forbidden`, { status: 403 }),
    );

    const error = await preflightVercelPreviewAccess({
      environment: {
        VERCEL_TOKEN: token,
        VERCEL_ORG_ID: validEnvironment.VERCEL_ORG_ID,
        VERCEL_PROJECT_ID: validEnvironment.VERCEL_PROJECT_ID,
      },
      fetcher,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain(
      "Vercel environment metadata lookup failed with HTTP 403",
    );
    expect(String(error)).not.toContain(token);
  });

  it("keeps direct Preview bindings bounded and secret where required", () => {
    const specification = previewEnvironmentSpecification(validEnvironment);
    expect(specification.map(({ name }) => name)).toEqual([
      "AUTHORIZED_CLERK_USER_ID",
      "DATABASE_URL",
      "DNA_DATABASE_OWNER_ID",
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_ANALYTICS_API_TOKEN",
      "DNA_R2_ACCESS_KEY_ID",
      "DNA_R2_SECRET_ACCESS_KEY",
      "CLOUDFLARE_ACCOUNT_ID",
      "DNA_RACE_MERGE_EVIDENCE_BRIDGE_ENABLED",
      "DNA_RACE_MERGE_EVIDENCE_BRIDGE_NONCE",
      "DNA_R2_BUCKET_NAME",
      "DNA_IMPORT_QUEUE_ID",
      "DNA_IMPORT_QUEUE_NAME",
      "DNA_IMPORT_DEAD_LETTER_QUEUE_NAME",
      "DNA_IMPORT_LIMIT_R2_STORAGE_BYTES",
      "DNA_IMPORT_LIMIT_R2_CLASS_A_OPERATIONS",
      "DNA_IMPORT_LIMIT_R2_CLASS_B_OPERATIONS",
      "DNA_IMPORT_LIMIT_NEON_STORAGE_BYTES",
      "DNA_IMPORT_LIMIT_QUEUE_BACKLOG_MESSAGES",
      "DNA_IMPORT_MINIMUM_HEADROOM_BASIS_POINTS",
      "DNA_IMPORT_MAXIMUM_MEASUREMENT_AGE_MILLISECONDS",
      "DNA_DATABASE_RUNTIME_ROLE",
      "ENABLE_PHASE0_REVIEW",
    ]);
    expect(
      specification
        .filter(({ visibility }) => visibility === "secret")
        .map(({ name }) => name),
    ).toEqual([
      "AUTHORIZED_CLERK_USER_ID",
      "DATABASE_URL",
      "DNA_DATABASE_OWNER_ID",
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_ANALYTICS_API_TOKEN",
      "DNA_R2_ACCESS_KEY_ID",
      "DNA_R2_SECRET_ACCESS_KEY",
    ]);
  });

  it("leaves existing Clerk bindings untouched and transfers Preview-only values over stdin", async () => {
    const runner = vi.fn<PreviewEnvironmentRunner>(() => ({
      status: 0,
      stdout: "",
      stderr: "",
    }));
    let metadataReads = 0;
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async (_input, init) => {
      expect(init?.method).toBeUndefined();
      expect(init?.body).toBeUndefined();
      metadataReads += 1;
      return response({
        envs: [
          ...sharedClerkEntries,
          ...(metadataReads === 1 ? [] : directPreviewEntries),
        ],
      });
    });

    const result = await syncPreviewEnvironment({
      environment: validEnvironment,
      runner,
      fetcher,
    });

    expect(result).toHaveLength(25);
    expect(runner).toHaveBeenCalledTimes(23);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [index, call] of runner.mock.calls.entries()) {
      expect(call[0]).toBe("vercel");
      expect(call[1]).toContain("preview");
      expect(call[1]).toContain("--force");
      expect(call[1]).not.toContain("--yes");
      if (index < 7) {
        expect(call[1]).toContain("--sensitive");
      } else {
        expect(call[1]).not.toContain("--sensitive");
      }
      expect(call[1]).not.toContain("--visibility");
      expect(call[1]).not.toContain("production");
      expect(call[1].join(" ")).not.toContain(call[2].input);
    }
    for (const call of fetcher.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("pk_live_");
      expect(JSON.stringify(call)).not.toContain("sk_live_");
    }
  });

  it("validates Preview metadata without modifying provider state", async () => {
    const runner = vi.fn<PreviewEnvironmentRunner>();
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async () =>
      response({
        envs: [...sharedClerkEntries, ...directPreviewEntries],
      }),
    );

    await expect(
      syncPreviewEnvironment({
        environment: validEnvironment,
        runner,
        fetcher,
        validateOnly: true,
      }),
    ).resolves.toHaveLength(25);
    expect(runner).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it.each([
    ["both keys are only in Production", inheritedEntries],
    [
      "the second key is only in Production",
      [sharedClerkEntries[0], inheritedEntries[1]],
    ],
    [
      "different Production and Preview entries exist",
      [
        ...inheritedEntries,
        {
          ...inheritedEntries[0],
          id: "split_publishable",
          target: ["preview"],
        },
      ],
    ],
    [
      "a branch-specific Preview override shadows the shared entry",
      [
        ...sharedClerkEntries,
        {
          ...sharedClerkEntries[1],
          id: "branch_secret",
          target: ["preview"],
          gitBranch: "main",
        },
      ],
    ],
  ])("does not write bindings if %s", async (_case, envs) => {
    const runner = vi.fn<PreviewEnvironmentRunner>();
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async () =>
      response({ envs }),
    );

    await expect(
      preflightVercelPreviewAccess({ environment: validEnvironment, fetcher }),
    ).rejects.toThrow("must already share its unbranched Production binding");
    await expect(
      syncPreviewEnvironment({
        environment: validEnvironment,
        fetcher,
        runner,
      }),
    ).rejects.toThrow("must already share its unbranched Production binding");

    expect(runner).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, init] of fetcher.mock.calls)
      expect(init?.method).toBeUndefined();
  });

  it("fails validation if an existing Clerk binding changes during synchronization", async () => {
    const runner = vi.fn<PreviewEnvironmentRunner>(() => ({ status: 0 }));
    const fetcher = vi
      .fn<PreviewEnvironmentFetcher>()
      .mockResolvedValueOnce(response({ envs: sharedClerkEntries }))
      .mockResolvedValueOnce(
        response({ envs: [...inheritedEntries, ...directPreviewEntries] }),
      );

    await expect(
      syncPreviewEnvironment({
        environment: validEnvironment,
        fetcher,
        runner,
      }),
    ).rejects.toThrow("must already share its unbranched Production binding");
    for (const [, args] of runner.mock.calls) {
      expect(args).not.toContain("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
      expect(args).not.toContain("CLERK_SECRET_KEY");
    }
  });

  it("fails closed for a Production database, missing owner, or disabled Preview", () => {
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DATABASE_URL:
          "postgresql://production_admin:private@ep-example.us-east-2.aws.neon.tech/neondb?sslmode=require",
      }),
    ).toThrow("runtime role");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DATABASE_URL:
          "postgresql://dna_app_runtime:private@ep-another-branch-pooler.ap-southeast-2.aws.neon.tech/neondb?sslmode=require",
      }),
    ).toThrow("approved Preview Neon endpoint");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DATABASE_URL:
          "postgresql://dna_app_runtime:private@ep-misty-paper-a796pgn0-pooler.ap-southeast-2.aws.neon.tech/another_database?sslmode=require",
      }),
    ).toThrow("approved Preview database");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DNA_DATABASE_OWNER_ID: "",
      }),
    ).toThrow("DNA_DATABASE_OWNER_ID");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        ENABLE_PHASE0_REVIEW: "0",
      }),
    ).toThrow("explicitly enable Preview");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        ENABLE_PHASE0_REVIEW: "1",
      }),
    ).toThrow("explicitly enable Preview");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DNA_RACE_MERGE_EVIDENCE_BRIDGE_NONCE: "invalid",
      }),
    ).toThrow("BRIDGE_NONCE");
    expect(() =>
      previewEnvironmentSpecification({
        ...validEnvironment,
        DNA_RACE_MERGE_EVIDENCE_BRIDGE_ENABLED: "false",
      }),
    ).toThrow("explicitly arm");
  });

  it("redacts direct secret values if Vercel rejects a transfer", async () => {
    const runner = vi.fn<PreviewEnvironmentRunner>(() => ({
      status: 1,
      stdout: "",
      stderr: `rejected ${validEnvironment.DATABASE_URL} ${validEnvironment.VERCEL_TOKEN}`,
    }));
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async () =>
      response({
        envs: inheritedEntries.map((entry) => ({
          ...entry,
          target: ["production", "preview"],
        })),
      }),
    );

    await expect(
      syncPreviewEnvironment({
        environment: validEnvironment,
        runner,
        fetcher,
      }),
    ).rejects.toThrow(/rejected \[REDACTED\] \[REDACTED\]/u);
  });

  it("preserves an actionable metadata HTTP status", async () => {
    const fetcher = vi.fn<PreviewEnvironmentFetcher>(async () =>
      response({ error: "forbidden" }, 403),
    );

    await expect(
      syncPreviewEnvironment({
        environment: validEnvironment,
        runner: vi.fn<PreviewEnvironmentRunner>(),
        fetcher,
      }),
    ).rejects.toThrow(
      "Vercel environment metadata lookup failed with HTTP 403",
    );
  });
});

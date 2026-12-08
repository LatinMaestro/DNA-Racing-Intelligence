import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const workflowPath =
  ".github/workflows/protected-private-preview-deployment.yml";

// Spawn only with explicit test fixture keys; never inherit deployment credentials.
function mockedChildEnv(values: Record<string, string>): NodeJS.ProcessEnv {
  return Object.assign(
    Object.create(null),
    values,
  ) as unknown as NodeJS.ProcessEnv;
}

describe("protected private Preview deployment workflow", () => {
  it("is manual, exact-main, Preview-only and fail-closed", async () => {
    const workflow = await readFile(workflowPath, "utf8");

    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).not.toMatch(/\b(push|pull_request|schedule):/u);
    expect(workflow).toContain('GITHUB_REF}" != "refs/heads/main"');
    expect(workflow).toContain('"${EXPECTED_MAIN_SHA}" != "${GITHUB_SHA}');
    expect(workflow).toContain(
      '"$(git rev-parse origin/main)" != "${GITHUB_SHA}"',
    );
    expect(workflow).toContain(
      `grep -Eq '\"deploymentEnabled\"[[:space:]]*:[[:space:]]*false' vercel.json`,
    );
    expect(workflow).toContain("--environment=preview");
    expect(workflow).toContain("npm install --global vercel@50.1.6");
    expect(workflow).toContain("deploy --yes");
    expect(workflow).not.toContain("deploy --prebuilt");
    expect(workflow).not.toContain("vercel build");
    expect(workflow).not.toMatch(/--prod(?:uction)?\b/u);
    expect(workflow).toContain("environment: preview");
    expect(workflow).toContain("VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}");
    expect(workflow).toContain(
      "AUTHORIZED_CLERK_USER_ID: ${{ secrets.AUTHORIZED_CLERK_USER_ID }}",
    );
    expect(workflow).toContain("DATABASE_URL: ${{ secrets.DATABASE_URL }}");
    expect(workflow).toContain(
      "DNA_DATABASE_OWNER_ID: ${{ secrets.DNA_DATABASE_OWNER_ID }}",
    );
    expect(workflow).toContain("DNA_DATABASE_RUNTIME_ROLE: dna_app_runtime");
    expect(workflow).toContain(
      "CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
    );
    expect(workflow).toContain(
      "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    );
    expect(workflow).toContain(
      "DNA_R2_ACCESS_KEY_ID: ${{ secrets.DNA_R2_ACCESS_KEY_ID }}",
    );
    expect(workflow).toContain(
      "DNA_R2_SECRET_ACCESS_KEY: ${{ secrets.DNA_R2_SECRET_ACCESS_KEY }}",
    );
    expect(workflow).toContain("DNA_R2_BUCKET_NAME: dna-racing-import-preview");
    expect(workflow).toContain(
      'DNA_IMPORT_LIMIT_R2_STORAGE_BYTES: "9500000000"',
    );
    expect(workflow).toContain(
      'DNA_IMPORT_LIMIT_R2_CLASS_A_OPERATIONS: "800000"',
    );
    expect(workflow).toContain(
      'DNA_IMPORT_LIMIT_R2_CLASS_B_OPERATIONS: "8000000"',
    );
    expect(workflow).toContain(
      'DNA_IMPORT_LIMIT_NEON_STORAGE_BYTES: "950000000"',
    );
    expect(workflow).toContain('DNA_IMPORT_LIMIT_QUEUE_BACKLOG_MESSAGES: "1"');
    expect(workflow).toContain(
      'DNA_RACE_MERGE_EVIDENCE_BRIDGE_ENABLED: "true"',
    );
    expect(workflow).toContain("openssl rand -hex 32");
    expect(workflow).toContain("::add-mask::");
    expect(workflow).toContain("DNA_RACE_MERGE_EVIDENCE_BRIDGE_NONCE=");
    expect(workflow).toContain('ENABLE_PHASE0_REVIEW: "true"');
    expect(workflow).toContain("synchronize_preview_runtime");
    expect(workflow).toContain("scripts/vercel-preview-environment-sync.mjs");
    expect(workflow).toContain("--preflight-access-only");
    expect(workflow).toContain("--environment=preview");
    expect(workflow).toContain("--validate-only");
    expect(workflow).toContain("401|403)");
    expect(workflow).toContain("302|303|307|308)");
    expect(workflow).toContain(
      "https://vercel.com/login*|https://vercel.com/sso-api*",
    );
    expect(workflow).toContain('--dump-header "${headers}"');
    expect(workflow).toContain(
      "The Preview did not fail closed to an unauthenticated request",
    );
    expect(workflow).toContain(
      "Configure exact-origin private R2 browser upload CORS",
    );
    expect(workflow).toContain(
      'const ruleId = "dna-private-preview-browser-put-v1";',
    );
    expect(workflow).toContain("GetBucketCorsCommand");
    expect(workflow).toContain("PutBucketCorsCommand");
    expect(workflow).toContain("R2 S3 CORS read authority is unavailable.");
    expect(workflow).toContain("R2 S3 CORS write authority is unavailable.");
    expect(workflow).toContain("AllowedOrigins: [origin]");
    expect(workflow).toContain('AllowedMethods: ["PUT"]');
    expect(workflow).toContain('AllowedHeaders: ["Content-Type"]');
    expect(workflow).toContain('ExposeHeaders: ["ETag"]');
    expect(workflow).toContain("MaxAgeSeconds: 3600");
    expect(workflow).toContain('method: "OPTIONS"');
    expect(workflow).toContain('"Access-Control-Request-Method": "PUT"');
    expect(workflow).toContain(
      '"Access-Control-Request-Headers": "content-type"',
    );
    expect(workflow).toContain("managed?.enabled !== false");
    expect(workflow).toContain("custom.domains.length !== 0");
    expect(workflow).toContain(
      "R2 browser CORS preflight verification failed.",
    );
    expect(workflow).not.toContain('AllowedOrigins: ["*"]');
    expect(workflow).not.toContain('AllowedMethods: ["GET", "PUT"]');
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("if: always()");
    expect(workflow).not.toMatch(/DNA_OPEN_LAB_API_KEY/u);

    const accessPreflight = workflow.indexOf("--preflight-access-only");
    const providerValidation = workflow.indexOf(
      "Validate protected Preview provider settings without exposure",
    );
    const dependencyInstall = workflow.indexOf("npm ci --ignore-scripts");
    expect(accessPreflight).toBeGreaterThan(-1);
    expect(accessPreflight).toBeLessThan(providerValidation);
    expect(accessPreflight).toBeLessThan(dependencyInstall);
  });

  it("treats dispatch inputs as data and only accepts a matching full lowercase SHA", async () => {
    const workflow = await readFile(workflowPath, "utf8");
    const match = workflow.match(
      /      - name: Require exact main and explicit Preview deployment arm\n([\s\S]+?)(?=\n      - name: )/u,
    );
    expect(match?.[1]).toContain(
      "EXPECTED_MAIN_SHA: ${{ inputs.expected_main_sha }}",
    );
    const shellBody = match?.[1]?.split("        run: |\n")[1];
    if (!shellBody) throw new Error("Missing workflow shell body");
    const script = shellBody
      .split("\n")
      .map((line) => line.slice(10))
      .join("\n");
    expect(script).toBeDefined();
    expect(script).not.toContain("${{");
    const sha = "a".repeat(40);
    const env = {
      GITHUB_REF: "refs/heads/main",
      EXPECTED_MAIN_SHA: sha,
      GITHUB_SHA: sha,
      DEPLOY_PROTECTED_PREVIEW: "true",
      SYNCHRONIZE_PREVIEW_RUNTIME: "true",
    };
    for (const [override, status, diagnostic] of [
      [{}, 0, ""],
      [{ EXPECTED_MAIN_SHA: "" }, 1, "full lowercase"],
      [{ EXPECTED_MAIN_SHA: "A".repeat(40) }, 1, "full lowercase"],
      [{ EXPECTED_MAIN_SHA: "b".repeat(40) }, 1, "does not match"],
      [
        { EXPECTED_MAIN_SHA: '$(printf "unexpected" >&2)' },
        1,
        "full lowercase",
      ],
      [{ GITHUB_SHA: "bad-head" }, 1, "full lowercase"],
      [{ GITHUB_REF: "refs/heads/other" }, 1, "only run from main"],
      [{ DEPLOY_PROTECTED_PREVIEW: "false" }, 1, "not explicitly armed"],
      [{ SYNCHRONIZE_PREVIEW_RUNTIME: "false" }, 1, "not explicitly armed"],
    ] as const) {
      const result = spawnSync("bash", ["-eu", "-c", script!], {
        encoding: "utf8",
        env: mockedChildEnv({ ...env, ...override }),
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(diagnostic);
    }
  });

  it("pins the optional CSV flag to only the one protected deployment", async () => {
    const workflow = await readFile(workflowPath, "utf8");
    expect(workflow).toMatch(
      /enable_single_race_merge_preview:\r?\n[^\n]+\n {8}required: true\r?\n {8}default: false\r?\n {8}type: boolean/u,
    );
    const match = workflow.match(
      /      - name: Build and deploy isolated Preview remotely\n([\s\S]+?)(?=\n      - name: )/u,
    );
    const step = match?.[1];
    expect(step).toBeDefined();
    const key = "DNA_SINGLE_RACE_MERGE_PREVIEW_ENABLED";
    expect(step).toContain(
      key + ": ${{ inputs.enable_single_race_merge_preview }}",
    );
    expect(workflow.replace(step!, "")).not.toContain(key);
    expect(step).not.toContain("--build-env");
    expect(step).not.toContain("vercel env");
    const script = step!
      .split("        run: |\n")[1]!
      .split("\n")
      .map((line) => line.slice(10))
      .join("\n");

    for (const flag of ["true", "false", "TRUE", "1", "", undefined]) {
      // A local fake command captures the actual argument vector. No real
      // Vercel binary, secrets, deployment, network or temp output.
      const result = spawnSync(
        "bash",
        [
          "-eu",
          "-c",
          "node() { echo 0123456789abcdef0123456789abcdef; }\n" +
            'vercel() { printf "%s\\n" "$@" >&2; echo https://private-preview.vercel.app; }\n' +
            script,
        ],
        {
          encoding: "utf8",
          env: mockedChildEnv({
            PATH: process.env.PATH ?? "/usr/bin:/bin",
            VERCEL_TOKEN: "not-a-real-token",
            GITHUB_OUTPUT: "/dev/null",
            GITHUB_SHA: "a".repeat(40),
            ...(flag === undefined ? {} : { [key]: flag }),
          }),
        },
      );
      if (flag === "true" || flag === "false") {
        expect(result.status).toBe(0);
        expect(result.stderr.trim().split("\n")).toEqual([
          "deploy",
          "--yes",
          "--target=preview",
          "--meta",
          "grovekindPreviewInvocation=0123456789abcdef0123456789abcdef",
          "--meta",
          "grovekindPreviewHead=" + "a".repeat(40),
          "--env",
          key + "=" + flag,
          "--token=not-a-real-token",
        ]);
      } else {
        expect(result.status).toBe(1);
        expect(result.stderr).toBe("");
        expect(result.stdout).toContain("not a boolean");
      }
    }
  });

  it("proves both protected routes before replacing the shared R2 CORS origin", async () => {
    const workflow = await readFile(workflowPath, "utf8");
    const privacy = workflow.indexOf(
      "name: Verify deployment is ready and private",
    );
    const cors = workflow.indexOf(
      "name: Configure exact-origin private R2 browser upload CORS",
    );
    expect(privacy).toBeGreaterThan(workflow.indexOf("id: deploy"));
    const identity = workflow.indexOf(
      "name: Require Vercel project Preview authentication",
    );
    expect(identity).toBeGreaterThan(privacy);
    expect(cors).toBeGreaterThan(identity);
    const nextStep = workflow.indexOf("\n      - name:", privacy);
    expect(nextStep).toBeGreaterThan(privacy);
    const step = workflow
      .slice(privacy, nextStep)
      .split("        run: |\n")[1]!;
    const script = step
      .split("\n")
      .map((line) => line.slice(10))
      .join("\n");
    const fakes = `
      vercel() { [[ "$1" = "inspect" && "$2" = "$PREVIEW_URL" ]]; }
      curl() {
        local headers="" url="\${!#}"
        while (($#)); do
          if [[ "$1" = "--dump-header" ]]; then
            headers="$2"
            break
          fi
          shift
        done
        if [[ "$url" = "$PREVIEW_URL/imports" ]]; then
          printf "%s\n" "checked /imports" >&2
          printf "Location: %s\r\n" "$MOCK_IMPORT_LOCATION" > "$headers"
          printf "%s" "$MOCK_IMPORT_STATUS"
        elif [[ "$url" = "$PREVIEW_URL/" ]]; then
          printf "%s\n" "checked /" >&2
          : > "$headers"
          printf "401"
        else
          return 1
        fi
      }
    `;
    for (const [status, location, expected] of [
      ["403", "", 0],
      ["302", "https://vercel.com/sso-api?url=private", 0],
      ["200", "", 1],
      ["302", "https://untrusted.invalid/login", 1],
    ] as const) {
      const result = spawnSync("bash", ["-eu", "-c", fakes + script], {
        encoding: "utf8",
        env: mockedChildEnv({
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          VERCEL_TOKEN: "not-a-real-token",
          PREVIEW_URL: "https://private-preview.vercel.app",
          MOCK_IMPORT_STATUS: status,
          MOCK_IMPORT_LOCATION: location,
        }),
      });
      expect(result.status, result.stdout + result.stderr).toBe(expected);
      expect(result.stderr.trim().split("\n")).toEqual([
        "checked /",
        "checked /imports",
      ]);
      if (expected === 0)
        expect(result.stdout).toContain("unauthenticated access is blocked");
      else
        expect(result.stdout).not.toContain(
          "unauthenticated access is blocked",
        );
    }
  });
});

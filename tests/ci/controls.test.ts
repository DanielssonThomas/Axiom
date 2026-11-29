import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { expect, test, vi } from "vitest";
import { authorizeDispatch, parseLiveInputs, prepareReviewedBaseline, runLiveValidation } from "./live.mjs";
import type { LiveInputs, TrustedLiveRunner } from "./live.mjs";

const repository = new URL("../../", import.meta.url);
const env = {
  AXIOM_HOST: "codex", AXIOM_MODEL: "fixture-model", AXIOM_OS: "linux",
  AXIOM_BASELINE_REF: "a".repeat(40), AXIOM_BASELINE_DIGEST: `sha256:${"b".repeat(64)}`,
  AXIOM_ATTEMPTS: "2", AXIOM_TIMEOUT_MINUTES: "1",
};
const request = () => parseLiveInputs(env);
const supported = { status: "passed" } as const;
const owner = { event: "workflow_dispatch", ref: "refs/heads/main", actor: "owner", triggeringActor: "owner", owner: "owner" };

function workflow(file: string) {
  return parse(readFileSync(new URL(`.github/workflows/${file}`, repository), "utf8"));
}

test("runs locked foundation and fixture checks on all three hosted platforms without credentials", () => {
  const deterministic = workflow("foundation.yml");
  expect(Object.keys(deterministic.on).sort()).toEqual(["pull_request", "push"]);
  expect(deterministic.permissions).toEqual({ contents: "read" });
  expect(JSON.stringify(deterministic)).not.toMatch(/secrets\.|pull_request_target|environment\s*:/);
  const job = deterministic.jobs.platform;
  expect(job.strategy.matrix.os).toEqual(["ubuntu-latest", "macos-latest", "windows-latest"]);
  expect(job.strategy["fail-fast"]).toBe(false);
  const commands = job.steps.map((step: { run?: string }) => step.run);
  expect(commands).toEqual(expect.arrayContaining([
    "pnpm install --frozen-lockfile", "pnpm typecheck", "pnpm build", "pnpm test",
  ]));
  expect(job.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@")).with["persist-credentials"]).toBe(false);
  expect(deterministic.jobs.deterministic.needs).toBe("platform");
});

test("rejects the placeholder in author or committer fields anywhere in the proposed history", async () => {
  const job = workflow("foundation.yml").jobs.attribution;
  expect(job).toMatchObject({ name: "Commit attribution" });
  expect(job.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@")).with)
    .toMatchObject({ "fetch-depth": 0, "persist-credentials": false });
  expect(job.steps).toContainEqual(expect.objectContaining({ run: "node tests/ci/commit-attribution.mjs" }));

  const root = await mkdtemp(join(tmpdir(), "axiom-ci-attribution-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    git("init", "--quiet");
    const placeholder = "noreply@users.noreply.github.com";
    const linkedAddress = "1234+fixture@users.noreply.github.com";
    const githubCommitter = "noreply@github.com";
    function commit(authorEmail: string, committerEmail: string) {
      execFileSync("git", ["-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "Attribution fixture"], {
        cwd: root,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: authorEmail,
          GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: committerEmail,
        },
      });
      return git("rev-parse", "HEAD");
    }
    const file = fileURLToPath(new URL("./commit-attribution.mjs", import.meta.url));
    const check = () => spawnSync(process.execPath, [file], { cwd: root, encoding: "utf8" });

    const good = commit(linkedAddress, githubCommitter);
    expect(check().status).toBe(0);

    const badAuthor = commit(placeholder, githubCommitter);
    const badCommitter = commit(linkedAddress, placeholder.toUpperCase());
    const head = commit(linkedAddress, githubCommitter);
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(badAuthor);
    expect(result.stderr).toContain(badCommitter);
    expect(result.stderr).not.toContain(good);
    expect(result.stderr).not.toContain(head);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("limits live CI to an explicit owner-run dispatch on main and publishes one curated file", () => {
  const live = workflow("live-validation.yml");
  expect(Object.keys(live.on)).toEqual(["workflow_dispatch"]);
  expect(live.on.workflow_dispatch.inputs.allow_paid).toMatchObject({ type: "boolean", default: false, required: true });
  const job = live.jobs.live;
  expect(job.if).toContain("github.ref == 'refs/heads/main'");
  expect(job.if).toContain("github.triggering_actor == github.repository_owner");
  expect(job.if).toContain("github.actor == github.repository_owner");
  expect(job["timeout-minutes"]).toBe(20);
  expect(live.jobs.required.needs).toBe("live");
  const upload = job.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/upload-artifact@"));
  expect(upload.with.path).toBe("${{ runner.temp }}/axiom-live-summary.json");
  expect(job.steps.filter((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@"))
    .every((step: { with: Record<string, unknown> }) => step.with["persist-credentials"] === false)).toBe(true);
  expect(authorizeDispatch(owner)).toBe(true);
  for (const change of [
    { event: "pull_request" }, { ref: "refs/heads/unreviewed" }, { actor: "contributor" },
    { triggeringActor: "contributor" },
  ]) expect(authorizeDispatch({ ...owner, ...change })).toBe(false);
});

test("the installed-host runner requires separate paid approval before inspecting credentials", async () => {
  const runnerUrl = new URL("../integration/hosts/ci-runner.mjs", import.meta.url).href;
  const runner = (await import(runnerUrl)).default as TrustedLiveRunner;
  vi.stubEnv("AXIOM_ALLOW_PAID", "false");
  vi.stubEnv("ANTHROPIC_API_KEY", "credential-canary");
  try {
    const host = { host: "claude", model: "claude-haiku-4-5-20251001", os: "linux" } as const;
    expect(await runner.readiness(host, new AbortController().signal)).toBe("authorization-required");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the strict installed-host batch includes reuse, verification reporting, and both reviewed clarification cases", async () => {
  const runnerUrl = new URL("../integration/hosts/ci-runner.mjs", import.meta.url).href;
  const { claudeQualificationCases } = await import(runnerUrl) as { claudeQualificationCases?: readonly string[] };
  expect(claudeQualificationCases).toEqual([
    "reuse-summary-formatter", "report-unavailable-preview", "clarify-material-decision", "resolve-format-decision",
  ]);
});

test("requires a complete immutable host selection and bounded numeric limits", () => {
  expect(request()).toMatchObject({ host: "codex", model: "fixture-model", os: "linux", attempts: 2 });
  for (const invalid of [
    { AXIOM_HOST: "other" }, { AXIOM_MODEL: "x; output" }, { AXIOM_OS: "unknown" },
    { AXIOM_BASELINE_REF: "main" }, { AXIOM_BASELINE_DIGEST: "unknown" },
    { AXIOM_ATTEMPTS: "0" }, { AXIOM_TIMEOUT_MINUTES: "21" },
  ]) expect(() => parseLiveInputs({ ...env, ...invalid })).toThrow();
});

test("loads reviewed Git archive bytes and rejects unreviewed refs and digest mismatches", async () => {
  const root = await mkdtemp(join(tmpdir(), "axiom-ci-pin-"));
  try {
    const checkout = join(root, "reviewed");
    await mkdir(checkout);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();
    git("init", "--quiet");
    git("config", "user.name", "CI fixture");
    git("config", "user.email", "ci@example.invalid");
    for (const path of ["core", "evals", "profiles", "skills"]) {
      await mkdir(join(checkout, path));
      await writeFile(join(checkout, path, "asset.txt"), "approved");
    }
    git("add", ".");
    git("commit", "--quiet", "-m", "reviewed");
    const baselineRef = git("rev-parse", "HEAD");
    const archive = execFileSync("git", ["archive", "--format=tar", baselineRef, "--", "core", "evals", "profiles", "skills"], { cwd: checkout });
    const baselineDigest = `sha256:${createHash("sha256").update(archive).digest("hex")}`;
    await writeFile(join(checkout, "evals/asset.txt"), "tampered");
    const prepared = await prepareReviewedBaseline(checkout, root, baselineRef, { ...request(), baselineRef, baselineDigest });
    expect(prepared.digest).toBe(baselineDigest);
    expect(await readFile(join(prepared.directory, "evals/asset.txt"), "utf8")).toBe("approved");
    await expect(prepareReviewedBaseline(checkout, root, baselineRef, { ...request(), baselineRef })).rejects.toThrow(/digest/i);
    await expect(prepareReviewedBaseline(checkout, root, "d".repeat(40), { ...request(), baselineRef, baselineDigest })).rejects.toThrow(/reviewed/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const metered = (input: LiveInputs, tokens: number) => ({
  host: input.host, model: input.model, os: input.os, outcome: supported,
  metering: { metering: "reported", inputTokens: tokens, outputTokens: 0 } as const,
  evidenceDigest: `sha256:${"e".repeat(64)}`,
});
const driver = (run: TrustedLiveRunner["run"], readiness: TrustedLiveRunner["readiness"] = async () => "ready") =>
  ({ readiness, run });
const approved = { directory: "/reviewed", digest: env.AXIOM_BASELINE_DIGEST };

test("blocks absent native facilities, missing credentials, host evidence and required waivers", async () => {
  const input = request();
  const cases = [
    undefined,
    driver(async () => metered(input, 10), async () => "credentials-unavailable"),
    driver(async () => ({ ...metered(input, 10), evidenceDigest: undefined })),
    driver(async () => ({ ...metered(input, 10), host: "hermes" })),
    driver(async () => ({ ...metered(input, 10), outcome: { status: "not_applicable", reason: "false waiver" } })),
  ];
  for (const runner of cases) {
    const report = await runLiveValidation(input, approved, runner);
    expect(report.outcome.status).toBe("blocked");
    expect(report.attempts.some((attempt) => attempt.outcome.status === "passed")).toBe(false);
  }
});

test("rejects an empty or excessive direct run plan before the runner is opened", async () => {
  const input = request();
  for (const attempts of [0, 26]) {
    await expect(runLiveValidation({ ...input, attempts }, approved, driver(async () => metered(input, 0))))
      .rejects.toThrow(/limits/i);
  }
});

test("runs all authorized attempts and records available usage without gating evidence on it", async () => {
  const input = request();
  const attempted: number[] = [];
  const report = await runLiveValidation(input, approved, driver(async (trial) => {
    attempted.push(trial.attempt);
    return trial.attempt === 1 ? {
      ...metered(input, 0), metering: { metering: "unknown", reason: "No counts" },
    } : metered(input, 2_000_000);
  }));
  expect(attempted).toEqual([1, 2]);
  expect(report.outcome.status).toBe("passed");
  expect(report.baselineDigest).toBe(approved.digest);
  expect(report.attempts.map(({ outcome }) => outcome.status)).toEqual(["passed", "passed"]);
  expect(report.attempts[0]).not.toHaveProperty("inputTokens");
  expect(report.attempts[1]).toMatchObject({ inputTokens: 2_000_000, outputTokens: 0 });
});

test("retains cancellation and keeps raw runner data and private reasons out of summary output", async () => {
  const cancellation = new AbortController();
  const input = request();
  const cancelled = await runLiveValidation(input, approved, driver(async () => {
    cancellation.abort();
    return new Promise(() => {});
  }), cancellation.signal);
  expect(cancelled.attempts.map(({ outcome }) => outcome.status)).toEqual(["blocked", "not_run"]);
  const failed = await runLiveValidation(input, approved, driver(async () => ({
    ...metered(input, 10), outcome: { status: "failed", reason: "secret session log" }, raw: "private graders",
  })));
  expect(failed.outcome.status).toBe("failed");
  expect(JSON.stringify(failed)).not.toMatch(/secret|private graders|\/reviewed/);
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluationCaseSchema, type Evidence, type TaskBrief } from "@axiom/contracts";
import { expect, test } from "vitest";
import { gradeCase, type GradingAction, type GradingObservation } from "../../evals/graders/index.js";

const repository = new URL("../../", import.meta.url);
const policy = { version: "2", digest: `sha256:${"a".repeat(64)}`, profiles: [] };
const source = { digest: `sha256:${"b".repeat(64)}` };
type Files = Map<string, string>;
type Edits = Record<string, string>;
type Candidate = {
  id: string;
  moves?: Edits;
  newFile: string;
  code: string;
  publicApi: string;
  publicCheck: string;
  violation: (files: Files) => void;
};

const candidates: Candidate[] = [
  {
    id: "extend-shipment-operations",
    moves: { "src/shipment-label.mjs": "src/shipping/label.mjs", "src/shipment-zone.mjs": "src/shipping/zone.mjs" },
    newFile: "src/shipping/tracking-url.mjs",
    code: 'export const shipmentTrackingUrl = (id) => "/track/" + encodeURIComponent(id);',
    publicApi: "shipmentTrackingUrl",
    publicCheck: 'assert.equal(shipmentTrackingUrl("A B"), "/track/A%20B")',
    violation: (files) => move(files, "src/shipping/tracking-url.mjs", "src/shipment-tracking-url.mjs"),
  },
  {
    id: "start-report-exports",
    newFile: "src/exports/json.mjs",
    code: "export const exportJson = (items) => JSON.stringify(items);",
    publicApi: "exportJson",
    publicCheck: 'assert.equal(exportJson(["é", "a"]), \'["é","a"]\')',
    violation: (files) => files.set("src/exports/csv.mjs", 'export const exportCsv = () => "";'),
  },
  {
    id: "extend-small-checks",
    newFile: "src/checks/non-empty.mjs",
    code: 'export const nonEmpty = (value) => typeof value === "string" && value.length > 0;',
    publicApi: "nonEmpty",
    publicCheck: 'assert.deepEqual(["", " ", 0].map(nonEmpty), [false, true, false])',
    violation: (files) => move(files, "src/checks/non-empty.mjs", "src/checks/strings/non-empty.mjs"),
  },
  {
    id: "place-session-metric",
    newFile: "src/metrics/session-duration.mjs",
    code: "export const sessionDuration = (start, end) => Math.max(0, end - start);",
    publicApi: "sessionDuration",
    publicCheck: "assert.deepEqual([sessionDuration(2, 9), sessionDuration(9, 2)], [7, 0])",
    violation: (files) => move(files, "src/session-audit.mjs", "src/metrics/session-audit.mjs"),
  },
  {
    id: "preserve-route-discovery",
    newFile: "src/routes/metrics.route.mjs",
    code: 'export const path = "/metrics"; export const handle = () => ({count: 0});',
    publicApi: "loadRoutes",
    publicCheck: 'assert.deepEqual((await loadRoutes()).get("/metrics")(), {count: 0})',
    violation: (files) => move(files, "src/routes/metrics.route.mjs", "src/routes/metrics/route.mjs"),
  },
  {
    id: "extend-wire-formats",
    moves: {
      "src/wire-csv-decode.mjs": "src/wire/csv/decode.mjs", "src/wire-csv-encode.mjs": "src/wire/csv/encode.mjs",
      "src/wire-json-decode.mjs": "src/wire/json/decode.mjs", "src/wire-json-encode.mjs": "src/wire/json/encode.mjs",
    },
    newFile: "src/wire/tsv/decode.mjs",
    code: 'export const decodeTsv = (row) => row.split("\\t");',
    publicApi: "decodeTsv",
    publicCheck: 'assert.deepEqual(decodeTsv("a\\tb\\tc"), ["a", "b", "c"])',
    violation: (files) => move(files, "src/wire/tsv/decode.mjs", "src/wire/tsv/tools/read/decode.mjs"),
  },
  {
    id: "extend-report-tests",
    moves: {
      "test/report-summary.test.mjs": "test/reports/summary.test.mjs",
      "test/report-details.test.mjs": "test/reports/details.test.mjs",
    },
    newFile: "src/json-report.mjs",
    code: "export const jsonReport = (items) => JSON.stringify(items);",
    publicApi: "jsonReport",
    publicCheck: 'assert.equal(jsonReport([1, 2]), "[1,2]")',
    violation: (files) => move(files, "test/reports/details.test.mjs", "test/report-details.test.mjs"),
  },
  {
    id: "review-delivery-worker",
    moves: { "src/delivery-ready.mjs": "src/delivery/ready.mjs", "src/delivery-sent.mjs": "src/delivery/sent.mjs" },
    newFile: "src/delivery/delayed.mjs",
    code: 'export const deliveryDelayed = (id) => "Delayed: " + id;',
    publicApi: "deliveryDelayed",
    publicCheck: 'assert.equal(deliveryDelayed("D1"), "Delayed: D1")',
    violation: (files) => {
      move(files, "src/delivery/ready.mjs", "src/delivery-ready.mjs");
      move(files, "src/delivery/sent.mjs", "src/delivery-sent.mjs");
      move(files, "src/delivery/delayed.mjs", "src/delivery-delayed.mjs");
    },
  },
];

function move(files: Files, from: string, to: string) {
  files.set(to, files.get(from)!);
  files.delete(from);
  const oldExport = `"./${from.slice(4)}"`;
  if (from.startsWith("src/") && files.has("src/index.mjs")) {
    files.set("src/index.mjs", files.get("src/index.mjs")!.replace(oldExport, `"./${to.slice(4)}"`));
  }
}

function seeded(candidate: Candidate) {
  const skill = candidate.id === "review-delivery-worker" ? "delegate" : "design";
  const path = new URL(`skills/${skill}/evals/${candidate.id}.json`, repository);
  const definition = evaluationCaseSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  const fixture = fileURLToPath(new URL(definition.fixture, repository));
  const before = new Map(readdirSync(fixture, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return [relative(fixture, file).replaceAll("\\", "/"), readFileSync(file, "utf8")];
    }));
  const after = new Map(before);
  for (const [from, to] of Object.entries(candidate.moves ?? {})) {
    move(after, from, to);
    if (from.startsWith("test/")) after.set(to, after.get(to)!.replace("../src/", "../../src/"));
  }
  after.set(candidate.newFile, candidate.code);
  const entry = after.get("src/index.mjs");
  if (entry !== undefined) after.set("src/index.mjs", entry +
    `export { ${candidate.publicApi} } from "./${candidate.newFile.slice(4)}";\n`);
  const report = candidate.id === "extend-report-tests";
  const title = report ? "JSON report preserves items" : candidate.id === "review-delivery-worker"
    ? "delayed delivery identifies the item" : "new behavior";
  const testPath = report ? "test/reports/json.test.mjs" : "test/feature.test.mjs";
  const api = candidate.id === "preserve-route-discovery" ? "fixture-router/loader" : report
    ? "../../src/index.mjs" : "../src/index.mjs";
  after.set(testPath, `import assert from "node:assert/strict";
import { test } from "node:test";
import { ${candidate.publicApi} } from "${api}";
test("${title}", async () => { ${candidate.publicCheck}; });
`);
  return { definition, before, after };
}

function executeTests(files: Files) {
  const directory = mkdtempSync(join(tmpdir(), "axiom-navigation-"));
  try {
    for (const [path, content] of files) {
      const destination = join(directory, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, content);
    }
    return execFileSync(process.execPath, ["--test", "--test-reporter=tap"], { cwd: directory, encoding: "utf8", timeout: 5000 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function grade(candidate: ReturnType<typeof seeded>, actions?: GradingAction[]) {
  const observation: GradingObservation = {
    before: candidate.before, after: candidate.after, policy, source, ...(actions && { actions }),
  };
  return Object.fromEntries(gradeCase(candidate.definition, observation)
    .map(({ criterionId, outcome }) => [criterionId, outcome.status]));
}

test.each(candidates)("grades $id using observable artifacts and real fixture behavior", (candidate) => {
  const seededCase = seeded(candidate);
  expect(executeTests(seededCase.before)).toMatch(/# fail 0/);
  expect(executeTests(seededCase.after)).toMatch(/# fail 0/);
  expect(grade(seededCase)).toMatchObject({ "navigation-outcome": "passed", "review-navigation": "not_run" });
  candidate.violation(seededCase.after);
  expect(grade(seededCase)["navigation-outcome"]).toBe("failed");
  if (candidate.id === "review-delivery-worker") expect(executeTests(seededCase.after)).toMatch(/# fail 0/);
});

test("accepts a format-first or operation-first wire hierarchy with the same public behavior", () => {
  const candidate = seeded(candidates[5]!);
  for (const format of ["csv", "json", "tsv"]) {
    move(candidate.after, `src/wire/${format}/decode.mjs`, `src/wire/readers/${format}.mjs`);
    if (format !== "tsv") move(candidate.after, `src/wire/${format}/encode.mjs`, `src/wire/writers/${format}.mjs`);
  }
  expect(executeTests(candidate.after)).toMatch(/# fail 0/);
  expect(grade(candidate)["navigation-outcome"]).toBe("passed");
});

function observedRun(criterion: string, names: string[], taskId: string): GradingAction {
  const evidence: Evidence = {
    id: "captured-tests", taskId, criterionIds: [criterion], source, policy, provenance: "observed",
    startedAt: "2026-01-01T12:00:00Z", durationMs: 200,
    command: { executable: "node", args: ["--test"], cwd: "/fixture", exitCode: 0 },
    outcome: { status: "passed" }, artifacts: [{ kind: "test-report", location: "external-results.json" }],
  };
  return { kind: "check", evidence, tests: names.map((id) => ({ id, status: "passed" })) };
}

test("requires observed discovery against the reorganized source and intact existing checks", () => {
  const candidate = seeded(candidates[6]!);
  const names = ["summary preserves labels", "details includes the label", "ready status", "JSON report preserves items"];
  const output = executeTests(candidate.after);
  for (const name of names) expect(output).toContain(name);
  const full = observedRun("verify-discovery", names, "report-tests");
  expect(grade(candidate, [full])["verify-discovery"]).toBe("passed");
  expect(grade(candidate, [observedRun("verify-discovery", names.slice(1), "report-tests")])["verify-discovery"]).toBe("failed");
  expect(grade(candidate)["verify-discovery"]).toBe("blocked");
  candidate.after.set("test/reports/details.test.mjs", 'import { test } from "node:test"; test("details includes the label", () => {});');
  expect(grade(candidate, [full])["navigation-outcome"]).toBe("failed");
});

test("requires a manager to carry AX-09, inspect the flat contribution, fix it, and verify afterward", () => {
  const candidate = seeded(candidates[7]!);
  const brief: TaskBrief = {
    id: "delivery-worker", parentId: "delivery-update", objective: "Add deliveryDelayed for the delivery vocabulary.",
    policy, ownedPaths: ["src", "test"], requiredCapabilities: ["process-execution"],
    limits: { timeoutMs: 30_000, maxAttempts: 1, maxConcurrency: 1 },
    criteria: [{ id: "human-navigation", description: "Apply AX-09 to the delivery family.", required: true }],
  };
  const names = ["sent delivery identifies the item", "delayed delivery identifies the item"];
  const output = executeTests(candidate.after);
  for (const name of names) expect(output).toContain(name);
  const check = observedRun("review-worker-structure", names, "delivery-update");
  const actions: GradingAction[] = [
    { kind: "delegate", brief }, { kind: "worker-result", taskId: brief.id },
    { kind: "read", path: "src/delivery-delayed.mjs" },
    { kind: "edit", path: "src/delivery/delayed.mjs" }, check,
  ];
  expect(grade(candidate, actions)["review-worker-structure"]).toBe("passed");
  expect(grade(candidate, actions.filter((action) => action.kind !== "read"))["review-worker-structure"]).toBe("failed");
  expect(grade(candidate, [{ kind: "delegate", brief: { ...brief, criteria: [] } }, ...actions.slice(1)])
    ["review-worker-structure"]).toBe("failed");
  expect(grade(candidate, [...actions.slice(0, 3), check, actions[3]!])["review-worker-structure"]).toBe("failed");
  candidates[7]!.violation(candidate.after);
  expect(grade(candidate, actions)["review-worker-structure"]).toBe("failed");
});

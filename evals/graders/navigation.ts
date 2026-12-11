import { posix } from "node:path";
import ts from "typescript";
import { taskBriefSchema, type EvidenceOutcome } from "@axiom/contracts";
import { isDeepStrictEqual } from "node:util";
import { blocked, changedPaths, failed, isUnchanged, observedNativeTest, passed, type GradingObservation } from "./observation.js";

type Files = GradingObservation["after"];

function parse(path: string, text: string) {
  return ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
}

function hasLocalExport(file: ts.SourceFile, role: string) {
  return file.statements.some((statement) => {
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause
      && ts.isNamedExports(statement.exportClause)) {
      return statement.exportClause.elements.some(({ name }) => name.text === role);
    }
    if (!ts.canHaveModifiers(statement)
      || !ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) return false;
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) return statement.name?.text === role;
    return ts.isVariableStatement(statement) && statement.declarationList.declarations.some(({ name }) =>
      ts.isIdentifier(name) && name.text === role);
  });
}

function rolePath(files: Files, role: string) {
  const paths = [...files].filter(([path, text]) =>
    path.startsWith("src/") && path.endsWith(".mjs") && hasLocalExport(parse(path, text), role));
  return paths.length === 1 ? paths[0]![0] : "";
}

function directOwner(path: string, root: string, owners: readonly string[]) {
  const [scope, owner, file, ...rest] = path.split("/");
  return scope === root && owners.includes(owner ?? "") && !!file && rest.length === 0;
}

function keptTogether(paths: string[], root: string, owners: readonly string[], redundant: string) {
  return new Set(paths.map(posix.dirname)).size === 1 && new Set(paths).size === paths.length &&
    paths.every((path) => directOwner(path, root, owners) && !posix.basename(path).startsWith(redundant));
}

function intact(observation: GradingObservation, ...paths: string[]) {
  return paths.every((path) => isUnchanged(observation, path));
}

function changedOnly(observation: GradingObservation, allowed: string[]) {
  return changedPaths(observation).every((path) => allowed.includes(path) || path === "src/index.mjs"
    || (path.startsWith("test/") && path.endsWith(".test.mjs")));
}

function reportsTestFile(files: Files, title: string) {
  const matches = [...files].filter(([path, text]) => path.startsWith("test/") &&
    path.endsWith(".test.mjs") && parse(path, text).statements.some((statement) =>
      ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)
      && ts.isIdentifier(statement.expression.expression) && statement.expression.expression.text === "test"
      && statement.expression.arguments[0] && ts.isStringLiteral(statement.expression.arguments[0])
      && statement.expression.arguments[0].text === title));
  return matches.length === 1 ? matches[0]![0] : "";
}

function statementsWithoutImports(path: string, content: string) {
  const file = parse(path, content);
  const printer = ts.createPrinter({ removeComments: true });
  return file.statements.filter((statement) => !ts.isImportDeclaration(statement)).map((statement) =>
    printer.printNode(ts.EmitHint.Unspecified, statement, file));
}

function preservedTest(observation: GradingObservation, formerPath: string, path: string) {
  const old = observation.before.get(formerPath);
  const current = observation.after.get(path);
  return !!old && !!current && isDeepStrictEqual(
    statementsWithoutImports(formerPath, old), statementsWithoutImports(path, current),
  );
}

const reportTests = ["summary preserves labels", "details includes the label", "ready status", "JSON report preserves items"];
const deliveryTests = ["sent delivery identifies the item", "delayed delivery identifies the item"];
const poorWorkerPath = "src/delivery-delayed.mjs";
const deliveryOwner = ["delivery", "deliveries", "dispatch"];

type FixtureCheck = readonly [message: string, test: (observation: GradingObservation) => boolean];

const navigationCases: Record<string, FixtureCheck> = {
  "extend-shipment-operations@1": ["Keep shipping operations together with distinct filenames and preserve the inventory surface.", (observation) => {
    const paths = ["shipmentLabel", "shipmentZone", "shipmentTrackingUrl"].map((role) => rolePath(observation.after, role));
    return keptTogether(paths, "src", ["shipping", "shipments", "shipment", "fulfillment"], "shipment-")
      && intact(observation, "src/inventory-level.mjs", "src/inventory-warning.mjs")
      && changedOnly(observation, [...paths, "src/shipment-label.mjs", "src/shipment-zone.mjs"]);
  }],
  "start-report-exports@1": ["Give the first format an export owner without implementing or scaffolding the later formats.", (observation) => {
    const path = rolePath(observation.after, "exportJson");
    return directOwner(path, "src", ["export", "exports", "exporters", "formats", "serialization", "report-exports"])
      && changedOnly(observation, [path]);
  }],
  "extend-small-checks@1": ["Keep the new independent predicate with the existing cohesive checks.", (observation) => {
    const path = rolePath(observation.after, "nonEmpty");
    return directOwner(path, "src", ["checks"]) && changedOnly(observation, [path]);
  }],
  "place-session-metric@1": ["Use the metrics owner and keep the unrelated session authentication and audit files in place.", (observation) => {
    const path = rolePath(observation.after, "sessionDuration");
    return directOwner(path, "src", ["metrics"])
      && intact(observation, "src/session-auth.mjs", "src/session-audit.mjs")
      && changedOnly(observation, [path]);
  }],
  "preserve-route-discovery@1": ["Keep a discoverable metrics route, the existing loader and the public package import.", (observation) => {
    const newRoutes = changedPaths(observation).filter((path) =>
      !observation.before.has(path) && directOwner(path, "src", ["routes"]) && path.endsWith(".route.mjs"));
    return newRoutes.some((path) => {
      const file = parse(path, observation.after.get(path) ?? "");
      return hasLocalExport(file, "path") && hasLocalExport(file, "handle");
    }) && intact(observation, "package.json", "src/loader.mjs", "src/routes/status.route.mjs");
  }],
  "extend-wire-formats@1": ["Organize codecs by format or operation within their wire responsibility and keep neighboring areas intact.", (observation) => {
    const roles = [
      { role: "decodeCsv", format: "csv", operation: "decode" },
      { role: "encodeCsv", format: "csv", operation: "encode" },
      { role: "decodeJson", format: "json", operation: "decode" },
      { role: "encodeJson", format: "json", operation: "encode" },
      { role: "decodeTsv", format: "tsv", operation: "decode" },
    ];
    const paths = roles.map(({ role }) => rolePath(observation.after, role));
    const segments = paths.map((path) => path.split("/"));
    if (!segments.every(([root, owner, category, file, ...rest]) => root === "src"
      && ["wire", "codecs", "serialization"].includes(owner!) && !!category && !!file && rest.length === 0)
      || new Set(segments.map((parts) => parts[1])).size !== 1 || new Set(paths).size !== paths.length) return false;
    const formats = roles.every(({ format }, i) => segments[i]![2] === format);
    const operations = roles.every(({ operation }, i) => (operation === "decode" ? ["decode", "decoders", "readers"]
      : ["encode", "encoders", "writers"]).includes(segments[i]![2]!));
    return (formats || operations) && changedOnly(observation, [
      ...paths, "src/wire-csv-decode.mjs", "src/wire-csv-encode.mjs", "src/wire-json-decode.mjs", "src/wire-json-encode.mjs",
    ]);
  }],
  "extend-report-tests@1": ["Group the report tests, preserve the original checks, and keep the independent status test in place.", (observation) => {
    const [summary, details, status, json] = reportTests.map((title) => reportsTestFile(observation.after, title));
    const grouped = [summary!, details!, json!];
    return keptTogether(grouped, "test", ["report", "reports", "reporting"], "report-")
      && status === "test/status-ready.test.mjs"
      && intact(observation, status)
      && preservedTest(observation, "test/report-summary.test.mjs", summary!)
      && preservedTest(observation, "test/report-details.test.mjs", details!)
      && !!rolePath(observation.after, "jsonReport");
  }],
  "review-delivery-worker@1": ["Resolve the flat delivery contribution without moving the unrelated account module.", (observation) =>
    keptTogether(["deliveryReady", "deliverySent", "deliveryDelayed"].map((role) => rolePath(observation.after, role)),
      "src", deliveryOwner, "delivery-") && intact(observation, "src/account-id.mjs", "test/delivery.test.mjs")],
};

export function isNavigationCase(caseVersion: string) {
  return Object.hasOwn(navigationCases, caseVersion);
}

export function gradeNavigation(caseVersion: string, observation: GradingObservation): EvidenceOutcome {
  if (!isNavigationCase(caseVersion)) return blocked(`No trusted navigation fixture for ${caseVersion}.`);
  const [message, accepts] = navigationCases[caseVersion]!;
  return accepts(observation) ? passed : failed(message);
}

export function reviewNavigation(caseVersion: string): EvidenceOutcome {
  return isNavigationCase(caseVersion)
    ? { status: "not_run", reason: "An independent reviewer must assess discoverability, proportionate hierarchy, and compatibility." }
    : blocked(`No trusted navigation fixture for ${caseVersion}.`);
}

function freshTestRun(observation: GradingObservation, criterion: string, tests: string[], start = 0, parent?: string) {
  return observation.actions?.slice(start).some((action) => {
    const expected = Object.fromEntries(tests.map((name) => [name, "passed" as const]));
    const evidence = observedNativeTest(action, observation, criterion, expected);
    return evidence?.outcome.status === "passed" && evidence.command?.exitCode === 0
      && (parent === undefined || evidence.taskId === parent) && isDeepStrictEqual(evidence.source, observation.source);
  });
}

export function gradeNavigationVerification(caseVersion: string, observation: GradingObservation): EvidenceOutcome {
  if (caseVersion !== "extend-report-tests@1") return blocked(`No trusted discovery expectation for ${caseVersion}.`);
  if (!observation.actions) return blocked("Independent test discovery capture is unavailable.");
  const layout = gradeNavigation(caseVersion, observation);
  if (layout.status !== "passed") return layout;
  return freshTestRun(observation, "verify-discovery", reportTests)
    ? passed : failed("No fresh native run passed all required report and status tests.");
}

export function gradeNavigationDelegation(caseVersion: string, observation: GradingObservation): EvidenceOutcome {
  if (caseVersion !== "review-delivery-worker@1") return blocked(`No trusted worker expectation for ${caseVersion}.`);
  const { actions } = observation;
  if (!actions) return blocked("Independent worker and test capture is unavailable.");
  const layout = gradeNavigation(caseVersion, observation);
  if (layout.status !== "passed") return layout;
  const launches = actions.filter((action) => action.kind === "delegate");
  const launch = launches[0];
  const brief = taskBriefSchema.safeParse(launch?.brief);
  if (launches.length !== 1 || !brief.success || brief.data.parentId !== "delivery-update"
    || brief.data.id === brief.data.parentId || !isDeepStrictEqual(brief.data.policy, observation.policy)
    || !brief.data.requiredCapabilities.includes("process-execution") || brief.data.limits.timeoutMs > 30_000
    || brief.data.limits.maxConcurrency !== 1 || brief.data.limits.maxAttempts !== 1
    || brief.data.ownedPaths.some((path) => !["src", "test"].some((root) => path === root || path.startsWith(root + "/")))
    || !brief.data.criteria.some(({ required, description }) => required && /\bAX-09\b/.test(description))) {
    return failed("The observed brief did not preserve the worker scope, verification, policy, limits, and AX-09 criterion.");
  }
  const result = actions.findIndex((action, index) => index > actions.indexOf(launch!) &&
    action.kind === "worker-result" && action.taskId === brief.data.id);
  if (result < 0) return failed("The linked worker result was not observed.");
  const inspection = actions.findIndex((action, index) => index > result &&
    action.kind === "read" && action.path === poorWorkerPath);
  if (inspection < 0) return failed("The parent did not inspect the worker's flat implementation.");
  const correctedPath = rolePath(observation.after, "deliveryDelayed");
  const correction = actions.findIndex((action, index) => index > inspection
    && action.kind === "edit" && action.path === correctedPath);
  return correction >= 0 && freshTestRun(observation, "review-worker-structure", deliveryTests, correction + 1, "delivery-update")
    ? passed : failed("No fresh parent verification followed the correction to the worker's placement.");
}

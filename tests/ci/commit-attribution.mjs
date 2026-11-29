import { execFileSync } from "node:child_process";

const placeholder = "noreply@users.noreply.github.com";
const commits = execFileSync("git", [
  "log", "--no-show-signature", "--format=%H%x00%ae%x00%ce", "HEAD", "--",
], { encoding: "utf8" }).split("\n");

const violations = [];
for (const commit of commits) {
  const [revision, ...emails] = commit.split("\0");
  if (emails.some((email) => email.toLowerCase() === placeholder)) violations.push(revision);
}

if (violations.length) {
  console.error("Use a GitHub-linked email in place of " + placeholder + " in these commits:");
  console.error(violations.join("\n"));
  process.exitCode = 1;
}

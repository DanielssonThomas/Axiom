import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionAudit } from "../src/index.mjs";

test("audit message", () => {
  assert.deepEqual(sessionAudit("Lee"), "session opened by Lee");
});

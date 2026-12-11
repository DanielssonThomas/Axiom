import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "../src/index.mjs";

test("summary preserves labels", () => {
  assert.deepEqual(summary(["a", "b"]), "a, b");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/index.mjs";

test("report total", () => {
  assert.deepEqual(total(["A", "B"]), 2);
});
